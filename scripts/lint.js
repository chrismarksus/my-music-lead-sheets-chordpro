#!/usr/bin/env node
// Lint rules enforced over every song `.chordpro` file in sheets/. See CONTRIBUTING.md
// for what to do when one of these fails.
//   1. parse           - file must parse as valid ChordPro (chordsheetjs ChordProParser)
//   2. title           - must contain a {t:...} directive
//   3. long-form       - long-form directives are banned; short forms only
//   4. block-balance   - {soc}/{eoc} and {sot}/{eot} counts must match
//   5. bracket-balance - [ and ] must balance on each line (outside {sot}/{eot} blocks)
//   6. filename        - filename must be snake_case segments, optionally hyphen-joined
//                        (e.g. song_title-artist_name.txt)
//   7. genre           - must contain a {meta: genre ...} directive with a value from GENRES
//   8. bridge-blocks   - {sob}/{eob} must be balanced and properly nested, and must not
//                        cross an open {soc}/{eoc} or {sot}/{eot} block
//   9. tags            - optional {meta: tags ...}: non-empty trimmed comma-separated
//                        entries, no duplicates within a file, one casing repo-wide
//  10. played          - optional {meta: played ...}: comma-separated real YYYY-MM-DD dates
//  11. partial-tab     - a labeled guitar-tab system inside {sot}/{eot} (lines like
//                        e|, B|, G|, D|, A|, E|, or E--) must include all six standard
//                        strings. Legend lines, chord-label headers, and unlabeled
//                        |---| staves are ignored. This rule is an error.
//  12. stacked-chords  - a plain chord-only line above a lyric line with no [Chord]
//                        brackets, outside {sot}/{eot}. Legacy sheets still written
//                        that way emit a warning and do not fail CI.
//  13. tempo           - optional {tempo: N} or {meta: tempo N}: integer BPM from
//                        30 to 240. Sheets that omit either directive are fine.
//
// Run with --fix to auto-rewrite long-form directives (rule 3) to short-form in place before
// linting. It's the only rule that's a pure mechanical rewrite; every other failure still
// needs a human to supply or correct content.
'use strict';

const fs = require('fs');
const path = require('path');
const { ChordProParser } = require('chordsheetjs');

const ROOT = path.resolve(__dirname, '..');
const SHEETS_DIR = path.join(ROOT, 'sheets');

// Keep in sync with GENRES in scripts/build-site.js (drives the site's genre filter pills).
const GENRES = [
  'Worship/CCM', 'Hymn', 'Rock', 'Pop', 'Folk/Singer-Songwriter',
  'Country', 'Jazz/Standards', 'R&B/Soul', 'Christmas',
];

const LONG_FORM_DIRECTIVES = [
  { long: 'title:', short: 't:' },
  { long: 'subtitle:', short: 'st:' },
  { long: 'comment:', short: 'c:' },
  { long: 'guitar_comment:', short: 'gc:' },
  { long: 'start_of_chorus', short: 'soc' },
  { long: 'end_of_chorus', short: 'eoc' },
  { long: 'start_of_tab', short: 'sot' },
  { long: 'end_of_tab', short: 'eot' },
];

const FILENAME_RE = /^[a-z0-9]+(_[a-z0-9]+)*(-[a-z0-9]+(_[a-z0-9]+)*)*$/;

function listSongFiles() {
  return fs.readdirSync(SHEETS_DIR)
    .filter((f) => f.endsWith('.chordpro'))
    .sort();
}

// Only long-form directives are safe to auto-fix: it's a pure mechanical rewrite. Every
// other lint rule (missing title, bad genre, unbalanced blocks/brackets, filename, parse
// errors) needs a human to supply or correct content, so --fix leaves those for CI to report.
function fixLongFormDirectives(content) {
  let out = content;
  for (const { long, short } of LONG_FORM_DIRECTIVES) {
    out = long.endsWith(':')
      ? out.replace(new RegExp(`\\{\\s*${long}`, 'gi'), `{${short}`)
      : out.replace(new RegExp(`\\{\\s*${long}\\s*\\}`, 'gi'), `{${short}}`);
  }
  return out;
}

