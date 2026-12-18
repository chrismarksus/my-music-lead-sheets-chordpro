#!/usr/bin/env node
// Repo consistency checks that go beyond per-file linting (see scripts/lint.js for that).
// See CONTRIBUTING.md for what to do when one of these fails.
//   1. index-missing   - every .chordpro file in sheets/ must have a row in INDEX.md
//   2. index-stray     - every file linked from INDEX.md must exist in sheets/
//   3. index-drift     - a song's {t:}/{st:} directives must match its INDEX.md row
//   4. cross-ref       - {c:...see also X.chordpro...} comments must point at real filenames
//   5. duplicate       - no two .chordpro files may have byte-identical content
//   6. title-duplicate - files whose {t:}/{title:} normalize to the same title must
//                        mutually {c:...see also X.chordpro} each other, unless each
//                        names a different real {st:}/{artist:} artist (distinct songs)
//   7. stray-file      - no unrecognized files/directories in the repo root, and no
//                        non-.chordpro entries in sheets/
//   8. encoding        - every .chordpro file must be valid UTF-8 with no BOM
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { isKnownConvention } = require('./check-artist-plausibility');

const ROOT = path.resolve(__dirname, '..');
const SHEETS_DIR = path.join(ROOT, 'sheets');

const KNOWN_ROOT_FILES = new Set([
  'CONTRIBUTING.md',
  'INDEX.md',
  'NOTICE.md',
  'README.md',
  'package.json',
  'package-lock.json',
  '.gitignore',
  '.env',
  '.env.example',
]);

const KNOWN_ROOT_DIRS = new Set([
  'sheets', 'scripts', '.github', 'node_modules', '.git', 'data',
  // gitignored local-only dirs (see .gitignore) — expected on disk, never committed
  '.claude', '_site',
]);

function listSongFiles() {
  return fs.readdirSync(SHEETS_DIR)
    .filter((f) => f.endsWith('.chordpro'))
    .sort();
}

function extractDirective(content, name) {
  const match = content.match(new RegExp(`\\{${name}:([^}]*)\\}`));
  return match ? match[1].trim() : '';
}

function extractDirectiveCI(content, name) {
  const match = content.match(new RegExp(`\\{${name}:([^}]*)\\}`, 'i'));
  return match ? match[1].trim() : '';
}

