#!/usr/bin/env node
// Repo consistency checks that go beyond per-file linting (see scripts/lint.js for that).
// See CONTRIBUTING.md for what to do when one of these fails.
//   1. index-missing   - every .chordpro file in sheets/ must have a row in INDEX.md
//   2. index-stray     - every file linked from INDEX.md must exist in sheets/
//   3. index-drift     - a song's {t:}/{st:} directives must match its INDEX.md row
//   4. cross-ref       - {c:...see also X.chordpro} and
//                        {c:...same title as X.chordpro} comments must point at real files
//   5. duplicate       - no two .chordpro files may have byte-identical content
//   6. title-duplicate - no two .chordpro files may share a normalized {t:} title
//                        (lowercase, accents folded, punctuation and extra whitespace
//                        removed) unless every colliding pair mutually cross-references:
//                          {c:Alternate arrangement — see also X.chordpro}
//                            same song, another arrangement
//                          {c:Distinct song — same title as X.chordpro}
//                            different songs that happen to share a title
//                        {st:} is not consulted: artist lines are often missing, sometimes
//                        an arrangement note, and sometimes wrong.
//   7. stray-file      - no unrecognized files/directories in the repo root, and no
//                        non-.chordpro entries in sheets/
//   8. encoding        - every .chordpro file must be valid UTF-8 with no BOM
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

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

// Comparison key for {t:}. Case, accents, punctuation, and extra whitespace should
// not hide a second copy of the same song ("Holy, Holy, Holy" == "holy holy holy",
// "You're" == "Youre", "Rock & Roll" == "Rock and Roll").
function normalizeTitle(title) {
  return title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['\u2018\u2019\u201B\u2032]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

// Filenames named by a relationship comment. seeAlso marks an alternate arrangement;
// distinct marks a different song that only shares a title. A comment that matches
// both phrases counts as both.
function linkedFiles(content) {
  const refs = [];
  const lines = content.split(/\r\n|\r|\n/);
  const commentRe = /\{c:([^}]*)\}/gi;
  lines.forEach((line, idx) => {
    commentRe.lastIndex = 0;
    let match;
    while ((match = commentRe.exec(line))) {
      const body = match[1];
      const seeAlso = /see also/i.test(body);
      const distinct = /distinct song/i.test(body) && /same title as/i.test(body);
      if (!seeAlso && !distinct) continue;
      const fileRe = /([A-Za-z0-9_.-]+\.chordpro)/gi;
      const seen = new Set();
      let fileMatch;
      while ((fileMatch = fileRe.exec(body))) {
        if (seen.has(fileMatch[1])) continue;
        seen.add(fileMatch[1]);
        refs.push({ file: fileMatch[1], line: idx + 1, seeAlso, distinct });
      }
    }
  });
  return refs;
}

function parseIndex() {
  const content = fs.readFileSync(path.join(ROOT, 'INDEX.md'), 'utf8');
  const rowRe = /^\|\s*(.*?)\s*\|\s*(.*?)\s*\|\s*\[.*?\]\((.*?)\)\s*\|$/;
  const rows = [];
  content.split(/\r\n|\r|\n/).forEach((line, idx) => {
    const m = line.match(rowRe);
    if (m && m[3] !== 'File') {
      rows.push({ title: m[1], artist: m[2], file: m[3], line: idx + 1 });
    }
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
    const reported = new Set();
    linkedFiles(content).forEach((ref) => {
      const key = `${ref.line}:${ref.file}`;
      if (reported.has(key)) return;
      reported.add(key);
      if (!fileSet.has(ref.file)) {
        errors.push(`${f}:${ref.line}: cross-reference points at ${ref.file}, which does not exist`);
      }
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

function checkTitleDuplicates(files, errors) {
  const sheets = files.map((f) => {
    const content = fs.readFileSync(path.join(SHEETS_DIR, f), 'utf8');
    const links = linkedFiles(content);
    const title = extractDirective(content, 't');
    return {
      file: f,
      title,
      norm: normalizeTitle(title),
      seeAlso: new Set(links.filter((ref) => ref.seeAlso).map((ref) => ref.file)),
      distinct: new Set(links.filter((ref) => ref.distinct).map((ref) => ref.file)),
    };
  });

  const groups = new Map();
  sheets.forEach((sheet) => {
    if (!sheet.norm) return;
    if (!groups.has(sheet.norm)) groups.set(sheet.norm, []);
    groups.get(sheet.norm).push(sheet);
  });

  // Files were inserted in listSongFiles() order, which is a code-unit sort.
  // Avoid localeCompare: it ignores underscores and dots under en_US and would
  // reorder names like holy_holy_holy vs holy_holy_holy_hymn.
  [...groups.keys()].sort().forEach((norm) => {
    const group = groups.get(norm);
    if (group.length < 2) return;
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        const a = group[i];
        const b = group[j];
        const seeMutual = a.seeAlso.has(b.file) && b.seeAlso.has(a.file);
        const distinctMutual = a.distinct.has(b.file) && b.distinct.has(a.file);
        if (seeMutual || distinctMutual) continue;
        const titles = a.title === b.title ? `"${a.title}"` : `"${a.title}" and "${b.title}"`;
        const lead = `${a.file}: shares normalized title "${norm}" (${titles}) with ${b.file}`;
        const oneWay = a.seeAlso.has(b.file) || b.seeAlso.has(a.file)
          || a.distinct.has(b.file) || b.distinct.has(a.file);
        if (oneWay) {
          errors.push(`${lead}; the {c:} cross-reference is not mutual`);
        } else {
          errors.push(
            `${lead}; add mutual {c:Alternate arrangement — see also X.chordpro} comments, `
            + 'or {c:Distinct song — same title as X.chordpro} if they are different songs',
          );
        }
      }
    }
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

  console.log(`Consistency check passed: ${files.length} files, INDEX.md, titles, and cross-references all match.`);
}

main();