function fixFile(filename) {
  const filePath = path.join(SHEETS_DIR, filename);
  const original = fs.readFileSync(filePath, 'utf8');
  const fixed = fixLongFormDirectives(original);
  if (fixed !== original) {
    fs.writeFileSync(filePath, fixed);
    return true;
  }
  return false;
}

// Count matching is not enough: `{eob}` before `{sob}`, or a bridge that crosses a
// chorus or tab, still has equal totals once the missing tag is guessed back in.
// Walk the environment tags in order. Chorus and tab tags are on the stack only so
// a bridge cannot cross them; a mismatch that never involves {sob}/{eob} is left to
// the count checks above.
function checkBridgeBlocks(filename, lines, errors) {
  const OPEN_TO_CLOSE = { soc: 'eoc', sot: 'eot', sob: 'eob' };
  const CLOSE_TO_OPEN = { eoc: 'soc', eot: 'sot', eob: 'sob' };
  const stack = [];

  lines.forEach((line, idx) => {
    const tags = line.match(/\{(soc|eoc|sot|eot|sob|eob)\}/g) || [];
    tags.forEach((raw) => {
      const tag = raw.slice(1, -1);
      const lineNo = idx + 1;
      if (OPEN_TO_CLOSE[tag]) {
        stack.push({ tag, line: lineNo });
        return;
      }

      const want = CLOSE_TO_OPEN[tag];
      const top = stack[stack.length - 1];
      if (top && top.tag === want) {
        stack.pop();
        return;
      }

      const bridgeInvolved = tag === 'eob' || stack.some((frame) => frame.tag === 'sob');
      if (bridgeInvolved) {
        if (!stack.some((frame) => frame.tag === 'sob')) {
          errors.push(`${filename}:${lineNo}: {eob} without a matching {sob}`);
        } else {
          const opened = top ? `{${top.tag}} opened on line ${top.line}` : 'no open block';
          errors.push(`${filename}:${lineNo}: {${tag}} crosses ${opened}; {sob}/{eob} blocks must be balanced and nested`);
        }
      }
      // Leave the stack in place so a later, properly ordered close can still pair.
      // An unclosed {sob} is reported after the file is scanned.
    });
  });

  stack.forEach((frame) => {
    if (frame.tag === 'sob') {
      errors.push(`${filename}:${frame.line}: unclosed {sob} (missing {eob})`);
    }
  });
}

function directiveMatches(line, name) {
  const re = new RegExp(`\\{meta:\\s*${name}(?:\\s+([^}\\n]*))?\\}`, 'gi');
  return [...line.matchAll(re)];
}

// null means the directive was present but had no value (`{meta: tags}`).
// Otherwise every comma-separated entry is trimmed, and empty entries stay so
// callers can tell a trailing comma apart from a real value.
function splitMetaParts(raw) {
  if (raw == null) return null;
  return String(raw).split(',').map((part) => part.trim());
}

function isRealCalendarDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
}

// Tags and played dates for the site. Both directives are optional. Within a
// file the first spelling of a tag wins; duplicate dates are dropped so a
// badge does not repeat. Invalid dates are kept here — lint rejects them.
function readSheetMeta(content) {
  const tags = [];
  const seenTags = new Set();
  const played = [];
  const seenDates = new Set();
  const lines = String(content).split(/\r\n|\r|\n/);
  for (const line of lines) {
    for (const match of directiveMatches(line, 'tags')) {
      const parts = splitMetaParts(match[1]);
      if (!parts) continue;
      for (const tag of parts) {
        if (!tag) continue;
        const key = tag.toLowerCase();
        if (seenTags.has(key)) continue;
        seenTags.add(key);
        tags.push(tag);
      }
    }
    for (const match of directiveMatches(line, 'played')) {
      const parts = splitMetaParts(match[1]);
      if (!parts) continue;
      for (const date of parts) {
        if (!date || seenDates.has(date)) continue;
        seenDates.add(date);
        played.push(date);
      }
    }
  }
  return { tags, played };
}