// Lowercase, drop accents and apostrophes, read "&" as "and", and collapse every
// other punctuation run (and the whitespace around it) to a single space.
// "The Heart Of Worship" and "The Heart of Worship" match; "Amazing Grace II"
// does not match "Amazing Grace" — a trailing numeral or "(EASY)" stays part of
// the title. See CONTRIBUTING.md.
function normalizeTitle(value) {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['\u2018\u2019\u02BC]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

// Every `.chordpro` filename named in a `{c:...see also ...}` comment. A comment
// may name more than one file ("see also a.chordpro and b.chordpro").
function seeAlsoTargets(content) {
  const refs = new Set();
  const re = /\{c:[^}]*see also\s+([^}\n]*)/gi;
  let match;
  while ((match = re.exec(content))) {
    const found = match[1].match(/[A-Za-z0-9_.-]+\.chordpro/gi) || [];
    found.forEach((name) => refs.add(name));
  }
  return refs;
}

// Artist used to tell two same-titled songs apart. Arrangement notes and
// scripture references ({st:A Strangely Dominant Version}, {st:Psalm 51:10-12},
// {st:Traditional}) are not artists — same list as check-artist-plausibility.js.
// A blank artist does not count either: most duplicate copies only filled {st:}
// in on one of the files.
function distinguishingArtist(content) {
  const raw = extractDirectiveCI(content, 'st')
    || extractDirectiveCI(content, 'subtitle')
    || extractDirectiveCI(content, 'artist');
  if (!raw || isKnownConvention(raw)) return '';
  return normalizeTitle(raw);
}

// Split one INDEX.md table row into cells. `\|` is a literal pipe inside a cell
// (generate-index.js escapes them); any other `|` is a column delimiter. The
// returned cells are the chordpro text, with that escape undone.
function splitIndexRow(line) {
  if (!line.startsWith('|') || !line.endsWith('|')) return null;
  const cells = [];
  let current = '';
  for (let i = 1; i < line.length - 1; i++) {
    if (line[i] === '\\' && line[i + 1] === '|') {
      current += '|';
      i += 1;
      continue;
    }
    if (line[i] === '|') {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += line[i];
  }
  cells.push(current.trim());
  return cells;
}

function parseIndex() {
  const content = fs.readFileSync(path.join(ROOT, 'INDEX.md'), 'utf8');
  const linkRe = /^\[.*?\]\((.*?)\)$/;
  const rows = [];
  content.split(/\r\n|\r|\n/).forEach((line, idx) => {
    const cells = splitIndexRow(line);
    if (!cells || cells.length !== 3) return;
    const link = cells[2].match(linkRe);
    if (!link || link[1] === 'File') return;
    rows.push({ title: cells[0], artist: cells[1], file: link[1], line: idx + 1 });
  });
  return rows;
}

function checkIndex(files, indexRows, errors) {
  const fileSet = new Set(files.map((f) => `sheets/${f}`));
  const indexedFiles = new Set(indexRows.map((r) => r.file));

  files.forEach((f) => {
    const link = `sheets/${f}`;
    if (!indexedFiles.has(link)) {
      errors.push(`INDEX.md: missing a row linking to ${link}`);
    }
  });

  indexRows.forEach((r) => {
    if (!fileSet.has(r.file)) {
      errors.push(`INDEX.md:${r.line}: links to ${r.file}, which does not exist in sheets/`);
    }
  });

  const rowsByFile = new Map(indexRows.map((r) => [r.file, r]));
  files.forEach((f) => {
    const row = rowsByFile.get(`sheets/${f}`);
    if (!row) return;
    const content = fs.readFileSync(path.join(SHEETS_DIR, f), 'utf8');
    const title = extractDirective(content, 't');
    const artist = extractDirective(content, 'st');
    if (title !== row.title) {
      errors.push(`INDEX.md:${row.line}: title "${row.title}" doesn't match ${f}'s {t:${title}}`);
    }
    if (artist !== row.artist) {
      errors.push(`INDEX.md:${row.line}: artist "${row.artist}" doesn't match ${f}'s {st:${artist}}`);
    }
  });
}

function checkCrossReferences(files, errors) {
  const fileSet = new Set(files);
  files.forEach((f) => {
    const content = fs.readFileSync(path.join(SHEETS_DIR, f), 'utf8');
    const lines = content.split(/\r\n|\r|\n/);
    lines.forEach((line, idx) => {
      seeAlsoTargets(line).forEach((target) => {
        if (!fileSet.has(target)) {
          errors.push(`${f}:${idx + 1}: cross-reference points at ${target}, which does not exist`);
        }
      });
    });
  });
}

function checkDuplicates(files, errors) {
  const seen = new Map();
  files.forEach((f) => {
    const hash = crypto.createHash('sha256').update(fs.readFileSync(path.join(SHEETS_DIR, f))).digest('hex');
    if (seen.has(hash)) {
      errors.push(`${f}: byte-identical to ${seen.get(hash)} (possible accidental duplicate)`);
    } else {
      seen.set(hash, f);
    }
  });
}

function formatFileList(names) {
  if (names.length === 1) return names[0];
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

function checkTitleDuplicates(files, errors) {
  const songs = files.map((f) => {
    const content = fs.readFileSync(path.join(SHEETS_DIR, f), 'utf8');
    const title = extractDirectiveCI(content, 't') || extractDirectiveCI(content, 'title');
    return {
      f,
      norm: title ? normalizeTitle(title) : '',
      artist: distinguishingArtist(content),
      seeAlso: seeAlsoTargets(content),
    };
  }).filter((song) => song.norm);

  const groups = new Map();
  songs.forEach((song) => {
    if (!groups.has(song.norm)) groups.set(song.norm, []);
    groups.get(song.norm).push(song);
  });

  groups.forEach((group) => {
    if (group.length < 2) return;
    group.forEach((song) => {
      const conflicts = group.filter((other) => {
        if (other === song) return false;
        // Genuinely different songs: both name a real artist, and the artists differ.
        if (song.artist && other.artist && song.artist !== other.artist) return false;
        const mutual = song.seeAlso.has(other.f) && other.seeAlso.has(song.f);
        return !mutual;
      }).map((other) => other.f).sort();
      if (conflicts.length === 0) return;
      errors.push(
        `${song.f}: shares normalized title "${song.norm}" with ${formatFileList(conflicts)}`
        + ' — add mutual {c:Alternate arrangement — see also …} cross-references,'
        + ' or set different {st:} artists if these are different songs'
      );
    });
  });
}

function checkStrayFiles(errors) {
  fs.readdirSync(ROOT, { withFileTypes: true }).forEach((entry) => {
    if (entry.isDirectory()) {
      if (!KNOWN_ROOT_DIRS.has(entry.name)) {
        errors.push(`stray directory in repo root: ${entry.name}/`);
      }
      return;
    }
    if (KNOWN_ROOT_FILES.has(entry.name)) return;
    errors.push(`stray file in repo root: ${entry.name}`);
  });

  fs.readdirSync(SHEETS_DIR, { withFileTypes: true }).forEach((entry) => {
    // .txt is a permitted staging extension: a raw chords-over-lyrics paste dropped via
    // the GitHub UI, awaiting conversion by the format-sheets workflow (see
    // scripts/format-sheets.js). One that fails to convert is still surfaced loudly via
    // that workflow's own failed run, so this isn't a silent pass-through.
    if (entry.isDirectory() || !(entry.name.endsWith('.chordpro') || entry.name.endsWith('.txt'))) {
      errors.push(`stray entry in sheets/: ${entry.name}`);
    }
  });
}

function checkEncoding(files, errors) {
  files.forEach((f) => {
    const buf = fs.readFileSync(path.join(SHEETS_DIR, f));
    if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
      errors.push(`${f}: has a UTF-8 byte-order mark (BOM), should be plain UTF-8`);
    }
    const roundTrip = Buffer.from(buf.toString('utf8'), 'utf8');
    if (!roundTrip.equals(buf)) {
      errors.push(`${f}: not valid UTF-8 (contains malformed byte sequences)`);
    }
  });
}

function main() {
  const files = listSongFiles();
  const errors = [];

  checkIndex(files, parseIndex(), errors);
  checkCrossReferences(files, errors);
  checkDuplicates(files, errors);
  checkTitleDuplicates(files, errors);
  checkStrayFiles(errors);
  checkEncoding(files, errors);

  if (errors.length > 0) {
    console.error(`Consistency check failed: ${errors.length} issue(s) found\n`);
    errors.forEach((e) => console.error(`  ${e}`));
    process.exit(1);
  }

  console.log(`Consistency check passed: ${files.length} files, INDEX.md, cross-references, and titles all match.`);
}

main();
