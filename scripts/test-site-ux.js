#!/usr/bin/env node
// Checks the site-UX helpers: capo math, chord-spelling aliases, {define}
// parsing, alternate-arrangement links, and bridge paragraph classes.
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { ChordProParser, HtmlDivFormatter } = require('chordsheetjs');
const {
  resolveChordPosition,
  parseDefinesFromSheet,
  parseDefineDirective,
  buildChordDiagrams,
  suffixToDb,
} = require('./chord-diagrams');
const {
  capoFretForOffset,
  linkChordproReferences,
  separateSectionDirectives,
  clampFontScale,
} = require('./build-site');

const ROOT = path.resolve(__dirname, '..');
const SHEETS = path.join(ROOT, 'sheets');

function testCapo() {
  assert.strictEqual(capoFretForOffset(0), null);
  assert.strictEqual(capoFretForOffset(1), null);
  assert.strictEqual(capoFretForOffset(11), null);
  assert.strictEqual(capoFretForOffset(-1), 1);
  assert.strictEqual(capoFretForOffset(-2), 2);
  assert.strictEqual(capoFretForOffset(-11), 11);
  assert.strictEqual(capoFretForOffset(-12), null);
  assert.strictEqual(capoFretForOffset(-13), 1);
  assert.strictEqual(capoFretForOffset(-14), 2);
  for (let n = -24; n <= 24; n += 1) {
    const fret = capoFretForOffset(n);
    assert.ok(fret === null || (fret > 0 && fret < 12), `capo fret must be positive modulo 12, got ${fret} for ${n}`);
  }
}

function testSuffixAliases() {
  const cases = [
    ['C(9)', true],
    ['D(9)', true],
    ['G(9)', true],
    ['Cma7', true],
    ['CMaj7', true],
    ['Fma7', true],
    ['Cma9', true],
    ['E(4)', true],
    ['Dsus', true],
    ['A7(#9)', true],
    ['A7+9', true],
    ['Gma7(#9)', true],
    ['Bm(11)', true],
    ['Bm2', true],
    ['G2sus', true],
    ['C2 (add 6)', true],
    ['Fmaj7 (add 2)', true],
    ['E7sus (add 9)', true],
    ['G/Bm', true],
    ['D*', true],
    ['D-Dsus', true],
    ['-', false],
    ['A2#5', false],
  ];
  cases.forEach(([name, shouldResolve]) => {
    const position = resolveChordPosition(name);
    assert.strictEqual(Boolean(position), shouldResolve, `${name} resolve=${Boolean(position)}`);
  });
  assert.strictEqual(suffixToDb('(9)'), 'add9');
  assert.strictEqual(suffixToDb('ma7'), 'maj7');
  assert.strictEqual(suffixToDb('Maj7'), 'maj7');
  assert.strictEqual(suffixToDb('(4)'), 'sus4');
  assert.strictEqual(suffixToDb('sus'), 'sus4');
  assert.strictEqual(suffixToDb('m7'), 'm7');
}

function testDefines() {
  const files = fs.readdirSync(SHEETS).filter((name) => name.endsWith('.chordpro'));
  let directives = 0;
  files.forEach((filename) => {
    const content = fs.readFileSync(path.join(SHEETS, filename), 'utf8');
    const lines = content.match(/\{define:[^}]*\}/gi) || [];
    directives += lines.length;
    const parsed = parseDefinesFromSheet(content);
    assert.strictEqual(parsed.length, lines.length, `${filename} failed to parse every {define}`);
    parsed.forEach((def) => {
      assert.strictEqual(def.position.frets.length, 6, def.name);
    });
  });
  assert.ok(directives >= 46, `expected the repo's define directives, found ${directives}`);

  const shorthand = parseDefineDirective('{define: FM7: 0 X 0 0 5 6 0}');
  assert.deepStrictEqual(shorthand.absoluteFrets, [-1, 0, 0, 5, 6, 0]);
  const official = parseDefineDirective('{define: Cadd9 base-fret 1 frets - 3 2 0 3 3}');
  assert.deepStrictEqual(official.absoluteFrets, [-1, 3, 2, 0, 3, 3]);
  const wonderwall = parseDefineDirective('{define: Em7 1 base-frets 0 2 2 0 3 3}');
  assert.deepStrictEqual(wonderwall.absoluteFrets, [0, 2, 2, 0, 3, 3]);

  const sheet = fs.readFileSync(path.join(SHEETS, 'wonderwall-oasis.chordpro'), 'utf8');
  const defs = parseDefinesFromSheet(sheet);
  const custom = buildChordDiagrams(['C(9)', 'Cadd9', 'Em7'], defs);
  const generic = buildChordDiagrams(['C(9)', 'Cadd9', 'Em7'], []);
  assert.ok(custom['C(9)']);
  assert.notStrictEqual(custom['C(9)'], generic['C(9)'], 'C(9) should use the sheet {define: Cadd9} fingering');
  assert.notStrictEqual(custom.Em7, generic.Em7, 'Em7 should use the sheet define, not the generic database');
}

function testLinksAndBridge() {
  const html = '<div class="comment">Alternate arrangement — see also to_the_world_ii.chordpro and missing_song.chordpro</div>';
  const linked = linkChordproReferences(html, new Set(['to_the_world_ii']));
  assert.ok(linked.includes('href="to_the_world_ii.html"'));
  assert.ok(linked.includes('>to_the_world_ii.chordpro</a>'));
  assert.ok(!linked.includes('missing_song.html'));

  const raw = fs.readFileSync(path.join(SHEETS, 'blessed_be_your_name.chordpro'), 'utf8');
  const song = new ChordProParser().parse(separateSectionDirectives(raw));
  const formatted = new HtmlDivFormatter().format(song);
  assert.ok(formatted.includes('paragraph bridge'), 'bridge block should carry a bridge class');
  assert.ok(formatted.includes('paragraph chorus'), 'chorus block should keep its chorus class');
}

function testFontClamp() {
  assert.strictEqual(clampFontScale(1), 1);
  assert.strictEqual(clampFontScale(0.1), 0.8);
  assert.strictEqual(clampFontScale(3), 1.7);
  assert.strictEqual(clampFontScale('nope'), 1);
}

function main() {
  testCapo();
  testSuffixAliases();
  testDefines();
  testLinksAndBridge();
  testFontClamp();
  console.log('test-site-ux: ok');
}

main();