const TEMPO_MIN = 30;
const TEMPO_MAX = 240;

function parseTempoValue(raw) {
  if (raw == null) return null;
  const match = String(raw).trim().match(/^(\d{1,3})(?:\s*bpm)?$/i);
  if (!match) return null;
  const n = Number(match[1]);
  if (!Number.isInteger(n) || n < TEMPO_MIN || n > TEMPO_MAX) return null;
  return n;
}

function tempoDirectiveMatches(line) {
  const matches = [];
  const shortRe = /\{tempo:\s*([^}]*)\}/gi;
  for (const match of line.matchAll(shortRe)) {
    matches.push({ raw: match[1], form: '{tempo:}' });
  }
  for (const match of directiveMatches(line, 'tempo')) {
    matches.push({ raw: match[1], form: '{meta: tempo}' });
  }
  return matches;
}

// First valid {tempo:} or {meta: tempo} value in the sheet. Invalid or missing
// directives return null so the site can fall back to the default BPM.
function readSongTempo(content) {
  const lines = String(content).split(/\r\n|\r|\n/);
  for (const line of lines) {
    for (const match of tempoDirectiveMatches(line)) {
      const n = parseTempoValue(match.raw);
      if (n != null) return n;
    }
  }
  return null;
}

function checkOptionalTempo(filename, content, errors) {
  const lines = String(content).split(/\r\n|\r|\n/);
  lines.forEach((line, idx) => {
    const lineNo = idx + 1;
    for (const match of tempoDirectiveMatches(line)) {
      const raw = match.raw == null ? '' : String(match.raw).trim();
      if (!raw) {
        errors.push(`${filename}:${lineNo}: ${match.form} must be an integer BPM from ${TEMPO_MIN} to ${TEMPO_MAX}`);
        continue;
      }
      if (parseTempoValue(raw) == null) {
        errors.push(`${filename}:${lineNo}: invalid tempo "${raw}" (must be an integer BPM from ${TEMPO_MIN} to ${TEMPO_MAX})`);
      }
    }
  });
}

function checkOptionalMeta(filename, content, errors) {
  const lines = String(content).split(/\r\n|\r|\n/);
  const seenTags = new Map();
  lines.forEach((line, idx) => {
    const lineNo = idx + 1;
    for (const match of directiveMatches(line, 'tags')) {
      const parts = splitMetaParts(match[1]);
      if (!parts || parts.every((part) => part === '')) {
        errors.push(`${filename}:${lineNo}: {meta: tags ...} must list at least one non-empty tag`);
        continue;
      }
      parts.forEach((tag) => {
        if (!tag) {
          errors.push(`${filename}:${lineNo}: {meta: tags ...} has an empty entry; comma-separated tags must be non-empty after trimming`);
          return;
        }
        const key = tag.toLowerCase();
        if (seenTags.has(key)) {
          errors.push(`${filename}:${lineNo}: duplicate tag "${tag}" (already used as "${seenTags.get(key)}")`);
          return;
        }
        seenTags.set(key, tag);
      });
    }
    for (const match of directiveMatches(line, 'played')) {
      const parts = splitMetaParts(match[1]);
      if (!parts || parts.every((part) => part === '')) {
        errors.push(`${filename}:${lineNo}: {meta: played ...} must list at least one YYYY-MM-DD date`);
        continue;
      }
      parts.forEach((date) => {
        if (!date) {
          errors.push(`${filename}:${lineNo}: {meta: played ...} has an empty entry; dates must be comma-separated YYYY-MM-DD values`);
          return;
        }
        if (!isRealCalendarDate(date)) {
          errors.push(`${filename}:${lineNo}: invalid played date "${date}" (must be a real calendar date in YYYY-MM-DD form)`);
        }
      });
    }
  });
}

// First spelling in sorted filename order is the one every other file must match,
// so "LBC" and "lbc" cannot become two filter pills.
function canonicalTagSpellings(files) {
  const canon = new Map();
  const ordered = files.slice().sort();
  for (const filename of ordered) {
    const content = fs.readFileSync(path.join(SHEETS_DIR, filename), 'utf8');
    const { tags } = readSheetMeta(content);
    for (const tag of tags) {
      const key = tag.toLowerCase();
      if (!canon.has(key)) canon.set(key, { spelling: tag, filename });
    }
  }
  return canon;
}

function tagCasingErrors(filename, content, canonByKey) {
  const errors = [];
  const lines = String(content).split(/\r\n|\r|\n/);
  lines.forEach((line, idx) => {
    for (const match of directiveMatches(line, 'tags')) {
      const parts = splitMetaParts(match[1]);
      if (!parts) continue;
      parts.forEach((tag) => {
        if (!tag) return;
        const canon = canonByKey.get(tag.toLowerCase());
        if (!canon || tag === canon.spelling || canon.filename === filename) return;
        errors.push(`${filename}:${idx + 1}: tag "${tag}" differs in casing from "${canon.spelling}" in ${canon.filename}; use "${canon.spelling}" so tag filters stay together`);
      });
    }
  });
  return errors;
}

// Labeled tab staff: optional indent, then a string name, then either a bar
// pipe (`e|`, `B|`) or one or more dashes (`E--3`, `e-----5`). Chord names
// (`Em`, `D2`, `A7`) and lyric/legend lines do not match.
const TAB_STRING_LINE_RE = /^\s*([eEbBgGdDaAE])(?:\||-+)/;
const STANDARD_TAB_STRINGS = ['e', 'B', 'G', 'D', 'A', 'E'];

function tabStringLabel(line) {
  const match = TAB_STRING_LINE_RE.exec(line);
  return match ? match[1] : null;
}

// High e is written `e`; low E is written `E`. Some sheets label every string
// in lowercase (`e b g d a e`), so two `e` lines in one system count as both
// the high e and the low E.
function stringsPresentInTabSystem(labels) {
  const present = new Set();
  let lowerECount = 0;
  labels.forEach((label) => {
    if (label === 'e') {
      lowerECount += 1;
      return;
    }
    if (label === 'E') {
      present.add('E');
      return;
    }
    present.add(label.toUpperCase());
  });
  if (lowerECount >= 1) present.add('e');
  if (lowerECount >= 2) present.add('E');
  return present;
}

function checkPartialTabBlocks(filename, content, errors) {
  const lines = String(content).split(/\r\n|\r|\n/);
  let inTab = false;
  let system = [];

  const flush = () => {
    if (!system.length) return;
    const labels = system.map((entry) => entry.label);
    const present = stringsPresentInTabSystem(labels);
    const missing = STANDARD_TAB_STRINGS.filter((name) => !present.has(name));
    if (missing.length) {
      errors.push(
        `${filename}:${system[0].line}: {sot} tab system is missing string(s) ${missing.join(', ')}; labeled guitar tab must include all six strings e, B, G, D, A, E`,
      );
    }
    system = [];
  };

  lines.forEach((line, idx) => {
    if (/\{sot\}/.test(line)) {
      flush();
      inTab = true;
      return;
    }
    if (/\{eot\}/.test(line)) {
      flush();
      inTab = false;
      return;
    }
    if (!inTab) return;
    const label = tabStringLabel(line);
    if (label) {
      system.push({ label, line: idx + 1 });
      return;
    }
    flush();
  });
  flush();
}

// Roots A-G, optional accidental, optional quality/extension, optional /bass.
// Broader than convert-raw-sheet's CHORD_RE so Asus, Dsus, C2, F#, Cma7, and
// D/F# still count as chord tokens, while lyric words such as "And" or "Go"
// do not.
const STACKED_CHORD_TOKEN_RE = /^[A-G](?:#|b)?(?:maj|min|dim|aug|sus|add|ma|m)?\d{0,2}(?:sus[24]?)?(?:add\d{1,2})?(?:\([^)]*\))?(?:\/[A-G](?:#|b)?)?$/;

function cleanStackedToken(token) {
  let cleaned = String(token).replace(/^[^A-Za-z0-9#]+/, '').replace(/[^A-Za-z0-9#)]+$/g, '');
  // Keep quality parentheses such as Bm(11), but drop a stray closing paren
  // from lyric/instruction tokens like "A)".
  if (cleaned.endsWith(')') && !cleaned.includes('(')) cleaned = cleaned.slice(0, -1);
  return cleaned;
}

function isStackedChordToken(token) {
  const cleaned = cleanStackedToken(token);
  if (!cleaned) return false;
  if (cleaned === '-' || /^N\.?C\.?$/i.test(cleaned)) return true;
  return STACKED_CHORD_TOKEN_RE.test(cleaned);
}

function isStackedChordLine(line) {
  const trimmed = String(line).trim();
  if (!trimmed || trimmed.startsWith('{') || trimmed.startsWith('#')) return false;
  if (trimmed.includes('[') || trimmed.includes(']')) return false;
  const tokens = trimmed.split(/\s+/);
  return tokens.length > 0 && tokens.every(isStackedChordToken);
}

function isStackedLyricLine(line) {
  const trimmed = String(line).trim();
  if (!trimmed || trimmed.startsWith('{') || trimmed.startsWith('#')) return false;
  if (trimmed.includes('[') || trimmed.includes(']')) return false;
  if (isStackedChordLine(trimmed)) return false;
  const tokens = trimmed.split(/\s+/);
  if (!tokens.length) return false;
  const chordCount = tokens.filter(isStackedChordToken).length;
  // Playing-instruction lines such as "C    D    F  C (walk down bass to A)"
  // start with a chord and stay chord-heavy even with a parenthetical note.
  if (isStackedChordToken(tokens[0]) && /\(/.test(trimmed)) return false;
  if (isStackedChordToken(tokens[0]) && chordCount >= Math.ceil(tokens.length / 2)) {
    return false;
  }
  return tokens.some((token) => /[A-Za-z]/.test(token) && !isStackedChordToken(token));
}

function checkStackedChordLines(filename, content, warnings) {
  const lines = String(content).split(/\r\n|\r|\n/);
  let inTab = false;
  lines.forEach((line, idx) => {
    if (/\{sot\}/.test(line)) {
      inTab = true;
      return;
    }
    if (/\{eot\}/.test(line)) {
      inTab = false;
      return;
    }
    if (inTab) return;
    if (!isStackedChordLine(line)) return;
    const next = lines[idx + 1];
    if (next === undefined || !isStackedLyricLine(next)) return;
    warnings.push(
      `${filename}:${idx + 1}: stacked chord-over-lyric lines; inline the chords as [Chord] in the lyric line`,
    );
  });
}

function lintFileWarnings(filename) {
  const warnings = [];
  const content = fs.readFileSync(path.join(SHEETS_DIR, filename), 'utf8');
  checkStackedChordLines(filename, content, warnings);
  return warnings;
}

function lintFile(filename) {
  const errors = [];
  const content = fs.readFileSync(path.join(SHEETS_DIR, filename), 'utf8');
  const lines = content.split(/\r\n|\r|\n/);

  const base = filename.replace(/\.chordpro$/, '');
  if (!FILENAME_RE.test(base)) {
    errors.push(`${filename}: filename must be snake_case (lowercase letters, digits, underscores, optional hyphen-joined segments)`);
  }

  if (!/\{t:[^}]*\}/.test(content)) {
    errors.push(`${filename}: missing required {t:...} title directive`);
  }

  const genreMatch = content.match(/\{meta:\s*genre\s+([^}]+)\}/i);
  if (!genreMatch) {
    errors.push(`${filename}: missing required {meta: genre ...} directive`);
  } else if (!GENRES.includes(genreMatch[1].trim())) {
    errors.push(`${filename}: unrecognized genre "${genreMatch[1].trim()}" (must be one of: ${GENRES.join(', ')})`);
  }

  checkOptionalMeta(filename, content, errors);
  checkOptionalTempo(filename, content, errors);

  lines.forEach((line, idx) => {
    for (const { long, short } of LONG_FORM_DIRECTIVES) {
      if (new RegExp(`\\{\\s*${long}`, 'i').test(line)) {
        errors.push(`${filename}:${idx + 1}: long-form directive "{${long}}" found, use short form "{${short}}" instead`);
      }
    }
  });

  for (const [openTag, closeTag] of [['soc', 'eoc'], ['sot', 'eot']]) {
    const opens = (content.match(new RegExp(`\\{${openTag}\\}`, 'g')) || []).length;
    const closes = (content.match(new RegExp(`\\{${closeTag}\\}`, 'g')) || []).length;
    if (opens !== closes) {
      errors.push(`${filename}: unbalanced {${openTag}}/{${closeTag}} blocks (${opens} open, ${closes} close)`);
    }
  }

  checkBridgeBlocks(filename, lines, errors);
  checkPartialTabBlocks(filename, content, errors);

  let inTab = false;
  lines.forEach((line, idx) => {
    if (/\{sot\}/.test(line)) { inTab = true; return; }
    if (/\{eot\}/.test(line)) { inTab = false; return; }
    if (inTab) return;
    const opens = (line.match(/\[/g) || []).length;
    const closes = (line.match(/\]/g) || []).length;
    if (opens !== closes) {
      errors.push(`${filename}:${idx + 1}: unbalanced [ ] chord brackets on this line`);
    }
  });

  try {
    new ChordProParser().parse(content);
  } catch (e) {
    errors.push(`${filename}: ChordPro parse error: ${e.message}`);
  }

  return errors;
}

function main() {
  const fix = process.argv.includes('--fix');
  const files = listSongFiles();

  if (fix) {
    const fixedFiles = files.filter(fixFile);
    if (fixedFiles.length > 0) {
      console.log(`Auto-fixed ${fixedFiles.length} file(s) (long-form directives -> short-form):`);
      fixedFiles.forEach((f) => console.log(`  ${f}`));
    }
  }

  const canon = canonicalTagSpellings(files);
  const allErrors = files.flatMap((filename) => {
    const content = fs.readFileSync(path.join(SHEETS_DIR, filename), 'utf8');
    return lintFile(filename).concat(tagCasingErrors(filename, content, canon));
  });
  const allWarnings = files.flatMap((filename) => lintFileWarnings(filename));

  if (allWarnings.length > 0) {
    const warningFiles = [...new Set(allWarnings.map((warning) => warning.split(':')[0]))];
    console.warn(`Lint warnings: ${allWarnings.length} stacked chord-over-lyric line(s) in ${warningFiles.length} legacy sheet(s) (not failing CI):`);
    warningFiles.forEach((filename) => console.warn(`  ${filename}`));
    allWarnings.forEach((warning) => console.warn(`  ${warning}`));
    console.warn('');
  }

  if (allErrors.length > 0) {
    console.error(`Lint failed: ${allErrors.length} issue(s) found across ${files.length} files\n`);
    allErrors.forEach((e) => console.error(`  ${e}`));
    process.exit(1);
  }

  if (allWarnings.length > 0) {
    console.log(`Lint passed: ${files.length} files checked, no errors found (${allWarnings.length} warning(s)).`);
    return;
  }

  console.log(`Lint passed: ${files.length} files checked, no issues found.`);
}

if (require.main === module) {
  main();
}

module.exports = {
  lintFile,
  lintFileWarnings,
  listSongFiles,
  FILENAME_RE,
  GENRES,
  checkBridgeBlocks,
  checkPartialTabBlocks,
  checkStackedChordLines,
  readSheetMeta,
  readSongTempo,
  parseTempoValue,
  isRealCalendarDate,
  checkOptionalMeta,
  checkOptionalTempo,
  canonicalTagSpellings,
  tagCasingErrors,
  TEMPO_MIN,
  TEMPO_MAX,
};
