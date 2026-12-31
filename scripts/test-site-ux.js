#!/usr/bin/env node
// Checks the site-UX helpers: capo math, chord-spelling aliases, {define}
// parsing, alternate-arrangement links, bridge paragraph classes,
// alphabetical chord-diagram card order, live-transposing diagrams,
// Nashville numbers, wrapping of long {c:} notes, responsive song-page /
// tab layout, the partial-tab / stacked-chord lint rules, practice notes,
// Screen Wake Lock, and the song-page metronome.
'use strict';

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { ChordProParser, HtmlDivFormatter } = require('chordsheetjs');
const {
  resolveChordPosition,
  parseDefinesFromSheet,
  parseDefineDirective,
  buildChordDiagrams,
  suffixToDb,
  transposeDisplayChordName,
  collectTransposedChordNames,
  buildDiagramPositionCatalog,
  buildClientDiagramRuntime,
  renderChordDiagramSvg,
} = require('./chord-diagrams');
const {
  capoFretForOffset,
  linkChordproReferences,
  separateSectionDirectives,
  clampFontScale,
  clampBpm,
  bpmFromTapTimes,
  installChordTooltips,
  CHROME_CSS,
  CHORD_TOOLTIP_SCRIPT,
  songBadgeHtml,
  buildIndexPage,
  compareChordDiagramNames,
  sortedDiagramChordNames,
  buildChordDiagramsStrip,
  TRANSPOSE_SCRIPT,
  NASHVILLE_SCRIPT,
  NASHVILLE_KEY,
  parseSongKey,
  transposeSongKey,
  nashvilleNumberForChord,
  isLongCommentText,
  markLongComments,
  PERFORMANCE_KEY,
  COLUMNS_KEY,
  VIEW_SCRIPT,
  parseSetlistParam,
  SETLIST_KEY,
  SETLIST_SCRIPT,
  buildSetlistPage,
  PWA_SCRIPT,
  buildManifest,
  drawAppIcon,
  pngSize,
  listPrecacheUrls,
  buildServiceWorker,
  PRACTICE_KEY,
  PRACTICE_PANEL_HTML,
  PRACTICE_SCRIPT,
  WAKE_SCRIPT,
  METRONOME_SCRIPT,
  BPM_DEFAULT,
} = require('./build-site');
const {
  readSheetMeta,
  readSongTempo,
  parseTempoValue,
  isRealCalendarDate,
  checkOptionalMeta,
  checkOptionalTempo,
  tagCasingErrors,
  canonicalTagSpellings,
  listSongFiles,
  lintFile,
  lintFileWarnings,
  checkPartialTabBlocks,
  checkStackedChordLines,
} = require('./lint');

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

function testTagsAndPlayed() {
  assert.strictEqual(isRealCalendarDate('2026-12-20'), true);
  assert.strictEqual(isRealCalendarDate('2024-02-29'), true);
  assert.strictEqual(isRealCalendarDate('2000-02-29'), true);
  assert.strictEqual(isRealCalendarDate('2026-02-29'), false);
  assert.strictEqual(isRealCalendarDate('1900-02-29'), false);
  assert.strictEqual(isRealCalendarDate('2026-02-30'), false);
  assert.strictEqual(isRealCalendarDate('2026-13-01'), false);
  assert.strictEqual(isRealCalendarDate('2026-00-10'), false);
  assert.strictEqual(isRealCalendarDate('2026-2-20'), false);
  assert.strictEqual(isRealCalendarDate('12/20/2026'), false);
  assert.strictEqual(isRealCalendarDate('2026-12-20T00:00:00'), false);
  assert.strictEqual(isRealCalendarDate(''), false);

  const meta = readSheetMeta('{t:X}\n{meta: tags  LBC , Christmas }\n{meta: played 2026-12-20, 2027-04-18}\n');
  assert.deepStrictEqual(meta.tags, ['LBC', 'Christmas']);
  assert.deepStrictEqual(meta.played, ['2026-12-20', '2027-04-18']);
  const empty = readSheetMeta('{t:X}\n{meta: genre Hymn}\n');
  assert.deepStrictEqual(empty.tags, []);
  assert.deepStrictEqual(empty.played, []);
  const deduped = readSheetMeta('{meta: tags LBC, lbc}\n{meta: played 2026-12-20, 2026-12-20}\n');
  assert.deepStrictEqual(deduped.tags, ['LBC']);
  assert.deepStrictEqual(deduped.played, ['2026-12-20']);

  const errors = [];
  checkOptionalMeta('x.chordpro', '{t:Plain}\n', errors);
  assert.deepStrictEqual(errors, []);
  checkOptionalMeta('x.chordpro', '{meta: tags}\n{meta: tags LBC, lbc,}\n{meta: played}\n{meta: played 2026-02-30, 2026-12-20,}\n', errors);
  assert.ok(errors.some((message) => message.includes('must list at least one non-empty tag')));
  assert.ok(errors.some((message) => message.includes('duplicate tag "lbc"')));
  assert.ok(errors.some((message) => message.includes('empty entry')));
  assert.ok(errors.some((message) => message.includes('must list at least one YYYY-MM-DD date')));
  assert.ok(errors.some((message) => message.includes('invalid played date "2026-02-30"')));
  assert.ok(errors.some((message) => message.includes('has an empty entry; dates')));

  const canon = new Map([['lbc', { spelling: 'LBC', filename: 'behold_him.chordpro' }]]);
  const casing = tagCasingErrors('other.chordpro', '{meta: tags lbc}\n', canon);
  assert.strictEqual(casing.length, 1);
  assert.ok(casing[0].includes('use "LBC"'));
  assert.deepStrictEqual(tagCasingErrors('behold_him.chordpro', '{meta: tags lbc}\n', canon), []);

  const repoCanon = canonicalTagSpellings(listSongFiles());
  assert.deepStrictEqual(repoCanon.get('lbc'), { spelling: 'LBC', filename: 'all_creatures.chordpro' });
  [
    'behold_him.chordpro',
    'go_tell_it_on_the_mountain.chordpro',
    'to_the_world_ii.chordpro',
    'we_three_kings_of_orient_are.chordpro',
  ].forEach((name) => {
    const sheet = fs.readFileSync(path.join(SHEETS, name), 'utf8');
    assert.ok(sheet.includes('{meta: tags LBC}\n{meta: played 2026-12-20}\n'), name);
    assert.deepStrictEqual(lintFile(name).filter((message) => /tags|played/i.test(message)), [], name);
  });
  const whatChildIi = fs.readFileSync(path.join(SHEETS, 'what_child_is_this_ii.chordpro'), 'utf8');
  assert.ok(whatChildIi.includes('{meta: tags LBC}\n{meta: played 2024-12-08, 2026-12-20}\n'));
  assert.deepStrictEqual(
    lintFile('what_child_is_this_ii.chordpro').filter((message) => /tags|played/i.test(message)),
    [],
  );
  assert.deepStrictEqual(
    lintFile('amazing_grace.chordpro').filter((message) => /tags|played/i.test(message)),
    [],
  );

  const badges = songBadgeHtml('Christmas', 'Em', ['LBC'], ['2026-12-20', '2027-04-18']);
  assert.ok(badges.includes('class="tag-badge">LBC</span>'));
  assert.ok(badges.includes('class="played-badge">Played 2026-12-20, 2027-04-18</span>'));
  assert.strictEqual(songBadgeHtml('', '', [], []), '');

  const html = buildIndexPage([
    { title: 'Behold Him', artist: 'Paul Baloche', genre: 'Worship/CCM', key: 'A', slug: 'behold_him', tags: ['LBC'], played: ['2026-12-20'] },
    { title: 'Amazing Grace', artist: 'Traditional', genre: 'Hymn', key: 'G', slug: 'amazing_grace', tags: [], played: [] },
  ]);
  assert.ok(html.includes('data-tags="LBC"'));
  assert.ok(html.includes('data-played="2026-12-20"'));
  assert.ok(html.includes('data-tags=""'));
  assert.ok(html.includes('data-played=""'));
  assert.ok(html.includes('data-tag="LBC"'));
  assert.ok(html.includes('class="tag">LBC</span>'));
  assert.ok(html.includes('class="played">Played 2026-12-20</span>'));
  assert.ok(html.includes('aria-label="Filter by tag"'));
  assert.ok(html.includes('dataset.tags'));
  assert.ok(html.includes('dataset.played'));
  assert.ok(html.includes('activeTag'));
}

function testFontClamp() {
  assert.strictEqual(clampFontScale(1), 1);
  assert.strictEqual(clampFontScale(0.1), 0.8);
  assert.strictEqual(clampFontScale(3), 1.7);
  assert.strictEqual(clampFontScale('nope'), 1);
}

function ruleBlocks(css, selector) {
  const blocks = [];
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let match;
  while ((match = re.exec(stripped))) {
    const selectors = match[1].split(',').map((part) => part.trim().replace(/\s+/g, ' '));
    if (selectors.includes(selector)) blocks.push(match[2]);
  }
  return blocks;
}

function parseMargin(value) {
  const parts = value.trim().split(/\s+/).map((part) => {
    assert.match(part, /^-?\d+(\.\d+)?(px)?$/);
    if (part !== '0' && part !== '0px' && !part.endsWith('px')) {
      assert.fail(`margin length must use px, got ${part}`);
    }
    return parseFloat(part);
  });
  if (parts.length === 1) return { top: parts[0], bottom: parts[0] };
  if (parts.length === 2) return { top: parts[0], bottom: parts[0] };
  if (parts.length === 3) return { top: parts[0], bottom: parts[2] };
  assert.strictEqual(parts.length, 4);
  return { top: parts[0], bottom: parts[2] };
}

// CSS margin collapse: two positive margins keep the larger one, two negative
// margins keep the more negative one, and mixed margins add.
function collapsed(a, b) {
  if (a >= 0 && b >= 0) return Math.max(a, b);
  if (a < 0 && b < 0) return Math.min(a, b);
  return a + b;
}

function marginOf(css, selector) {
  const blocks = ruleBlocks(css, selector).filter((block) => /margin\s*:/.test(block));
  assert.strictEqual(blocks.length, 1, `${selector} should declare margin once`);
  const match = blocks[0].match(/margin\s*:\s*([^;]+)/);
  assert.ok(match, selector);
  return parseMargin(match[1]);
}

function testSongHeaderSpacing() {
  const title = marginOf(CHROME_CSS, 'h1.title');
  const subtitle = marginOf(CHROME_CSS, 'h2.subtitle');
  const badges = marginOf(CHROME_CSS, '.song-badges');
  const titleToBadges = collapsed(title.bottom, badges.top);
  const subtitleToBadges = collapsed(subtitle.bottom, badges.top);
  // The old -12px top margin overlapped the title. Both stacks need real air,
  // including when an artist subtitle sits between the title and the pills.
  assert.ok(badges.top >= 14, `badge margin-top ${badges.top}px overlaps the heading`);
  assert.ok(titleToBadges >= 14, `title-to-pills gap is ${titleToBadges}px`);
  assert.ok(subtitleToBadges >= 14, `subtitle-to-pills gap is ${subtitleToBadges}px`);
  assert.ok(title.bottom >= 0 && subtitle.top >= 0, 'title and artist stay a tight pair');
  const badgeBlock = ruleBlocks(CHROME_CSS, '.song-badges').join('\n');
  assert.match(badgeBlock, /flex-wrap:\s*wrap/);
  assert.match(badgeBlock, /gap:\s*8px/);
  assert.ok(!/margin[^;]*-\d/.test(badgeBlock), 'song-badges must not use a negative margin');
  // Wrapped tag / played-date chips share this row, so a narrow viewport
  // cannot zero the gap in the mobile override.
  const mobile = CHROME_CSS.match(/@media \(max-width: 420px\) \{([\s\S]*?)\n\}/);
  assert.ok(mobile);
  assert.ok(!/\.song-badges/.test(mobile[1]));
}

function testChordTooltipCss() {
  assert.ok(
    !/:hover[^{}]*\.chord-tooltip/.test(CHROME_CSS),
    'hover must not show a chord tooltip',
  );
  assert.ok(
    !/:focus[^{}]*\.chord-tooltip/.test(CHROME_CSS),
    'focus must not show a chord tooltip',
  );
  assert.match(CHROME_CSS, /\.tooltip-open > \.chord-tooltip \{\s*display:\s*block/);
  assert.match(CHROME_CSS, /pointer-events:\s*none/);
  const src = installChordTooltips.toString();
  assert.ok(CHORD_TOOLTIP_SCRIPT.includes(src));
  assert.ok(CHORD_TOOLTIP_SCRIPT.includes('installChordTooltips(document, window)'));
  ['scroll', 'wheel', 'touchmove', 'pointerleave', 'mouseleave', 'pointerdown', 'blur', 'visibilitychange', 'resize', 'Escape'].forEach((name) => {
    assert.ok(src.includes(name), `tooltip controller should handle ${name}`);
  });
  assert.ok(src.includes("addEventListener('scroll'") || src.includes('addEventListener("scroll"'));
  assert.ok(src.includes('capture: true'));
  assert.ok(src.includes('passive: true'));
  assert.ok(src.includes('(hover: hover) and (pointer: fine)'));
  assert.ok(!/style\.display\s*=/.test(src), 'inline display sticks after hover and piles popups up');
  assert.ok(!src.includes(":hover"), 'stuck :hover must not keep a popup open');
}

class FakeClassList {
  constructor() { this.values = new Set(); }
  add(...names) { names.forEach((name) => this.values.add(name)); }
  remove(name) { this.values.delete(name); }
  contains(name) { return this.values.has(name); }
}

class FakeNode {
  constructor(name) {
    this.nodeName = name;
    this.children = [];
    this.parentNode = null;
    this.classList = new FakeClassList();
    this.style = {};
    this.listeners = [];
    this.rect = { left: 16, top: 120, width: 28, height: 18, right: 44, bottom: 138 };
  }

  append(child) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  addEventListener(type, fn, options) {
    const capture = options === true || !!(options && options.capture);
    this.listeners.push({ type, fn, capture });
  }

  getBoundingClientRect() { return this.rect; }

  querySelector(sel) {
    return this.querySelectorAll(sel)[0] || null;
  }

  querySelectorAll(sel) {
    const out = [];
    const walk = (node) => {
      node.children.forEach((child) => {
        if (selectorMatches(child, sel)) out.push(child);
        walk(child);
      });
    };
    walk(this);
    return out;
  }

  contains(node) {
    let current = node;
    while (current) {
      if (current === this) return true;
      current = current.parentNode;
    }
    return false;
  }

  blur() { emit(this, 'blur'); }
}

function selectorMatches(node, sel) {
  if (sel === '.chord-tooltip') return node.classList.contains('chord-tooltip');
  if (sel === '.chord.has-diagram') {
    return node.classList.contains('chord') && node.classList.contains('has-diagram');
  }
  return false;
}

function emit(target, type, init) {
  const event = {
    type,
    target,
    pointerType: init && init.pointerType,
    key: init && init.key,
    movementX: init && Object.prototype.hasOwnProperty.call(init, 'movementX') ? init.movementX : undefined,
    movementY: init && Object.prototype.hasOwnProperty.call(init, 'movementY') ? init.movementY : undefined,
    stopPropagation() { this.stopped = true; },
    preventDefault() {},
  };
  const path = [];
  let node = target;
  while (node) {
    path.push(node);
    node = node.parentNode;
  }
  for (let i = path.length - 1; i >= 0 && !event.stopped; i -= 1) invoke(path[i], type, event, true);
  for (let i = 0; i < path.length && !event.stopped; i += 1) invoke(path[i], type, event, false);
  return event;
}

function invoke(node, type, event, capture) {
  (node.listeners || []).forEach((listener) => {
    if (!event.stopped && listener.type === type && listener.capture === capture) listener.fn(event);
  });
}

function tooltipHarness() {
  const win = new FakeNode('#window');
  win.innerWidth = 1280;
  win.fineHover = true;
  win.matchMedia = (query) => ({
    matches: query === '(hover: hover) and (pointer: fine)' ? win.fineHover !== false : false,
  });
  const doc = new FakeNode('#document');
  doc.hidden = false;
  doc.visibilityState = 'visible';
  win.append(doc);
  const body = new FakeNode('body');
  doc.body = body;
  doc.append(body);
  const sheet = new FakeNode('div');
  sheet.classList.add('chord-sheet');
  body.append(sheet);
  const chords = ['Em', 'D', 'Bm7'].map((name) => {
    const el = new FakeNode('div');
    el.classList.add('chord', 'has-diagram');
    el.name = name;
    const tip = new FakeNode('span');
    tip.classList.add('chord-tooltip');
    tip.rect = { left: 0, top: 0, width: 80, height: 96, right: 80, bottom: 96 };
    el.append(tip);
    el.tip = tip;
    sheet.append(el);
    return el;
  });
  installChordTooltips(doc, win);
  return { win, doc, body, sheet, chords };
}

function openNames(chords) {
  return chords.filter((el) => el.classList.contains('tooltip-open')).map((el) => el.name);
}

function testChordTooltipBehavior() {
  const { win, doc, body, sheet, chords } = tooltipHarness();
  const [em, d, bm] = chords;

  emit(em, 'pointerenter', { pointerType: 'mouse' });
  emit(d, 'pointerenter', { pointerType: 'mouse' });
  assert.deepStrictEqual(openNames(chords), ['D']);
  emit(d, 'pointerleave', { pointerType: 'mouse' });
  emit(d, 'mouseleave');
  assert.deepStrictEqual(openNames(chords), []);

  emit(em, 'mouseenter');
  emit(bm, 'mouseenter');
  assert.deepStrictEqual(openNames(chords), ['Bm7'], 'hovering a new chord closes the previous popup');
  emit(bm, 'mouseleave');
  assert.deepStrictEqual(openNames(chords), []);

  emit(em, 'pointerenter', { pointerType: 'mouse' });
  emit(win, 'scroll');
  assert.deepStrictEqual(openNames(chords), [], 'window scroll dismisses the hover popup');
  emit(em, 'pointerenter', { pointerType: 'mouse' });
  assert.deepStrictEqual(openNames(chords), [], 'a scroll must not re-open while the pointer is still');
  emit(win, 'pointermove', { pointerType: 'mouse', movementX: 4, movementY: 2 });
  emit(em, 'pointerenter', { pointerType: 'mouse' });
  assert.deepStrictEqual(openNames(chords), ['Em']);

  emit(win, 'wheel');
  assert.deepStrictEqual(openNames(chords), []);
  emit(win, 'pointermove', { pointerType: 'mouse', movementX: 1, movementY: 0 });
  emit(em, 'click');
  assert.deepStrictEqual(openNames(chords), ['Em']);
  emit(sheet, 'scroll');
  assert.deepStrictEqual(openNames(chords), [], 'scrolling a lyric row dismisses the popup');

  emit(em, 'click');
  emit(body, 'touchstart');
  emit(win, 'touchmove');
  assert.deepStrictEqual(openNames(chords), []);

  emit(em, 'click');
  emit(em, 'touchstart');
  emit(win, 'touchmove');
  assert.deepStrictEqual(openNames(chords), ['Em'], 'a wobble on the open chord is not a scroll');
  emit(em, 'pointerleave', { pointerType: 'mouse' });
  assert.deepStrictEqual(openNames(chords), ['Em'], 'a click-opened popup stays after pointerleave');

  emit(d, 'click');
  assert.deepStrictEqual(openNames(chords), ['D'], 'clicking another chord leaves only that popup');
  emit(body, 'pointerdown', { pointerType: 'mouse' });
  assert.deepStrictEqual(openNames(chords), []);
  emit(d, 'click');
  emit(body, 'click');
  assert.deepStrictEqual(openNames(chords), [], 'a click outside dismisses the popup');

  emit(bm, 'pointerdown', { pointerType: 'mouse' });
  emit(bm, 'focus');
  emit(bm, 'click');
  assert.deepStrictEqual(openNames(chords), ['Bm7'], 'a tap opens one popup instead of toggling it shut');
  emit(bm, 'pointerdown', { pointerType: 'mouse' });
  emit(bm, 'focus');
  emit(bm, 'click');
  assert.deepStrictEqual(openNames(chords), []);

  emit(em, 'focus');
  assert.deepStrictEqual(openNames(chords), ['Em']);
  emit(d, 'focus');
  assert.deepStrictEqual(openNames(chords), ['D']);
  emit(d, 'blur');
  assert.deepStrictEqual(openNames(chords), []);

  emit(em, 'click');
  emit(doc, 'keydown', { key: 'Escape' });
  assert.deepStrictEqual(openNames(chords), []);
  emit(em, 'click');
  doc.hidden = true;
  doc.visibilityState = 'hidden';
  emit(doc, 'visibilitychange');
  assert.deepStrictEqual(openNames(chords), []);
  doc.hidden = false;
  doc.visibilityState = 'visible';
  emit(em, 'click');
  emit(win, 'blur');
  assert.deepStrictEqual(openNames(chords), []);
  emit(em, 'click');
  emit(win, 'resize');
  assert.deepStrictEqual(openNames(chords), []);

  emit(em, 'pointerenter', { pointerType: 'touch' });
  emit(em, 'mouseenter');
  assert.deepStrictEqual(openNames(chords), [], 'a touch tap must not stick a hover popup');
  emit(em, 'click');
  assert.deepStrictEqual(openNames(chords), ['Em']);
  chords.forEach((el) => assert.ok(!el.tip.style.display, 'tooltip visibility stays in CSS, not inline style'));

  win.fineHover = false;
  emit(win, 'pointermove', { pointerType: 'mouse', movementX: 3, movementY: 1 });
  emit(d, 'pointerenter', { pointerType: 'mouse' });
  emit(d, 'mouseenter');
  assert.deepStrictEqual(openNames(chords), ['Em'], 'coarse pointers do not hover-open a second popup');
  emit(d, 'click');
  assert.deepStrictEqual(openNames(chords), ['D']);

  body.classList.add('transpose-active');
  emit(bm, 'click');
  emit(bm, 'pointerenter', { pointerType: 'mouse' });
  assert.deepStrictEqual(openNames(chords), ['Bm7'], 'transpose must keep inline chord tooltips available');
}

function diagramCardNames(html) {
  return [...html.matchAll(/<span class="chord-diagram-name">([^<]*)<\/span>/g)].map((match) => match[1]);
}

function assertAlphabetical(names, label) {
  const sorted = names.slice().sort(compareChordDiagramNames);
  assert.deepStrictEqual(names, sorted, `${label} diagram cards must be alphabetical, got ${names.join(', ')}`);
}

function testChordDiagramOrder() {
  assert.ok(compareChordDiagramNames('G', 'G/B') < 0, 'G before G/B');
  assert.ok(compareChordDiagramNames('G', 'G7') < 0, 'G before G7');
  assert.ok(compareChordDiagramNames('G', 'Gsus4') < 0, 'G before Gsus4');
  assert.ok(compareChordDiagramNames('G/B', 'G7') < 0, 'G/B before G7');
  assert.ok(compareChordDiagramNames('G7', 'G13') < 0, 'G7 before G13');
  assert.ok(compareChordDiagramNames('G7', 'Gsus4') < 0, 'G7 before Gsus4');
  assert.ok(compareChordDiagramNames('Am', 'Am7') < 0, 'Am before Am7');
  assert.ok(compareChordDiagramNames('A', 'Am') < 0, 'A before Am');
  assert.ok(compareChordDiagramNames('C', 'C#') < 0, 'C before C#');

  const unsorted = ['G7', 'Am', 'G', 'C', 'Am7', 'G/B', 'Gsus4', 'G', 'G13'];
  const diagrams = Object.fromEntries([...new Set(unsorted)].map((name) => [name, `<svg data-chord="${name}"></svg>`]));
  const expected = ['Am', 'Am7', 'C', 'G', 'G/B', 'G7', 'G13', 'Gsus4'];
  assert.deepStrictEqual(sortedDiagramChordNames(unsorted, diagrams), expected);
  const strip = buildChordDiagramsStrip(unsorted, diagrams);
  assert.deepStrictEqual(diagramCardNames(strip), expected);
  assertAlphabetical(diagramCardNames(strip), 'synthetic strip');

  // song.getChords() is unique and in order of first appearance; the strip
  // must still come out alphabetical after the same pipeline build-site uses.
  const appearanceOrders = [];
  listSongFiles().forEach((filename) => {
    const rawContent = fs.readFileSync(path.join(SHEETS, filename), 'utf8');
    const song = new ChordProParser().parse(separateSectionDirectives(rawContent));
    const originalChords = song.getChords();
    if (!originalChords.length) return;
    const definitions = parseDefinesFromSheet(rawContent);
    const songDiagrams = buildChordDiagrams(originalChords, definitions);
    const names = diagramCardNames(buildChordDiagramsStrip(originalChords, songDiagrams));
    assertAlphabetical(names, filename);
    const appearance = [...new Set(originalChords)].filter((name) => songDiagrams[name]);
    if (appearance.join('\0') !== names.join('\0')) appearanceOrders.push(filename);
  });
  assert.ok(
    appearanceOrders.length > 0,
    'expected at least one song whose appearance order differs from alphabetical order',
  );

  // Client-side transpose re-renders the diagram strip for the displayed
  // chord names, so it must keep the same alphabetical compare used at build.
  assert.ok(TRANSPOSE_SCRIPT.includes('.chord[data-chord]'));
  assert.ok(TRANSPOSE_SCRIPT.includes('.chord-diagrams'));
  assert.ok(TRANSPOSE_SCRIPT.includes('chord-diagram-card'));
  assert.ok(TRANSPOSE_SCRIPT.includes("localeCompare(b, 'en', { numeric: true, sensitivity: 'base' })"));
  assert.ok(TRANSPOSE_SCRIPT.includes("document.body.classList.toggle('transpose-active', offset !== 0)"));
  assert.ok(!CHROME_CSS.includes('body.transpose-active .chord-diagrams { opacity: 0.35; }'));
  assert.ok(!CHROME_CSS.includes('body.transpose-active .chord-sheet .chord-tooltip'));
}

function testDiagramCatalogRuntime() {
  assert.strictEqual(transposeDisplayChordName('G', 1), 'Ab');
  assert.strictEqual(transposeDisplayChordName('A/C#', -1), 'Ab/C');
  assert.strictEqual(transposeDisplayChordName('F#m7', 2), 'Abm7');
  assert.strictEqual(transposeDisplayChordName('N.C.', 1), 'N.C.');

  const names = collectTransposedChordNames(['G', 'C', 'A2#5', 'D-Dsus']);
  assert.ok(names.includes('Ab'));
  assert.ok(names.includes('F'));
  const catalog = buildDiagramPositionCatalog(names);
  assert.ok(catalog.G);
  assert.ok(catalog.Ab);
  assert.ok(!catalog['A2#5']);
  assert.strictEqual(
    renderChordDiagramSvg(catalog.G),
    buildChordDiagrams(['G'], []).G,
    'catalog SVG must match the build-time renderer',
  );
  const runtime = buildClientDiagramRuntime(catalog);
  assert.ok(runtime.includes('window.LeadSheetDiagrams'));
  assert.ok(runtime.includes('"G"'));
  assert.ok(runtime.length < 400000, `diagram runtime should stay compact, got ${runtime.length} bytes`);
}

function testNashvilleHelpers() {
  assert.deepStrictEqual(parseSongKey('G'), { tonic: 'G', semitone: 7, minor: false, display: 'G' });
  assert.strictEqual(parseSongKey('Am').minor, true);
  assert.strictEqual(parseSongKey('Bb').semitone, 10);
  assert.strictEqual(parseSongKey(''), null);
  assert.strictEqual(parseSongKey('H'), null);
  assert.strictEqual(transposeSongKey('F', 1), 'F#');
  assert.strictEqual(transposeSongKey('Am', 2), 'Bm');
  assert.strictEqual(transposeSongKey('Bb', -1), 'A');
  assert.strictEqual(nashvilleNumberForChord('G', 'G'), '1');
  assert.strictEqual(nashvilleNumberForChord('Am', 'G'), '2m');
  assert.strictEqual(nashvilleNumberForChord('Bm', 'G'), '3m');
  assert.strictEqual(nashvilleNumberForChord('C', 'G'), '4');
  assert.strictEqual(nashvilleNumberForChord('D', 'G'), '5');
  assert.strictEqual(nashvilleNumberForChord('Em', 'G'), '6m');
  assert.strictEqual(nashvilleNumberForChord('F#dim', 'G'), '7dim');
  assert.strictEqual(nashvilleNumberForChord('G/B', 'G'), '1/3');
  assert.strictEqual(nashvilleNumberForChord('F/A', 'F'), '1/3');
  assert.strictEqual(nashvilleNumberForChord('Bb', 'F'), '4');
  assert.strictEqual(nashvilleNumberForChord('D/F#', 'F'), '6/♯1');
  assert.strictEqual(nashvilleNumberForChord('F', 'G'), '♭7');
  assert.strictEqual(nashvilleNumberForChord('Eb', 'G'), '♭6');
  assert.strictEqual(nashvilleNumberForChord('Bb', 'G'), '♭3');
  assert.strictEqual(nashvilleNumberForChord('C#', 'G'), '♯4');
  assert.strictEqual(nashvilleNumberForChord('G7', 'G'), '17');
  assert.strictEqual(nashvilleNumberForChord('Cmaj7', 'G'), '4maj7');
  assert.strictEqual(nashvilleNumberForChord('Dsus4', 'G'), '5sus4');
  assert.strictEqual(nashvilleNumberForChord('Aadd9', 'G'), '2add9');
  assert.strictEqual(nashvilleNumberForChord('Caug', 'G'), '4aug');
  assert.strictEqual(nashvilleNumberForChord('Am', 'Am'), '1m');
  assert.strictEqual(nashvilleNumberForChord('C', 'Am'), '♭3');
  assert.strictEqual(nashvilleNumberForChord('G', 'Am'), '♭7');
  assert.strictEqual(nashvilleNumberForChord('N.C.', 'G'), 'N.C.');
  assert.strictEqual(nashvilleNumberForChord('G', ''), 'G');
  assert.ok(TRANSPOSE_SCRIPT.includes('data-sounding-chord'));
  assert.ok(TRANSPOSE_SCRIPT.includes('transposeSongKey'));
  assert.ok(TRANSPOSE_SCRIPT.includes('window.applyNashvilleDisplay'));
  assert.ok(NASHVILLE_SCRIPT.includes(JSON.stringify(NASHVILLE_KEY)));
  assert.ok(NASHVILLE_SCRIPT.includes('nashvilleNumberForChord'));
  assert.match(CHROME_CSS, /#nashville-toggle/);
  const badge = songBadgeHtml('Hymn', 'F', [], []);
  assert.ok(badge.includes('data-original-key="F"'));
}

function testPerformanceViewHelpers() {
  assert.strictEqual(isLongCommentText('Verse 1'), false);
  assert.strictEqual(isLongCommentText('Chorus'), false);
  assert.strictEqual(isLongCommentText('Source: Ultimate Guitar chart uploaded by Chris (3 pages).'), true);
  assert.strictEqual(isLongCommentText('Capo: 4th fret (Am shapes sound in C# minor). Words and Music by John Phillips.'), true);
  const marked = markLongComments('<div class="comment">Verse 1</div><div class="comment">Source: a long transcription note that should hide in performance mode.</div>');
  assert.ok(marked.includes('<div class="comment">Verse 1</div>'));
  assert.ok(marked.includes('comment comment-note'));
  assert.ok(VIEW_SCRIPT.includes(JSON.stringify(PERFORMANCE_KEY)));
  assert.ok(VIEW_SCRIPT.includes(JSON.stringify(COLUMNS_KEY)));
  assert.match(CHROME_CSS, /html\.performance-mode/);
  assert.match(CHROME_CSS, /html\.columns-2/);
  assert.match(CHROME_CSS, /break-inside:\s*avoid/);
  const printCss = CHROME_CSS.slice(CHROME_CSS.indexOf('@media print'));
  assert.match(printCss, /html\.columns-2 \.chord-sheet \{ column-count: 1; \}/);
}

function testSetlistShareHelpers() {
  assert.deepStrictEqual(parseSetlistParam('amazing_grace,behold_him'), ['amazing_grace', 'behold_him']);
  assert.deepStrictEqual(parseSetlistParam(' amazing_grace, nope!, behold_him '), ['amazing_grace', 'behold_him']);
  assert.deepStrictEqual(parseSetlistParam(''), []);
  assert.ok(SETLIST_SCRIPT.includes('parseSetlistParam'));
  assert.ok(SETLIST_SCRIPT.includes('setlist-copy'));
  assert.ok(SETLIST_SCRIPT.includes('Save to my setlist') || SETLIST_SCRIPT.includes('setlist-import'));
  const html = buildIndexPage([
    { title: 'Amazing Grace', artist: '', genre: 'Hymn', key: 'F', slug: 'amazing_grace', tags: [], played: [] },
    { title: 'Behold Him', artist: '', genre: 'Worship/CCM', key: 'A', slug: 'behold_him', tags: [], played: [] },
  ]);
  assert.ok(html.includes('id="setlist-copy"'));
  assert.ok(html.includes('id="setlist-print"'));
  assert.ok(html.includes('id="setlist-shared"'));
  assert.ok(html.includes('id="setlist-import"'));
  const printPage = buildSetlistPage([
    { title: 'Amazing Grace', artist: '', slug: 'amazing_grace' },
    { title: 'Behold Him', artist: '', slug: 'behold_him' },
  ]);
  assert.ok(printPage.includes('songs/'));
  assert.ok(printPage.includes('setlist-print-song'));
  assert.match(CHROME_CSS, /break-before:\s*page/);
  assert.match(CHROME_CSS, /page-break-before:\s*always/);
  const printCss = CHROME_CSS.slice(CHROME_CSS.indexOf('@media print'));
  assert.match(printCss, /\.setlist-print-bar/);
  assert.match(printCss, /\.setlist-panel/);
}

function testPwaHelpers() {
  const manifest = JSON.parse(buildManifest());
  assert.strictEqual(manifest.name, 'Lead Sheets');
  assert.strictEqual(manifest.short_name, 'Lead Sheets');
  assert.strictEqual(manifest.start_url, './');
  assert.strictEqual(manifest.scope, './');
  assert.strictEqual(manifest.display, 'standalone');
  assert.strictEqual(manifest.theme_color, '#b68235');
  assert.strictEqual(manifest.background_color, '#f3f2f2');
  assert.deepStrictEqual(manifest.icons.map((icon) => icon.sizes), ['192x192', '512x512']);
  assert.deepStrictEqual(pngSize(drawAppIcon(192)), { width: 192, height: 192 });
  assert.deepStrictEqual(pngSize(drawAppIcon(512)), { width: 512, height: 512 });
  const urls = listPrecacheUrls(['amazing_grace', 'behold_him']);
  assert.ok(urls.includes('./index.html'));
  assert.ok(urls.includes('./style.css'));
  assert.ok(urls.includes('./chord-diagram-runtime.js'));
  assert.ok(urls.includes('./manifest.webmanifest'));
  assert.ok(urls.includes('./songs/amazing_grace.html'));
  const sw = buildServiceWorker('abc123def456', urls);
  assert.ok(sw.includes("CACHE_NAME = 'lead-sheets-abc123def456'"));
  assert.ok(sw.includes('BATCH_SIZE = 40'));
  assert.ok(sw.includes('./songs/amazing_grace.html'));
  assert.ok(PWA_SCRIPT.includes("./sw.js"));
  assert.ok(PWA_SCRIPT.includes("../sw.js"));
  assert.ok(PWA_SCRIPT.includes("offline"));
  assert.match(CHROME_CSS, /\.offline-indicator/);
}

function chromeBinary() {
  const candidates = [
    process.env.CHROME_PATH,
    '/usr/local/bin/google-chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  return candidates.find((candidate) => {
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return true;
    } catch {
      return false;
    }
  }) || null;
}

function httpGetJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        try { resolve(JSON.parse(data)); } catch (err) { reject(err); }
      });
    }).on('error', reject);
  });
}

async function waitForDebugger(port, chrome, stderrChunks) {
  const urls = [
    `http://127.0.0.1:${port}/json/version`,
    `http://localhost:${port}/json/version`,
    `http://[::1]:${port}/json/version`,
  ];
  // Cold GitHub-hosted runners can take longer than a few seconds to open
  // the DevTools port, especially on the first Chrome launch.
  for (let i = 0; i < 150; i += 1) {
    if (chrome.exitCode !== null) {
      const stderr = Buffer.concat(stderrChunks).toString('utf8').trim();
      throw new Error(`Chrome exited before DevTools started (code ${chrome.exitCode})${stderr ? `: ${stderr}` : ''}`);
    }
    for (const url of urls) {
      try {
        return await httpGetJson(url);
      } catch {
        // Chrome may bind IPv4, IPv6, or localhost depending on the runner.
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  const stderr = Buffer.concat(stderrChunks).toString('utf8').trim();
  throw new Error(`Chrome DevTools did not start${stderr ? `: ${stderr}` : ''}`);
}

class CdpSession {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    });
  }

  send(method, params = {}, sessionId) {
    const id = this.nextId;
    this.nextId += 1;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    this.ws.send(JSON.stringify(payload));
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
    });
  }
}

function unusedPort() {
  return 9200 + Math.floor(Math.random() * 500);
}

async function withChrome(run) {
  const binary = chromeBinary();
  assert.ok(binary, 'Chrome is required to measure rendered comment wrapping');
  const port = unusedPort();
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'site-ux-chrome-'));
  const stderrChunks = [];
  const chrome = spawn(binary, [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--disable-dev-shm-usage',
    '--no-first-run',
    '--no-default-browser-check',
    '--remote-debugging-address=127.0.0.1',
    `--remote-debugging-port=${port}`,
    '--remote-allow-origins=*',
    `--user-data-dir=${userData}`,
    'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'], detached: true });
  chrome.stderr.on('data', (chunk) => { stderrChunks.push(chunk); });
  try {
    const version = await waitForDebugger(port, chrome, stderrChunks);
    const ws = new WebSocket(version.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve);
      ws.addEventListener('error', reject);
    });
    const cdp = new CdpSession(ws);
    try {
      await run(cdp);
    } finally {
      ws.close();
    }
  } finally {
    try { process.kill(-chrome.pid, 'SIGKILL'); } catch { chrome.kill('SIGKILL'); }
    await new Promise((resolve) => {
      if (chrome.exitCode !== null) resolve();
      else chrome.once('exit', resolve);
      setTimeout(resolve, 1000);
    });
    try {
      fs.rmSync(userData, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
    } catch {
      // Chrome can keep the profile directory busy for a moment after exit.
    }
  }
}

async function openSongPage(cdp, fileUrl, viewport, media, initScript) {
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  await cdp.send('Page.enable', {}, sessionId);
  await cdp.send('Runtime.enable', {}, sessionId);
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: viewport.width,
    height: viewport.height,
    deviceScaleFactor: 1,
    mobile: viewport.width <= 420,
  }, sessionId);
  if (media) await cdp.send('Emulation.setEmulatedMedia', { media }, sessionId);
  if (initScript) {
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: initScript }, sessionId);
  }
  await cdp.send('Page.navigate', { url: fileUrl }, sessionId);
  await new Promise((resolve) => setTimeout(resolve, 800));
  return { sessionId, targetId };
}

async function evaluate(cdp, sessionId, expression) {
  const result = await cdp.send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
  }, sessionId);
  if (result.exceptionDetails) {
    const detail = result.exceptionDetails.exception && result.exceptionDetails.exception.description;
    throw new Error(detail || result.exceptionDetails.text || 'page evaluation failed');
  }
  return result.result.value;
}

const COMMENT_LAYOUT_JS = `(() => {
  const sheet = document.querySelector('.chord-sheet');
  const main = document.querySelector('main');
  const sheetRect = sheet.getBoundingClientRect();
  const mainRect = main.getBoundingClientRect();
  const comments = [...document.querySelectorAll('.chord-sheet .comment')].map((el) => {
    const style = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    const row = el.closest('.row');
    const rowStyle = row ? getComputedStyle(row) : null;
    return {
      text: el.textContent.trim(),
      whiteSpace: style.whiteSpace,
      overflowX: style.overflowX,
      overflowWrap: style.overflowWrap,
      fontStyle: style.fontStyle,
      borderLeftWidth: style.borderLeftWidth,
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
      height: rect.height,
      lineHeight: parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.6,
      right: rect.right,
      left: rect.left,
      rowFlexWrap: rowStyle && rowStyle.flexWrap,
      rowMaxWidth: rowStyle && rowStyle.maxWidth,
    };
  });
  const lyrics = document.querySelector('.chord-sheet .lyrics');
  const tab = document.querySelector('.chord-sheet .tab-block');
  const lyricRow = document.querySelector('.chord-sheet .row:has(.lyrics)');
  return {
    sheetRight: sheetRect.right,
    sheetLeft: sheetRect.left,
    mainRight: mainRect.right,
    sheetClientWidth: sheet.clientWidth,
    comments,
    lyricsWhiteSpace: lyrics ? getComputedStyle(lyrics).whiteSpace : null,
    tabWhiteSpace: tab ? getComputedStyle(tab).whiteSpace : null,
    lyricRowFlexWrap: lyricRow ? getComputedStyle(lyricRow).flexWrap : null,
    lyricRowWidth: lyricRow ? getComputedStyle(lyricRow).width : null,
  };
})()`;

function assertCommentWraps(layout, label) {
  assert.ok(layout.comments.length > 0, `${label} should render {c:} comments`);
  layout.comments.forEach((comment) => {
    assert.strictEqual(comment.whiteSpace, 'normal', `${label} comment white-space`);
    assert.notStrictEqual(comment.overflowX, 'hidden', `${label} comment overflow-x`);
    assert.strictEqual(comment.fontStyle, 'italic', `${label} comment stays italic`);
    assert.ok(parseFloat(comment.borderLeftWidth) >= 2, `${label} comment keeps the left accent border`);
    assert.ok(
      comment.scrollWidth <= comment.clientWidth + 1,
      `${label} comment overflowed: scrollWidth ${comment.scrollWidth} > clientWidth ${comment.clientWidth} (${comment.text.slice(0, 48)})`,
    );
    assert.ok(
      comment.right <= layout.sheetRight + 1 && comment.right <= layout.mainRight + 1,
      `${label} comment clipped past the page: right ${comment.right} sheet ${layout.sheetRight} main ${layout.mainRight}`,
    );
  });
  const wrapping = layout.comments.filter((comment) => comment.text.length >= 140);
  assert.ok(wrapping.length > 0, `${label} should render a long {c:} comment/quote`);
  wrapping.forEach((comment) => {
    assert.ok(
      comment.height > comment.lineHeight * 1.6,
      `${label} long comment should wrap onto multiple lines, height ${comment.height} (${comment.text.slice(0, 48)})`,
    );
  });
}

async function testCommentQuoteWrapping() {
  const commentCss = ruleBlocks(CHROME_CSS, '.chord-sheet .comment').join('\n');
  assert.match(commentCss, /white-space:\s*normal/);
  assert.match(commentCss, /overflow-wrap:\s*anywhere/);
  assert.match(commentCss, /font-style:\s*italic/);
  assert.match(commentCss, /border-left:\s*2px solid/);
  const commentRowCss = ruleBlocks(CHROME_CSS, '.chord-sheet .row:has(.comment)').join('\n');
  assert.match(commentRowCss, /max-width:\s*100%/);
  assert.match(commentRowCss, /flex-wrap:\s*wrap/);
  const lyricRowCss = ruleBlocks(CHROME_CSS, '.chord-sheet .row').join('\n');
  assert.match(lyricRowCss, /flex-wrap:\s*nowrap/);
  assert.match(lyricRowCss, /width:\s*max-content/);
  assert.match(ruleBlocks(CHROME_CSS, '.chord-sheet .lyrics').join('\n'), /white-space:\s*pre/);
  assert.match(ruleBlocks(CHROME_CSS, '.chord-sheet .tab-block').join('\n'), /white-space:\s*pre/);

  const build = spawnSync(process.execPath, [path.join(__dirname, 'build-site.js')], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  assert.strictEqual(build.status, 0, build.stderr || build.stdout || 'build-site failed');

  const pages = [
    { slug: 'desperado-eagles', file: path.join(ROOT, '_site', 'songs', 'desperado-eagles.html') },
    { slug: 'how_insensitive', file: path.join(ROOT, '_site', 'songs', 'how_insensitive.html') },
    { slug: 'california_dreamin', file: path.join(ROOT, '_site', 'songs', 'california_dreamin.html') },
    { slug: 'wonderwall-oasis', file: path.join(ROOT, '_site', 'songs', 'wonderwall-oasis.html') },
  ];
  pages.forEach((page) => assert.ok(fs.existsSync(page.file), `${page.slug} page missing`));

  await withChrome(async (cdp) => {
    const viewports = [
      { name: 'desktop', width: 1280, height: 900, media: 'screen' },
      { name: 'mobile', width: 390, height: 844, media: 'screen' },
      { name: 'print', width: 800, height: 1100, media: 'print' },
    ];
    for (const page of pages) {
      const fileUrl = `file://${page.file}`;
      for (const viewport of viewports) {
        if (page.slug === 'wonderwall-oasis' && viewport.name !== 'desktop') continue;
        const { sessionId, targetId } = await openSongPage(cdp, fileUrl, viewport, viewport.media);
        const layout = await evaluate(cdp, sessionId, COMMENT_LAYOUT_JS);
        const label = `${page.slug} ${viewport.name}`;
        if (page.slug !== 'wonderwall-oasis') assertCommentWraps(layout, label);
        if (layout.lyricsWhiteSpace) {
          assert.strictEqual(layout.lyricsWhiteSpace, 'pre', `${label} lyrics must keep white-space:pre`);
        }
        if (layout.lyricRowFlexWrap) {
          assert.strictEqual(layout.lyricRowFlexWrap, 'nowrap', `${label} lyric rows must stay nowrap`);
        }
        if (page.slug === 'wonderwall-oasis') {
          assert.strictEqual(layout.tabWhiteSpace, 'pre', 'tab blocks must keep white-space:pre');
          const source = layout.comments.find((comment) => /NOTE: use the above strumming/.test(comment.text));
          assert.ok(source, 'wonderwall note comment');
          assert.ok(source.scrollWidth <= source.clientWidth + 1, 'wonderwall note should wrap');
        }
        await cdp.send('Target.closeTarget', { targetId });
      }
    }
  });
}

function tabSystemsFromSheet(content) {
  const systems = [];
  const blocks = content.match(/\{sot\}[\s\S]*?\{eot\}/gi) || [];
  blocks.forEach((block) => {
    let current = [];
    block.split(/\r?\n/).forEach((line) => {
      if (/^[eEbBgGdDaA]\|/.test(line)) {
        current.push(line);
        return;
      }
      if (current.length) {
        systems.push(current);
        current = [];
      }
    });
    if (current.length) systems.push(current);
  });
  return systems;
}

function testPartialTabAndStackedChordLint() {
  const americanGirl = fs.readFileSync(path.join(SHEETS, 'american_girl-tom_petty.chordpro'), 'utf8');
  assert.deepStrictEqual(
    lintFile('american_girl-tom_petty.chordpro').filter((message) => /tab system|six strings/i.test(message)),
    [],
  );
  const americanGirlTab = americanGirl.match(/\{sot\}[\s\S]*?\{eot\}/);
  assert.ok(americanGirlTab, 'American Girl should keep a {sot} tab block');
  const americanGirlLines = americanGirlTab[0].split(/\r?\n/).filter((line) => /^[eBGDAE]\|/.test(line));
  assert.deepStrictEqual(americanGirlLines.map((line) => line[0]), ['e', 'B', 'G', 'D', 'A', 'E']);
  assert.strictEqual(new Set(americanGirlLines.map((line) => line.length)).size, 1);
  assert.ok(americanGirlLines[5].includes('--3--3--3----3--4----5--5--10-----3--3--3----3--4----5--5---'));

  const partialErrors = [];
  checkPartialTabBlocks('partial.chordpro', '{sot}\nE--3--3--3----3--4----5--5--10-----\n{eot}\n', partialErrors);
  assert.strictEqual(partialErrors.length, 1);
  assert.match(partialErrors[0], /missing string\(s\) e, B, G, D, A/);

  const legendErrors = [];
  checkPartialTabBlocks(
    'legend.chordpro',
    '{sot}\n(4x)\nAm        C        D        F\ne|-----|\nB|-----|\nG|-----|\nD|-----|\nA|-----|\nE|-----|\n{c:legend}\n{eot}\n',
    legendErrors,
  );
  assert.deepStrictEqual(legendErrors, []);

  const unlabeledErrors = [];
  checkPartialTabBlocks(
    'unlabeled.chordpro',
    '{sot}\n|-----2-------|\n|---3---3---3-|\n|-4-------2---|\n{eot}\n',
    unlabeledErrors,
  );
  assert.deepStrictEqual(unlabeledErrors, []);

  const stacked = [];
  checkStackedChordLines(
    'stacked.chordpro',
    'D  A      D/F#  G\nI  have a Maker\n[D]I have a [A]Maker\n',
    stacked,
  );
  assert.strictEqual(stacked.length, 1);
  assert.match(stacked[0], /stacked\.chordpro:1/);

  const instruction = [];
  checkStackedChordLines(
    'instruction.chordpro',
    'Em   C    D\nC    D    F  C (walk down bass to A)\nThe pathway is broken\n',
    instruction,
  );
  assert.deepStrictEqual(instruction, []);

  const legacy = [
    'he_know_my_name.chordpro',
    'if_youre_gone-matchbox_20.chordpro',
  ];
  legacy.forEach((name) => {
    assert.ok(lintFileWarnings(name).length > 0, `${name} should still warn about stacked chords`);
    assert.deepStrictEqual(
      lintFile(name).filter((message) => /stacked chord/i.test(message)),
      [],
      `${name} stacked chords must warn, not fail lint`,
    );
  });
  assert.deepStrictEqual(lintFileWarnings('american_girl-tom_petty.chordpro'), []);
  assert.deepStrictEqual(lintFileWarnings('if_you_want_me_to-ginny_owens.chordpro'), []);
  assert.deepStrictEqual(lintFileWarnings('everything-michael_buble.chordpro'), []);
  assert.deepStrictEqual(lintFileWarnings('landslide-fleetwood_mac.chordpro'), []);
}

function testBlackbirdSixStringTab() {
  const sheet = fs.readFileSync(path.join(SHEETS, 'blackbird-beatles.chordpro'), 'utf8');
  assert.match(sheet, /all six strings in standard order/);
  const systems = tabSystemsFromSheet(sheet);
  assert.ok(systems.length >= 12, `expected Blackbird tab systems, found ${systems.length}`);
  systems.forEach((system, index) => {
    const labels = system.map((line) => line[0]);
    assert.deepStrictEqual(labels, ['e', 'B', 'G', 'D', 'A', 'E'], `Blackbird system ${index + 1} strings`);
    const widths = new Set(system.map((line) => line.length));
    assert.strictEqual(widths.size, 1, `Blackbird system ${index + 1} lines must share one width`);
    const closing = new Set(system.map((line) => line.lastIndexOf('|')));
    assert.strictEqual(closing.size, 1, `Blackbird system ${index + 1} closing bars must align`);
    system.forEach((line) => {
      assert.ok(line.includes('|'), `Blackbird system ${index + 1} line needs bar lines`);
    });
  });
  [
    'B|--0-----1-----3----12----12----12----12---|',
    'A|---------0-----2-----0-----0-----0-----0--|',
    'E|-(3)--------------------------------------|',
    'B|--(5)--------(3)---------7--------(5)-----|',
    'A|---3----------4----------5---------6------|',
    'E|----------------------------(3)----(3)--|',
  ].forEach((fragment) => {
    assert.ok(sheet.includes(fragment), `Blackbird should keep original notes: ${fragment}`);
  });
}

const RESPONSIVE_LAYOUT_JS = `(() => {
  const doc = document.documentElement;
  const main = document.querySelector('main');
  const sheet = document.querySelector('.chord-sheet');
  const mainRect = main.getBoundingClientRect();
  const sheetRect = sheet.getBoundingClientRect();
  const comments = [...document.querySelectorAll('.chord-sheet .comment')].map((el) => {
    const style = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    return {
      text: el.textContent.trim(),
      whiteSpace: style.whiteSpace,
      overflowWrap: style.overflowWrap,
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
      height: rect.height,
      lineHeight: parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.6,
      right: rect.right,
    };
  });
  const lyrics = document.querySelector('.chord-sheet .lyrics');
  const lyricRow = document.querySelector('.chord-sheet .row:has(.lyrics)');
  const tabs = [...document.querySelectorAll('.chord-sheet .tab-block')].map((el) => {
    const style = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    return {
      overflowX: style.overflowX,
      whiteSpace: style.whiteSpace,
      boxSizing: style.boxSizing,
      maxWidth: style.maxWidth,
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
      left: rect.left,
      right: rect.right,
      text: el.textContent,
    };
  });
  return {
    pageScrollWidth: doc.scrollWidth,
    pageClientWidth: doc.clientWidth,
    viewportWidth: window.innerWidth,
    mainWidth: mainRect.width,
    mainRight: mainRect.right,
    sheetRight: sheetRect.right,
    comments,
    lyricsWhiteSpace: lyrics ? getComputedStyle(lyrics).whiteSpace : null,
    lyricRowFlexWrap: lyricRow ? getComputedStyle(lyricRow).flexWrap : null,
    tabs,
  };
})()`;

async function testResponsiveSongAndTabLayout() {
  const songMainCss = [
    ...ruleBlocks(CHROME_CSS, 'body[data-slug] main'),
  ].join('\n');
  assert.match(songMainCss, /min\(100%/);
  const tabRowCss = ruleBlocks(CHROME_CSS, '.chord-sheet .row:has(.tab)').join('\n');
  assert.match(tabRowCss, /max-width:\s*100%/);
  assert.match(tabRowCss, /min-width:\s*0/);
  const tabCss = ruleBlocks(CHROME_CSS, '.chord-sheet .tab-block').join('\n');
  assert.match(tabCss, /overflow-x:\s*auto/);
  assert.match(tabCss, /-webkit-overflow-scrolling:\s*touch/);
  assert.match(tabCss, /max-width:\s*100%/);
  assert.match(tabCss, /box-sizing:\s*border-box/);
  assert.match(tabCss, /white-space:\s*pre/);
  assert.match(ruleBlocks(CHROME_CSS, '.chord-sheet .lyrics').join('\n'), /white-space:\s*pre/);
  assert.match(ruleBlocks(CHROME_CSS, '.chord-sheet .comment').join('\n'), /white-space:\s*normal/);

  const build = spawnSync(process.execPath, [path.join(__dirname, 'build-site.js')], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  assert.strictEqual(build.status, 0, build.stderr || build.stdout || 'build-site failed');

  const pages = [
    { slug: 'blackbird-beatles', tabs: true, comments: true },
    { slug: 'wonderwall-oasis', tabs: true, comments: true },
    { slug: 'its_good_to_be_king-tom_petty', tabs: true, comments: false },
    { slug: 'desperado-eagles', tabs: false, comments: true },
  ];
  pages.forEach((page) => {
    page.file = path.join(ROOT, '_site', 'songs', `${page.slug}.html`);
    assert.ok(fs.existsSync(page.file), `${page.slug} page missing`);
  });

  await withChrome(async (cdp) => {
    const viewports = [
      { name: 'mobile', width: 375, height: 812 },
      { name: 'tablet', width: 768, height: 1024 },
      { name: 'desktop', width: 1280, height: 900 },
      { name: 'wide', width: 1440, height: 900 },
    ];
    const songWidths = {};
    for (const page of pages) {
      const fileUrl = `file://${page.file}`;
      for (const viewport of viewports) {
        const { sessionId, targetId } = await openSongPage(cdp, fileUrl, viewport, 'screen');
        const layout = await evaluate(cdp, sessionId, RESPONSIVE_LAYOUT_JS);
        const label = `${page.slug} ${viewport.name} ${viewport.width}px`;
        assert.ok(
          layout.pageScrollWidth <= layout.pageClientWidth,
          `${label} page overflow: scrollWidth ${layout.pageScrollWidth} > clientWidth ${layout.pageClientWidth}`,
        );
        assert.ok(layout.mainWidth <= viewport.width + 1, `${label} main wider than viewport`);
        songWidths[`${page.slug}:${viewport.name}`] = layout.mainWidth;
        if (viewport.width >= 1280) {
          assert.ok(
            layout.mainWidth > 800,
            `${label} song page should use the wide viewport, main width ${layout.mainWidth}`,
          );
        }
        if (layout.lyricsWhiteSpace) {
          assert.strictEqual(layout.lyricsWhiteSpace, 'pre', `${label} lyrics must keep white-space:pre`);
        }
        if (layout.lyricRowFlexWrap) {
          assert.strictEqual(layout.lyricRowFlexWrap, 'nowrap', `${label} lyric rows must stay nowrap`);
        }
        if (page.comments) {
          assert.ok(layout.comments.length > 0, `${label} should render comments`);
          layout.comments.forEach((comment) => {
            assert.strictEqual(comment.whiteSpace, 'normal', `${label} comment white-space`);
            assert.ok(
              comment.scrollWidth <= comment.clientWidth + 1,
              `${label} comment overflowed (${comment.text.slice(0, 48)})`,
            );
            assert.ok(comment.right <= layout.sheetRight + 1, `${label} comment clipped past the sheet`);
          });
        }
        if (page.tabs) {
          assert.ok(layout.tabs.length > 0, `${label} should render tab blocks`);
          layout.tabs.forEach((tab, tabIndex) => {
            assert.strictEqual(tab.whiteSpace, 'pre', `${label} tab ${tabIndex} white-space`);
            assert.ok(
              tab.overflowX === 'auto' || tab.overflowX === 'scroll',
              `${label} tab ${tabIndex} must scroll horizontally, got ${tab.overflowX}`,
            );
            assert.strictEqual(tab.boxSizing, 'border-box', `${label} tab ${tabIndex} box-sizing`);
            assert.ok(tab.left >= -1, `${label} tab ${tabIndex} clipped on the left`);
            assert.ok(
              tab.right <= layout.pageClientWidth + 1,
              `${label} tab ${tabIndex} clipped on the right: ${tab.right} > ${layout.pageClientWidth}`,
            );
            if (tab.scrollWidth > tab.clientWidth + 1) {
              assert.ok(
                tab.overflowX === 'auto' || tab.overflowX === 'scroll',
                `${label} tab ${tabIndex} content is wider than the box and must scroll inside it`,
              );
            }
          });
        }
        if (page.slug === 'blackbird-beatles') {
          layout.tabs.forEach((tab, tabIndex) => {
            ['e|', 'B|', 'G|', 'D|', 'A|', 'E|'].forEach((token) => {
              assert.ok(tab.text.includes(token), `${label} tab ${tabIndex} missing ${token}`);
            });
          });
          if (viewport.width >= 1280) {
            layout.tabs.forEach((tab, tabIndex) => {
              assert.ok(
                tab.scrollWidth <= tab.clientWidth + 1,
                `${label} Blackbird tab ${tabIndex} should fit without scrolling on a wide screen`,
              );
            });
          }
        }
        if (page.slug === 'wonderwall-oasis' && viewport.width >= 1280) {
          layout.tabs.forEach((tab, tabIndex) => {
            assert.ok(
              tab.scrollWidth <= tab.clientWidth + 1,
              `${label} Wonderwall tab ${tabIndex} should fit without scrolling on a wide screen`,
            );
          });
        }
        await cdp.send('Target.closeTarget', { targetId });
      }
    }
    pages.forEach((page) => {
      assert.ok(
        songWidths[`${page.slug}:desktop`] > songWidths[`${page.slug}:mobile`] + 200,
        `${page.slug} song page should grow from mobile to desktop`,
      );
    });
  });
}

function testPracticeMarkup() {
  assert.ok(PRACTICE_PANEL_HTML.includes('id="practice-notes"'));
  assert.ok(PRACTICE_PANEL_HTML.includes('id="practice-notes-input"'));
  assert.ok(PRACTICE_PANEL_HTML.includes('data-status="needs-work"'));
  assert.ok(PRACTICE_PANEL_HTML.includes('data-status="stage-ready"'));
  assert.ok(PRACTICE_SCRIPT.includes(PRACTICE_KEY));
  assert.ok(PRACTICE_SCRIPT.includes('leadSheetsApplySongFilter'));
  assert.match(CHROME_CSS, /\.practice-panel/);
  assert.match(CHROME_CSS, /\.practice-filter/);
  const printCss = CHROME_CSS.slice(CHROME_CSS.indexOf('@media print'));
  assert.match(printCss, /\.practice-panel/);
  assert.match(printCss, /\.practice-filter/);
  assert.match(printCss, /\.practice-io/);

  const html = buildIndexPage([
    { title: 'Behold Him', artist: 'Paul Baloche', genre: 'Worship/CCM', key: 'A', slug: 'behold_him', tags: ['LBC'], played: ['2026-12-20'] },
    { title: 'Amazing Grace', artist: 'Traditional', genre: 'Hymn', key: 'G', slug: 'amazing_grace', tags: [], played: [] },
  ]);
  assert.ok(html.includes('aria-label="Filter by practice status"'));
  assert.ok(html.includes('data-practice="needs-work"'));
  assert.ok(html.includes('data-practice="stage-ready"'));
  assert.ok(html.includes('data-practice="has-notes"'));
  assert.ok(html.includes('id="practice-export"'));
  assert.ok(html.includes('id="practice-import"'));
  assert.ok(html.includes('id="practice-import-replace"'));
  assert.ok(html.includes('data-practice=""'));
  assert.ok(html.includes('practice-status-badge'));
  assert.ok(html.includes('practice-notes-badge'));
  assert.ok(html.includes('leadSheetsApplySongFilter'));
  assert.ok(html.includes('data-practice-filter'));
}

function startSiteServer(rootDir) {
  const mime = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.webmanifest': 'application/manifest+json; charset=utf-8',
  };
  const server = http.createServer((req, res) => {
    const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
    const relative = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
    const filePath = path.normalize(path.join(rootDir, relative));
    if (!filePath.startsWith(rootDir)) {
      res.writeHead(403);
      res.end('forbidden');
      return;
    }
    fs.readFile(filePath, (err, data) => {
      if (err) {
        res.writeHead(404);
        res.end('not found');
        return;
      }
      res.writeHead(200, { 'Content-Type': mime[path.extname(filePath)] || 'application/octet-stream' });
      res.end(data);
    });
  });
  return new Promise((resolve, reject) => {
    server.listen(0, '127.0.0.1', () => resolve(server));
    server.on('error', reject);
  });
}

async function waitFor(cdp, sessionId, expression, label) {
  let lastError = null;
  for (let i = 0; i < 50; i += 1) {
    try {
      const value = await evaluate(cdp, sessionId, expression);
      if (value) return value;
    } catch (err) {
      lastError = err;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`timed out waiting for ${label}${lastError ? `: ${lastError.message}` : ''}`);
}

async function setFileInput(cdp, sessionId, selector, filePath) {
  await cdp.send('DOM.enable', {}, sessionId);
  const doc = await cdp.send('DOM.getDocument', { depth: 1 }, sessionId);
  const found = await cdp.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector }, sessionId);
  assert.ok(found.nodeId, `missing file input ${selector}`);
  await cdp.send('DOM.setFileInputFiles', { nodeId: found.nodeId, files: [filePath] }, sessionId);
}

async function testPracticeNotesAndFilters() {
  const build = spawnSync(process.execPath, [path.join(__dirname, 'build-site.js')], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  assert.strictEqual(build.status, 0, build.stderr || build.stdout || 'build-site failed');

  const siteDir = path.join(ROOT, '_site');
  const songFile = path.join(siteDir, 'songs', 'amazing_grace.html');
  const beholdFile = path.join(siteDir, 'songs', 'behold_him.html');
  assert.ok(fs.existsSync(songFile), 'amazing_grace page missing');
  assert.ok(fs.existsSync(path.join(siteDir, 'index.html')), 'index page missing');
  const songHtml = fs.readFileSync(songFile, 'utf8');
  assert.ok(songHtml.includes('class="practice-panel"'));
  assert.ok(songHtml.includes('id="practice-notes-input"'));

  const server = await startSiteServer(siteDir);
  const { port } = server.address();
  const origin = `http://127.0.0.1:${port}`;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'practice-ux-'));

  try {
    await withChrome(async (cdp) => {
      const viewport = { width: 1100, height: 900 };
      const song = await openSongPage(cdp, `${origin}/songs/amazing_grace.html`, viewport, 'screen');
      await waitFor(cdp, song.sessionId, '!!document.getElementById("practice-notes-input")', 'practice notes box');

      const initial = await evaluate(cdp, song.sessionId, `(() => {
        const details = document.getElementById('practice-notes');
        const unmarked = document.querySelector('.practice-status button[data-status=""]');
        return {
          open: details.open,
          cueHidden: document.getElementById('practice-notes-cue').hidden,
          unmarked: unmarked.getAttribute('aria-pressed'),
        };
      })()`);
      assert.strictEqual(initial.open, false, 'practice notes should start collapsed');
      assert.strictEqual(initial.cueHidden, true, 'empty notes should not show the saved cue');
      assert.strictEqual(initial.unmarked, 'true');

      await evaluate(cdp, song.sessionId, `(() => {
        const details = document.getElementById('practice-notes');
        details.open = true;
        const input = document.getElementById('practice-notes-input');
        input.value = 'POD Go: Acoustic 1. Capo 2. Watch the last chorus.';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        document.querySelector('.practice-status button[data-status="needs-work"]').click();
        return true;
      })()`);

      const saved = await evaluate(cdp, song.sessionId, `(() => {
        const store = JSON.parse(localStorage.getItem(${JSON.stringify(PRACTICE_KEY)}));
        return {
          notes: store.songs.amazing_grace.notes,
          status: store.songs.amazing_grace.status,
          cueHidden: document.getElementById('practice-notes-cue').hidden,
          needsWork: document.querySelector('.practice-status button[data-status="needs-work"]').getAttribute('aria-pressed'),
        };
      })()`);
      assert.strictEqual(saved.notes, 'POD Go: Acoustic 1. Capo 2. Watch the last chorus.');
      assert.strictEqual(saved.status, 'needs-work');
      assert.strictEqual(saved.cueHidden, false, 'saved notes should show a visual cue');
      assert.strictEqual(saved.needsWork, 'true');

      await cdp.send('Page.reload', { ignoreCache: true }, song.sessionId);
      await waitFor(cdp, song.sessionId, 'document.getElementById("practice-notes-input") && document.getElementById("practice-notes-input").value.indexOf("POD Go") !== -1', 'notes persisted after reload');
      const reloaded = await evaluate(cdp, song.sessionId, `(() => ({
        notes: document.getElementById('practice-notes-input').value,
        cueHidden: document.getElementById('practice-notes-cue').hidden,
        needsWork: document.querySelector('.practice-status button[data-status="needs-work"]').getAttribute('aria-pressed'),
        open: document.getElementById('practice-notes').open,
      }))()`);
      assert.strictEqual(reloaded.notes, 'POD Go: Acoustic 1. Capo 2. Watch the last chorus.');
      assert.strictEqual(reloaded.cueHidden, false);
      assert.strictEqual(reloaded.needsWork, 'true');
      assert.strictEqual(reloaded.open, false, 'notes stay collapsed after reload so the sheet stays clear');

      await cdp.send('Emulation.setEmulatedMedia', { media: 'print' }, song.sessionId);
      const printHidden = await evaluate(cdp, song.sessionId, `getComputedStyle(document.querySelector('.practice-panel')).display`);
      assert.strictEqual(printHidden, 'none', 'practice notes should stay out of print view');
      await cdp.send('Target.closeTarget', { targetId: song.targetId });

      const behold = await openSongPage(cdp, `${origin}/songs/behold_him.html`, viewport, 'screen');
      await waitFor(cdp, behold.sessionId, '!!document.querySelector(".practice-status")', 'behold practice status');
      await evaluate(cdp, behold.sessionId, `document.querySelector('.practice-status button[data-status="stage-ready"]').click()`);
      const beholdStatus = await evaluate(cdp, behold.sessionId, `JSON.parse(localStorage.getItem(${JSON.stringify(PRACTICE_KEY)})).songs.behold_him.status`);
      assert.strictEqual(beholdStatus, 'stage-ready');
      await cdp.send('Target.closeTarget', { targetId: behold.targetId });

      const index = await openSongPage(cdp, `${origin}/index.html`, viewport, 'screen');
      await waitFor(cdp, index.sessionId, `(() => { const badge = document.querySelector('li[data-slug="amazing_grace"] .practice-status-badge'); return badge && !badge.hidden; })()`, 'needs-work badge');

      const badges = await evaluate(cdp, index.sessionId, `(() => {
        const grace = document.querySelector('li[data-slug="amazing_grace"]');
        const behold = document.querySelector('li[data-slug="behold_him"]');
        return {
          graceStatus: grace.querySelector('.practice-status-badge').textContent,
          graceNotesHidden: grace.querySelector('.practice-notes-badge').hidden,
          beholdStatus: behold.querySelector('.practice-status-badge').textContent,
          beholdNotesHidden: behold.querySelector('.practice-notes-badge').hidden,
          needsCount: document.querySelector('.practice-filter button[data-practice="needs-work"] .n').textContent,
          readyCount: document.querySelector('.practice-filter button[data-practice="stage-ready"] .n').textContent,
          notesCount: document.querySelector('.practice-filter button[data-practice="has-notes"] .n').textContent,
        };
      })()`);
      assert.strictEqual(badges.graceStatus, 'Needs work');
      assert.strictEqual(badges.graceNotesHidden, false);
      assert.strictEqual(badges.beholdStatus, 'Stage-ready');
      assert.strictEqual(badges.beholdNotesHidden, true);
      assert.strictEqual(badges.needsCount, '1');
      assert.strictEqual(badges.readyCount, '1');
      assert.strictEqual(badges.notesCount, '1');

      await evaluate(cdp, index.sessionId, `document.querySelector('.practice-filter button[data-practice="needs-work"]').click()`);
      const needsFilter = await evaluate(cdp, index.sessionId, `(() => {
        const visible = [...document.querySelectorAll('#song-list li:not(.hidden)')].map((li) => li.dataset.slug);
        return { visible, count: document.getElementById('song-count').textContent };
      })()`);
      assert.deepStrictEqual(needsFilter.visible, ['amazing_grace']);
      assert.match(needsFilter.count, /^1 of \d+ songs\.$/);

      await evaluate(cdp, index.sessionId, `(() => {
        document.querySelector('.genre-filter button[data-genre="Hymn"]').click();
        const search = document.getElementById('song-search');
        search.value = 'amazing';
        search.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      })()`);
      const combined = await evaluate(cdp, index.sessionId, `(() => {
        const visible = [...document.querySelectorAll('#song-list li:not(.hidden)')].map((li) => li.dataset.slug);
        return { visible, count: document.getElementById('song-count').textContent };
      })()`);
      assert.deepStrictEqual(combined.visible, ['amazing_grace']);
      assert.match(combined.count, /^1 of \d+ songs\.$/);

      await evaluate(cdp, index.sessionId, `(() => {
        document.querySelector('.genre-filter button[data-genre="Hymn"]').click();
        const search = document.getElementById('song-search');
        search.value = '';
        search.dispatchEvent(new Event('input', { bubbles: true }));
        document.querySelector('.practice-filter button[data-practice="stage-ready"]').click();
        return true;
      })()`);
      const readyFilter = await evaluate(cdp, index.sessionId, `[...document.querySelectorAll('#song-list li:not(.hidden)')].map((li) => li.dataset.slug)`);
      assert.deepStrictEqual(readyFilter, ['behold_him']);

      await evaluate(cdp, index.sessionId, `document.querySelector('.practice-filter button[data-practice="all"]').click()`);
      const allCount = await evaluate(cdp, index.sessionId, `document.getElementById('song-count').textContent`);
      assert.match(allCount, /^\d+ songs\.$/);

      const exported = await evaluate(cdp, index.sessionId, `(() => {
        const store = JSON.parse(localStorage.getItem(${JSON.stringify(PRACTICE_KEY)}));
        return {
          kind: 'practice',
          version: 1,
          songs: store.songs,
        };
      })()`);
      assert.strictEqual(exported.songs.amazing_grace.status, 'needs-work');
      assert.strictEqual(exported.songs.behold_him.status, 'stage-ready');

      await evaluate(cdp, index.sessionId, `(() => {
        window.__practiceExport = null;
        const original = URL.createObjectURL.bind(URL);
        URL.createObjectURL = function (blob) {
          blob.text().then(function (text) { window.__practiceExport = text; });
          return original(blob);
        };
        document.getElementById('practice-export').click();
        return true;
      })()`);
      const exportText = await waitFor(cdp, index.sessionId, 'window.__practiceExport', 'practice export payload');
      const exportJson = JSON.parse(exportText);
      assert.strictEqual(exportJson.kind, 'practice');
      assert.strictEqual(exportJson.songs.amazing_grace.notes.includes('POD Go'), true);
      assert.strictEqual(exportJson.songs.behold_him.status, 'stage-ready');
      const exportStatus = await evaluate(cdp, index.sessionId, `document.getElementById('practice-io-status').textContent`);
      assert.match(exportStatus, /Exported practice notes/);

      const invalidPath = path.join(tmpDir, 'invalid.json');
      fs.writeFileSync(invalidPath, '{not json');
      await setFileInput(cdp, index.sessionId, '#practice-import', invalidPath);
      const invalidMessage = await waitFor(
        cdp,
        index.sessionId,
        `(() => { const el = document.getElementById('practice-io-status'); return el.classList.contains('is-error') ? el.textContent : ''; })()`,
        'invalid JSON message',
      );
      assert.match(invalidMessage, /not valid JSON/);
      const stillThere = await evaluate(cdp, index.sessionId, `JSON.parse(localStorage.getItem(${JSON.stringify(PRACTICE_KEY)})).songs.amazing_grace.status`);
      assert.strictEqual(stillThere, 'needs-work', 'invalid import must leave existing practice data alone');

      const badShapePath = path.join(tmpDir, 'bad-shape.json');
      fs.writeFileSync(badShapePath, JSON.stringify({ songs: { amazing_grace: { notes: 12, status: 'needs-work' } } }));
      await setFileInput(cdp, index.sessionId, '#practice-import', badShapePath);
      const badShapeMessage = await waitFor(
        cdp,
        index.sessionId,
        `(() => { const el = document.getElementById('practice-io-status'); return /expected a JSON object/.test(el.textContent) ? el.textContent : ''; })()`,
        'invalid shape message',
      );
      assert.match(badShapeMessage, /expected a JSON object/);

      await evaluate(cdp, index.sessionId, `localStorage.removeItem(${JSON.stringify(PRACTICE_KEY)})`);
      await cdp.send('Page.reload', { ignoreCache: true }, index.sessionId);
      await waitFor(cdp, index.sessionId, `(() => { const badge = document.querySelector('li[data-slug="amazing_grace"] .practice-status-badge'); return !!(document.querySelector('.practice-filter') && badge && badge.hidden); })()`, 'cleared badges after reload');

      const importPath = path.join(tmpDir, 'practice.json');
      fs.writeFileSync(importPath, exportText);
      await setFileInput(cdp, index.sessionId, '#practice-import', importPath);
      await waitFor(
        cdp,
        index.sessionId,
        `document.querySelector('li[data-slug="amazing_grace"] .practice-status-badge') && !document.querySelector('li[data-slug="amazing_grace"] .practice-status-badge').hidden`,
        'imported needs-work badge',
      );
      const imported = await evaluate(cdp, index.sessionId, `(() => {
        const store = JSON.parse(localStorage.getItem(${JSON.stringify(PRACTICE_KEY)}));
        return {
          grace: store.songs.amazing_grace,
          behold: store.songs.behold_him.status,
          status: document.getElementById('practice-io-status').textContent,
          notesBadgeHidden: document.querySelector('li[data-slug="amazing_grace"] .practice-notes-badge').hidden,
        };
      })()`);
      assert.strictEqual(imported.grace.status, 'needs-work');
      assert.ok(imported.grace.notes.includes('POD Go'));
      assert.strictEqual(imported.behold, 'stage-ready');
      assert.strictEqual(imported.notesBadgeHidden, false);
      assert.match(imported.status, /Imported practice data/);

      await evaluate(cdp, index.sessionId, `document.querySelector('.practice-filter button[data-practice="has-notes"]').click()`);
      const notesFilter = await evaluate(cdp, index.sessionId, `[...document.querySelectorAll('#song-list li:not(.hidden)')].map((li) => li.dataset.slug)`);
      assert.deepStrictEqual(notesFilter, ['amazing_grace']);

      await cdp.send('Page.reload', { ignoreCache: true }, index.sessionId);
      await waitFor(cdp, index.sessionId, `(() => { const badge = document.querySelector('li[data-slug="behold_him"] .practice-status-badge'); return badge && !badge.hidden; })()`, 'status persisted on index reload');
      await cdp.send('Target.closeTarget', { targetId: index.targetId });

      const songAgain = await openSongPage(cdp, `${origin}/songs/amazing_grace.html`, viewport, 'screen');
      await waitFor(cdp, songAgain.sessionId, 'document.getElementById("practice-notes-input") && document.getElementById("practice-notes-input").value.indexOf("POD Go") !== -1', 'imported notes on song page');
      await cdp.send('Target.closeTarget', { targetId: songAgain.targetId });
      assert.ok(fs.existsSync(beholdFile));
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function testTempoAndMetronomeHelpers() {
  assert.strictEqual(parseTempoValue('114'), 114);
  assert.strictEqual(parseTempoValue(' 72 bpm '), 72);
  assert.strictEqual(parseTempoValue('29'), null);
  assert.strictEqual(parseTempoValue('241'), null);
  assert.strictEqual(parseTempoValue('fast'), null);
  assert.strictEqual(readSongTempo('{t:X}\n{tempo: 114}\n'), 114);
  assert.strictEqual(readSongTempo('{t:X}\n{meta: tempo 96}\n'), 96);
  assert.strictEqual(readSongTempo('{t:X}\n{meta: genre Hymn}\n'), null);
  assert.strictEqual(clampBpm(100), 100);
  assert.strictEqual(clampBpm(12), 30);
  assert.strictEqual(clampBpm(300), 240);
  assert.strictEqual(clampBpm('nope'), BPM_DEFAULT);
  assert.strictEqual(bpmFromTapTimes([0, 500, 1000, 1500]), 120);
  assert.strictEqual(bpmFromTapTimes([0]), null);

  const tempoErrors = [];
  checkOptionalTempo('x.chordpro', '{t:Plain}\n', tempoErrors);
  assert.deepStrictEqual(tempoErrors, []);
  checkOptionalTempo('x.chordpro', '{tempo:}\n{tempo: fast}\n{meta: tempo 12}\n', tempoErrors);
  assert.ok(tempoErrors.some((message) => message.includes('must be an integer BPM')));
  assert.ok(tempoErrors.some((message) => message.includes('invalid tempo "fast"')));
  assert.ok(tempoErrors.some((message) => message.includes('invalid tempo "12"')));

  const badge = songBadgeHtml('Rock', 'D', [], [], 114);
  assert.ok(badge.includes('tempo-badge'));
  assert.ok(badge.includes('114 BPM'));
  assert.ok(!songBadgeHtml('Hymn', 'G', [], []).includes('tempo-badge'));

  assert.ok(WAKE_SCRIPT.includes('visibilitychange'));
  assert.ok(WAKE_SCRIPT.includes('pagehide'));
  assert.ok(WAKE_SCRIPT.includes('wakeLock'));
  assert.ok(METRONOME_SCRIPT.includes('AudioContext'));
  assert.ok(METRONOME_SCRIPT.includes('SCHEDULE_AHEAD'));
  assert.match(CHROME_CSS, /\.metronome-bar/);
  assert.match(CHROME_CSS, /#wake-lock-toggle/);
  const printCss = CHROME_CSS.slice(CHROME_CSS.indexOf('@media print'));
  assert.match(printCss, /\.song-control-bars/);
  assert.match(printCss, /\.metronome-bar/);
  assert.match(printCss, /#wake-lock-toggle/);
}

const WAKE_LOCK_MOCK = `(() => {
  window.__wake = { requests: 0, releases: 0, lastType: null };
  const locks = [];
  Object.defineProperty(navigator, 'wakeLock', {
    configurable: true,
    value: {
      request(type) {
        window.__wake.requests += 1;
        window.__wake.lastType = type;
        const listeners = [];
        const lock = {
          released: false,
          type,
          release() {
            if (!this.released) {
              this.released = true;
              window.__wake.releases += 1;
              listeners.forEach((fn) => fn());
            }
            return Promise.resolve();
          },
          addEventListener(name, fn) {
            if (name === 'release') listeners.push(fn);
          },
        };
        locks.push(lock);
        window.__wake.releaseCurrent = () => lock.release();
        return Promise.resolve(lock);
      },
    },
  });
})();`;

const WAKE_LOCK_UNSUPPORTED = `(() => {
  try { delete navigator.wakeLock; } catch (e) {}
  Object.defineProperty(navigator, 'wakeLock', {
    configurable: true,
    get() { return undefined; },
  });
})();`;

const WAKE_LOCK_REJECT = `(() => {
  window.__wake = { requests: 0, releases: 0 };
  Object.defineProperty(navigator, 'wakeLock', {
    configurable: true,
    value: {
      request() {
        window.__wake.requests += 1;
        return Promise.reject(new DOMException('Wake lock was declined', 'NotAllowedError'));
      },
    },
  });
})();`;

async function testWakeLockAndMetronome() {
  const build = spawnSync(process.execPath, [path.join(__dirname, 'build-site.js')], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  assert.strictEqual(build.status, 0, build.stderr || build.stdout || 'build-site failed');

  const siteDir = path.join(ROOT, '_site');
  const graceFile = path.join(siteDir, 'songs', 'amazing_grace.html');
  const cigarettesFile = path.join(siteDir, 'songs', 'cigarette_daydreams-cage_the_elephant.html');
  assert.ok(fs.existsSync(graceFile), 'amazing_grace page missing');
  assert.ok(fs.existsSync(cigarettesFile), 'cigarette daydreams page missing');
  const graceHtml = fs.readFileSync(graceFile, 'utf8');
  const cigarettesHtml = fs.readFileSync(cigarettesFile, 'utf8');
  assert.ok(graceHtml.includes('id="wake-lock-toggle"'));
  assert.ok(graceHtml.includes('class="metronome-bar"'));
  assert.ok(graceHtml.includes('data-default-bpm="100"'));
  assert.ok(cigarettesHtml.includes('data-default-bpm="114"'));
  assert.ok(cigarettesHtml.includes('tempo-badge'));
  assert.ok(cigarettesHtml.includes('114 BPM'));

  const server = await startSiteServer(siteDir);
  const { port } = server.address();
  const origin = `http://127.0.0.1:${port}`;

  try {
    await withChrome(async (cdp) => {
      const desktop = { width: 1280, height: 900 };
      const song = await openSongPage(
        cdp,
        `${origin}/songs/amazing_grace.html`,
        desktop,
        'screen',
        `${WAKE_LOCK_MOCK}\nlocalStorage.removeItem('lead-sheets-wake-lock');`,
      );
      await waitFor(cdp, song.sessionId, '!!document.getElementById("wake-lock-toggle") && !document.getElementById("wake-lock-toggle").hidden', 'wake lock button');

      const initial = await evaluate(cdp, song.sessionId, `(() => {
        const wake = document.getElementById('wake-lock-toggle');
        const metro = document.getElementById('metronome-toggle');
        const bpm = document.getElementById('metronome-bpm');
        const accent = document.getElementById('metronome-accent');
        return {
          wakeHidden: wake.hidden,
          wakeDisabled: wake.disabled,
          wakePressed: wake.getAttribute('aria-pressed'),
          wakeLabel: wake.getAttribute('aria-label'),
          metroPressed: metro.getAttribute('aria-pressed'),
          metroLabel: metro.getAttribute('aria-label'),
          bpm: bpm.value,
          accentPressed: accent.getAttribute('aria-pressed'),
          requests: window.__wake.requests,
        };
      })()`);
      assert.strictEqual(initial.wakeHidden, false);
      assert.strictEqual(initial.wakeDisabled, false);
      assert.strictEqual(initial.wakePressed, 'false');
      assert.strictEqual(initial.metroPressed, 'false');
      assert.strictEqual(initial.bpm, '100');
      assert.strictEqual(initial.accentPressed, 'true');
      assert.strictEqual(initial.requests, 0);

      await evaluate(cdp, song.sessionId, `document.getElementById('wake-lock-toggle').click()`);
      await waitFor(cdp, song.sessionId, 'document.getElementById("wake-lock-toggle").getAttribute("aria-pressed") === "true"', 'wake lock acquired');
      const acquired = await evaluate(cdp, song.sessionId, `({
        pressed: document.getElementById('wake-lock-toggle').getAttribute('aria-pressed'),
        text: document.getElementById('wake-lock-toggle').textContent,
        stored: localStorage.getItem('lead-sheets-wake-lock'),
        requests: window.__wake.requests,
        type: window.__wake.lastType,
      })`);
      assert.strictEqual(acquired.pressed, 'true');
      assert.strictEqual(acquired.text, 'Screen awake');
      assert.strictEqual(acquired.stored, '1');
      assert.strictEqual(acquired.requests, 1);
      assert.strictEqual(acquired.type, 'screen');

      await evaluate(cdp, song.sessionId, `window.__wake.releaseCurrent()`);
      await waitFor(cdp, song.sessionId, 'document.getElementById("wake-lock-toggle").getAttribute("aria-pressed") === "false"', 'wake lock released by browser');
      await evaluate(cdp, song.sessionId, `(() => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get() { return window.__vis || 'visible'; } });
        window.__vis = 'hidden';
        document.dispatchEvent(new Event('visibilitychange'));
        window.__vis = 'visible';
        document.dispatchEvent(new Event('visibilitychange'));
      })()`);
      await waitFor(cdp, song.sessionId, 'window.__wake.requests >= 2 && document.getElementById("wake-lock-toggle").getAttribute("aria-pressed") === "true"', 'wake lock re-acquired after visibilitychange');

      await evaluate(cdp, song.sessionId, `document.getElementById('wake-lock-toggle').click()`);
      await waitFor(cdp, song.sessionId, 'document.getElementById("wake-lock-toggle").getAttribute("aria-pressed") === "false" && window.__wake.releases >= 1', 'wake lock toggled off');
      const released = await evaluate(cdp, song.sessionId, `localStorage.getItem('lead-sheets-wake-lock')`);
      assert.strictEqual(released, '0');

      await evaluate(cdp, song.sessionId, `document.getElementById('metronome-toggle').click()`);
      await waitFor(cdp, song.sessionId, 'document.getElementById("metronome-toggle").getAttribute("aria-pressed") === "true"', 'metronome started');
      const started = await evaluate(cdp, song.sessionId, `({
        label: document.getElementById('metronome-toggle').getAttribute('aria-label'),
        text: document.getElementById('metronome-toggle').textContent,
      })`);
      assert.strictEqual(started.label, 'Stop metronome');
      assert.strictEqual(started.text, 'Stop');

      await evaluate(cdp, song.sessionId, `document.getElementById('metronome-faster').click()`);
      await evaluate(cdp, song.sessionId, `document.getElementById('metronome-faster').click()`);
      const faster = await evaluate(cdp, song.sessionId, `document.getElementById('metronome-bpm').value`);
      assert.strictEqual(faster, '102');
      await evaluate(cdp, song.sessionId, `document.getElementById('metronome-slower').click()`);
      const slower = await evaluate(cdp, song.sessionId, `document.getElementById('metronome-bpm').value`);
      assert.strictEqual(slower, '101');

      await evaluate(cdp, song.sessionId, `(() => {
        const input = document.getElementById('metronome-bpm');
        input.value = '12';
        input.dispatchEvent(new Event('change'));
      })()`);
      assert.strictEqual(await evaluate(cdp, song.sessionId, `document.getElementById('metronome-bpm').value`), '30');
      await evaluate(cdp, song.sessionId, `(() => {
        const input = document.getElementById('metronome-bpm');
        input.value = '300';
        input.dispatchEvent(new Event('change'));
      })()`);
      assert.strictEqual(await evaluate(cdp, song.sessionId, `document.getElementById('metronome-bpm').value`), '240');
      assert.strictEqual(await evaluate(cdp, song.sessionId, `document.getElementById('metronome-faster').disabled`), true);

      await evaluate(cdp, song.sessionId, `document.getElementById('metronome-accent').click()`);
      assert.strictEqual(await evaluate(cdp, song.sessionId, `document.getElementById('metronome-accent').getAttribute('aria-pressed')`), 'false');
      await evaluate(cdp, song.sessionId, `document.getElementById('metronome-accent').click()`);
      assert.strictEqual(await evaluate(cdp, song.sessionId, `document.getElementById('metronome-accent').getAttribute('aria-pressed')`), 'true');

      await evaluate(cdp, song.sessionId, `(() => {
        const input = document.getElementById('metronome-bpm');
        input.value = '100';
        input.dispatchEvent(new Event('change'));
      })()`);
      for (let i = 0; i < 4; i += 1) {
        await evaluate(cdp, song.sessionId, `document.getElementById('metronome-tap').click()`);
        if (i < 3) await new Promise((resolve) => setTimeout(resolve, 500));
      }
      const tapped = Number(await evaluate(cdp, song.sessionId, `document.getElementById('metronome-bpm').value`));
      assert.ok(tapped >= 110 && tapped <= 130, `tap tempo should land near 120 BPM, got ${tapped}`);

      await evaluate(cdp, song.sessionId, `document.getElementById('metronome-toggle').click()`);
      await waitFor(cdp, song.sessionId, 'document.getElementById("metronome-toggle").getAttribute("aria-pressed") === "false"', 'metronome stopped');

      await evaluate(cdp, song.sessionId, `(() => {
        const input = document.getElementById('metronome-bpm');
        input.value = '88';
        input.dispatchEvent(new Event('change'));
      })()`);
      const storedBpm = await evaluate(cdp, song.sessionId, `localStorage.getItem('lead-sheets-bpm:amazing_grace')`);
      assert.strictEqual(storedBpm, '88');

      await cdp.send('Emulation.setEmulatedMedia', { media: 'print' }, song.sessionId);
      const printHidden = await evaluate(cdp, song.sessionId, `({
        bars: getComputedStyle(document.querySelector('.song-control-bars')).display,
        metro: getComputedStyle(document.querySelector('.metronome-bar')).display,
        wake: getComputedStyle(document.getElementById('wake-lock-toggle')).display,
      })`);
      assert.strictEqual(printHidden.bars, 'none', 'song controls should hide in print');
      await cdp.send('Target.closeTarget', { targetId: song.targetId });

      const persist = await openSongPage(
        cdp,
        `${origin}/songs/amazing_grace.html`,
        desktop,
        'screen',
        WAKE_LOCK_MOCK,
      );
      await waitFor(cdp, persist.sessionId, 'document.getElementById("metronome-bpm") && document.getElementById("metronome-bpm").value === "88"', 'per-song BPM override');
      await cdp.send('Target.closeTarget', { targetId: persist.targetId });

      const tempoPage = await openSongPage(
        cdp,
        `${origin}/songs/cigarette_daydreams-cage_the_elephant.html`,
        desktop,
        'screen',
      );
      await waitFor(cdp, tempoPage.sessionId, 'document.getElementById("metronome-bpm") && document.getElementById("metronome-bpm").value === "114"', '{tempo:} pre-fill');
      const tempoBadge = await evaluate(cdp, tempoPage.sessionId, `document.querySelector('.tempo-badge') && document.querySelector('.tempo-badge').textContent`);
      assert.strictEqual(tempoBadge, '114 BPM');
      await cdp.send('Target.closeTarget', { targetId: tempoPage.targetId });

      const unsupported = await openSongPage(
        cdp,
        `${origin}/songs/amazing_grace.html`,
        desktop,
        'screen',
        WAKE_LOCK_UNSUPPORTED,
      );
      await waitFor(cdp, unsupported.sessionId, '!!document.getElementById("wake-lock-toggle")', 'unsupported wake lock button');
      const unsupportedState = await evaluate(cdp, unsupported.sessionId, `(() => {
        const btn = document.getElementById('wake-lock-toggle');
        return { hidden: btn.hidden, disabled: btn.disabled, title: btn.title };
      })()`);
      assert.strictEqual(unsupportedState.hidden, false);
      assert.strictEqual(unsupportedState.disabled, true);
      assert.match(unsupportedState.title, /not supported/i);
      await cdp.send('Target.closeTarget', { targetId: unsupported.targetId });

      const rejected = await openSongPage(
        cdp,
        `${origin}/songs/amazing_grace.html`,
        desktop,
        'screen',
        `${WAKE_LOCK_REJECT}\nlocalStorage.setItem('lead-sheets-wake-lock', '0');`,
      );
      await waitFor(cdp, rejected.sessionId, '!!document.getElementById("wake-lock-toggle") && !document.getElementById("wake-lock-toggle").disabled', 'rejectable wake lock button');
      await evaluate(cdp, rejected.sessionId, `document.getElementById('wake-lock-toggle').click()`);
      await waitFor(cdp, rejected.sessionId, 'window.__wake.requests >= 1', 'rejected wake lock request');
      const rejectedState = await evaluate(cdp, rejected.sessionId, `({
        pressed: document.getElementById('wake-lock-toggle').getAttribute('aria-pressed'),
        stored: localStorage.getItem('lead-sheets-wake-lock'),
        title: document.getElementById('wake-lock-toggle').title,
      })`);
      assert.strictEqual(rejectedState.pressed, 'false');
      assert.strictEqual(rejectedState.stored, '1');
      assert.match(rejectedState.title, /retry|declined/i);
      await cdp.send('Target.closeTarget', { targetId: rejected.targetId });

      const mobile = await openSongPage(
        cdp,
        `${origin}/songs/amazing_grace.html`,
        { width: 390, height: 844 },
        'screen',
      );
      await waitFor(cdp, mobile.sessionId, '!!document.querySelector(".metronome-bar")', 'mobile metronome');
      const mobileLayout = await evaluate(cdp, mobile.sessionId, `({
        bars: getComputedStyle(document.querySelector('.song-control-bars')).display,
        metro: getComputedStyle(document.querySelector('.metronome-bar')).display,
        overflow: document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      })`);
      assert.notStrictEqual(mobileLayout.bars, 'none');
      assert.notStrictEqual(mobileLayout.metro, 'none');
      assert.strictEqual(mobileLayout.overflow, true, 'mobile song page should not overflow horizontally');
      await cdp.send('Emulation.setEmulatedMedia', { media: 'screen' }, mobile.sessionId);
      await evaluate(cdp, mobile.sessionId, `document.documentElement.setAttribute('data-theme', 'dark')`);
      const dark = await evaluate(cdp, mobile.sessionId, `({
        theme: document.documentElement.getAttribute('data-theme'),
        metroColor: getComputedStyle(document.getElementById('metronome-toggle')).color,
        visible: getComputedStyle(document.querySelector('.metronome-bar')).display !== 'none',
      })`);
      assert.strictEqual(dark.theme, 'dark');
      assert.strictEqual(dark.visible, true);
      await cdp.send('Target.closeTarget', { targetId: mobile.targetId });
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function normalizeDiagramSvg(svg) {
  return String(svg || '')
    .replace(/\s*\/>/g, '>')
    .replace(/><\/(path|circle|line|rect|text)>/g, '>');
}

const DIAGRAM_STATE_JS = `(() => {
  const names = [...document.querySelectorAll('.chord-diagram-name')].map((el) => el.textContent);
  const cards = [...document.querySelectorAll('.chord-diagram-card')].map((card) => ({
    name: card.querySelector('.chord-diagram-name').textContent,
    missing: card.classList.contains('is-missing'),
    svg: card.querySelector('svg.chord-diagram') ? card.querySelector('svg.chord-diagram').outerHTML : '',
    placeholder: card.querySelector('.chord-diagram-missing') ? card.querySelector('.chord-diagram-missing').textContent : '',
  }));
  const strip = document.querySelector('.chord-diagrams');
  const note = document.querySelector('.chord-diagrams-note');
  const firstChord = document.querySelector('.chord[data-chord]');
  const tooltipChord = document.querySelector('.chord.has-diagram[data-chord]');
  return {
    names,
    cards,
    opacity: strip ? getComputedStyle(strip).opacity : null,
    noteVisible: !!(note && note.classList.contains('is-visible')),
    noteText: note ? note.textContent : '',
    capoHidden: document.getElementById('capo-fret-pill') ? document.getElementById('capo-fret-pill').hidden : true,
    capoFret: document.getElementById('capo-fret-value') ? document.getElementById('capo-fret-value').textContent : '',
    readout: document.getElementById('transpose-readout') ? document.getElementById('transpose-readout').textContent : '',
    firstChord: firstChord ? { original: firstChord.dataset.chord, shown: firstChord.firstChild && firstChord.firstChild.nodeValue } : null,
    tooltip: tooltipChord ? {
      original: tooltipChord.dataset.chord,
      shown: tooltipChord.firstChild && tooltipChord.firstChild.nodeValue,
      svg: tooltipChord.querySelector('.chord-tooltip') ? tooltipChord.querySelector('.chord-tooltip').innerHTML : '',
      hasDiagram: tooltipChord.classList.contains('has-diagram'),
    } : null,
  };
})()`;

async function testLiveTransposingDiagrams() {
  const build = spawnSync(process.execPath, [path.join(__dirname, 'build-site.js')], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  assert.strictEqual(build.status, 0, build.stderr || build.stdout || 'build-site failed');

  const siteDir = path.join(ROOT, '_site');
  const runtimeFile = path.join(siteDir, 'chord-diagram-runtime.js');
  assert.ok(fs.existsSync(runtimeFile), 'shared chord diagram runtime missing');
  const cigarettesFile = path.join(siteDir, 'songs', 'cigarette_daydreams-cage_the_elephant.html');
  const fallbackFile = path.join(siteDir, 'songs', 'i_would_do_anything.html');
  assert.ok(fs.existsSync(cigarettesFile), 'cigarette daydreams page missing');
  assert.ok(fs.existsSync(fallbackFile), 'i_would_do_anything page missing');
  const cigarettesHtml = fs.readFileSync(cigarettesFile, 'utf8');
  assert.ok(cigarettesHtml.includes('chord-diagram-runtime.js'));

  const customD = buildChordDiagrams(['D'], parseDefinesFromSheet(
    fs.readFileSync(path.join(SHEETS, 'cigarette_daydreams-cage_the_elephant.chordpro'), 'utf8'),
  )).D;
  const genericD = buildChordDiagrams(['D'], []).D;
  assert.notStrictEqual(customD, genericD, 'cigarette daydreams D should keep its custom {define:} voicing');

  const server = await startSiteServer(siteDir);
  const { port } = server.address();
  const origin = `http://127.0.0.1:${port}`;

  try {
    await withChrome(async (cdp) => {
      const viewport = { width: 1100, height: 900 };
      const song = await openSongPage(
        cdp,
        `${origin}/songs/cigarette_daydreams-cage_the_elephant.html`,
        viewport,
        'screen',
      );
      await waitFor(cdp, song.sessionId, '!!document.querySelector(".chord-diagrams") && !!window.LeadSheetDiagrams', 'original diagram strip');
      await evaluate(cdp, song.sessionId, `localStorage.removeItem('lead-sheets-transpose:cigarette_daydreams-cage_the_elephant')`);
      await cdp.send('Page.reload', { ignoreCache: true }, song.sessionId);
      await waitFor(cdp, song.sessionId, '!!document.querySelector(".chord-diagrams") && !!window.LeadSheetDiagrams', 'reloaded diagram strip');

      const original = await evaluate(cdp, song.sessionId, DIAGRAM_STATE_JS);
      assertAlphabetical(original.names, 'cigarette daydreams original');
      assert.strictEqual(original.opacity, '1');
      assert.strictEqual(original.noteVisible, false);
      const originalD = original.cards.find((card) => card.name === 'D');
      assert.ok(originalD && originalD.svg, 'original D diagram missing');
      assert.strictEqual(
        normalizeDiagramSvg(originalD.svg),
        normalizeDiagramSvg(customD),
        'original D card should use the sheet {define:} voicing',
      );
      assert.notStrictEqual(
        normalizeDiagramSvg(originalD.svg),
        normalizeDiagramSvg(genericD),
        'original D card should not fall back to the generic D voicing',
      );

      await evaluate(cdp, song.sessionId, `document.getElementById('transpose-up').click()`);
      await waitFor(cdp, song.sessionId, `document.getElementById('transpose-readout').textContent === '+1'`, 'transpose up');
      const up = await evaluate(cdp, song.sessionId, DIAGRAM_STATE_JS);
      assert.strictEqual(up.opacity, '1', 'transposed diagrams must stay fully opaque');
      assert.ok(!up.names.includes('D'), 'transpose up should replace original D');
      assert.ok(up.names.includes('Eb'), `expected transposed Eb in ${up.names.join(', ')}`);
      assertAlphabetical(up.names, 'cigarette daydreams +1');
      const upEb = up.cards.find((card) => card.name === 'Eb');
      assert.ok(upEb && upEb.svg, 'transposed Eb diagram missing');
      assert.notStrictEqual(
        normalizeDiagramSvg(upEb.svg),
        normalizeDiagramSvg(originalD.svg),
        'transposed diagram SVG should change with the chord name',
      );
      assert.strictEqual(up.capoHidden, true, 'upward transpose should not show a capo pill');

      const tooltipUp = await evaluate(cdp, song.sessionId, `(() => {
        const chord = [...document.querySelectorAll('.chord.has-diagram[data-chord]')].find((el) => el.dataset.chord === 'D');
        if (!chord) return null;
        chord.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse' }));
        chord.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        const tip = chord.querySelector('.chord-tooltip');
        const card = [...document.querySelectorAll('.chord-diagram-card')].find((el) => el.querySelector('.chord-diagram-name').textContent === chord.firstChild.nodeValue);
        return {
          shown: chord.firstChild.nodeValue,
          open: chord.classList.contains('tooltip-open'),
          tipSvg: tip ? tip.innerHTML : '',
          cardSvg: card && card.querySelector('svg.chord-diagram') ? card.querySelector('svg.chord-diagram').outerHTML : '',
        };
      })()`);
      assert.ok(tooltipUp, 'expected a D chord with a diagram');
      assert.strictEqual(tooltipUp.shown, 'Eb');
      assert.ok(tooltipUp.tipSvg.includes('chord-diagram'), 'transposed tooltip should include a diagram SVG');
      assert.strictEqual(
        normalizeDiagramSvg(tooltipUp.tipSvg),
        normalizeDiagramSvg(tooltipUp.cardSvg),
        'inline tooltip should match the transposed strip diagram',
      );

      await evaluate(cdp, song.sessionId, `document.getElementById('transpose-reset').click()`);
      await evaluate(cdp, song.sessionId, `document.getElementById('transpose-down').click()`);
      await waitFor(cdp, song.sessionId, `document.getElementById('transpose-readout').textContent === '-1'`, 'transpose down');
      const down = await evaluate(cdp, song.sessionId, DIAGRAM_STATE_JS);
      assert.strictEqual(down.opacity, '1');
      assert.ok(down.names.includes('C#'), `expected transposed C# in ${down.names.join(', ')}`);
      assertAlphabetical(down.names, 'cigarette daydreams -1');
      assert.strictEqual(down.capoHidden, false, 'downward transpose should show the capo pill');
      assert.strictEqual(down.capoFret, '1');
      const displayed = await evaluate(cdp, song.sessionId, `[...new Set([...document.querySelectorAll('.chord[data-chord]')].map((el) => (el.firstChild && el.firstChild.nodeType === 3) ? el.firstChild.nodeValue : '').filter(Boolean))]`);
      down.cards.filter((card) => !card.missing).forEach((card) => {
        assert.ok(displayed.includes(card.name), `diagram ${card.name} should match a displayed chord name`);
      });

      await evaluate(cdp, song.sessionId, `document.getElementById('transpose-reset').click()`);
      await waitFor(cdp, song.sessionId, `document.getElementById('transpose-readout').textContent === '0'`, 'transpose reset');
      const reset = await evaluate(cdp, song.sessionId, DIAGRAM_STATE_JS);
      assert.deepStrictEqual(reset.names, original.names);
      const resetD = reset.cards.find((card) => card.name === 'D');
      assert.strictEqual(
        normalizeDiagramSvg(resetD.svg),
        normalizeDiagramSvg(originalD.svg),
        'reset must restore the original custom D voicing',
      );
      assert.strictEqual(reset.opacity, '1');
      await cdp.send('Target.closeTarget', { targetId: song.targetId });

      const fallback = await openSongPage(
        cdp,
        `${origin}/songs/i_would_do_anything.html`,
        viewport,
        'screen',
      );
      await waitFor(cdp, fallback.sessionId, '!!document.querySelector(".chord-diagrams") && !!window.LeadSheetDiagrams', 'fallback song diagrams');
      await evaluate(cdp, fallback.sessionId, `localStorage.removeItem('lead-sheets-transpose:i_would_do_anything')`);
      await cdp.send('Page.reload', { ignoreCache: true }, fallback.sessionId);
      await waitFor(cdp, fallback.sessionId, '!!document.querySelector(".chord-diagrams") && !!window.LeadSheetDiagrams', 'reloaded fallback diagrams');
      await evaluate(cdp, fallback.sessionId, `document.getElementById('transpose-up').click()`);
      await waitFor(cdp, fallback.sessionId, `document.getElementById('transpose-readout').textContent === '+1'`, 'fallback transpose');
      const missing = await evaluate(cdp, fallback.sessionId, DIAGRAM_STATE_JS);
      assert.strictEqual(missing.opacity, '1');
      assertAlphabetical(missing.names, 'i_would_do_anything +1');
      const missingCard = missing.cards.find((card) => card.name === 'Bb2#5');
      assert.ok(missingCard, `expected Bb2#5 fallback card, got ${missing.names.join(', ')}`);
      assert.strictEqual(missingCard.missing, true);
      assert.strictEqual(missingCard.placeholder, 'No diagram');
      assert.strictEqual(missing.noteVisible, true);
      assert.match(missing.noteText, /Bb2#5/);
      const unresolvedTooltip = await evaluate(cdp, fallback.sessionId, `(() => {
        const chord = [...document.querySelectorAll('.chord[data-chord]')].find((el) => el.dataset.chord === 'A2#5');
        return chord ? { hasDiagram: chord.classList.contains('has-diagram'), tip: !!chord.querySelector('.chord-tooltip') } : null;
      })()`);
      assert.ok(unresolvedTooltip);
      assert.strictEqual(unresolvedTooltip.hasDiagram, false);
      assert.strictEqual(unresolvedTooltip.tip, false);
      await cdp.send('Target.closeTarget', { targetId: fallback.targetId });
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function testNashvilleNumbers() {
  const build = spawnSync(process.execPath, [path.join(__dirname, 'build-site.js')], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  assert.strictEqual(build.status, 0, build.stderr || build.stdout || 'build-site failed');

  const siteDir = path.join(ROOT, '_site');
  const graceHtml = fs.readFileSync(path.join(siteDir, 'songs', 'amazing_grace.html'), 'utf8');
  const noKeyHtml = fs.readFileSync(path.join(siteDir, 'songs', 'i_would_do_anything.html'), 'utf8');
  const minorHtml = fs.readFileSync(path.join(siteDir, 'songs', 'california_dreamin.html'), 'utf8');
  assert.ok(graceHtml.includes('id="nashville-toggle"'));
  assert.ok(graceHtml.includes('data-key="F"'));
  assert.ok(noKeyHtml.includes('id="nashville-toggle"'));
  assert.ok(minorHtml.includes('data-key="Am"'));

  const server = await startSiteServer(siteDir);
  const { port } = server.address();
  const origin = `http://127.0.0.1:${port}`;
  const viewport = { width: 1100, height: 900 };

  try {
    await withChrome(async (cdp) => {
      const song = await openSongPage(cdp, `${origin}/songs/amazing_grace.html`, viewport, 'screen');
      await waitFor(cdp, song.sessionId, '!!document.getElementById("nashville-toggle") && !!window.LeadSheetDiagrams', 'nashville toggle');
      await evaluate(cdp, song.sessionId, `localStorage.removeItem(${JSON.stringify(NASHVILLE_KEY)}); localStorage.removeItem('lead-sheets-transpose:amazing_grace');`);
      await cdp.send('Page.reload', { ignoreCache: true }, song.sessionId);
      await waitFor(cdp, song.sessionId, '!!document.getElementById("nashville-toggle") && !!window.LeadSheetDiagrams', 'reloaded nashville toggle');

      const initial = await evaluate(cdp, song.sessionId, `(() => {
        const chords = [...document.querySelectorAll('.chord[data-chord]')].filter((el) => el.dataset.chord && el.firstChild).map((el) => ({
          original: el.dataset.chord,
          shown: el.firstChild && el.firstChild.nodeValue,
          sounding: el.getAttribute('data-sounding-chord'),
        }));
        return {
          pressed: document.getElementById('nashville-toggle').getAttribute('aria-pressed'),
          disabled: document.getElementById('nashville-toggle').disabled,
          key: document.querySelector('.key-badge').textContent,
          chords,
          diagram: document.querySelector('.chord-diagram-card .chord-diagram-name') && document.querySelector('.chord-diagram-card .chord-diagram-name').textContent,
        };
      })()`);
      assert.strictEqual(initial.pressed, 'false');
      assert.strictEqual(initial.disabled, false);
      assert.strictEqual(initial.key, 'Key of F');
      assert.ok(initial.chords.some((chord) => chord.original === 'F' && chord.shown === 'F'));
      assert.ok(initial.diagram);

      await evaluate(cdp, song.sessionId, `document.getElementById('nashville-toggle').click()`);
      const numbered = await evaluate(cdp, song.sessionId, `(() => {
        const byOriginal = {};
        [...document.querySelectorAll('.chord[data-chord]')].filter((el) => el.dataset.chord && el.firstChild).forEach((el) => {
          byOriginal[el.dataset.chord] = {
            shown: el.firstChild && el.firstChild.nodeValue,
            sounding: el.getAttribute('data-sounding-chord'),
            hasDiagram: el.classList.contains('has-diagram'),
            tip: !!el.querySelector('.chord-tooltip'),
          };
        });
        const cards = [...document.querySelectorAll('.chord-diagram-card .chord-diagram-name')].map((el) => el.textContent);
        return {
          pressed: document.getElementById('nashville-toggle').getAttribute('aria-pressed'),
          stored: localStorage.getItem(${JSON.stringify(NASHVILLE_KEY)}),
          byOriginal,
          cards,
        };
      })()`);
      assert.strictEqual(numbered.pressed, 'true');
      assert.strictEqual(numbered.stored, '1');
      assert.strictEqual(numbered.byOriginal.F.shown, '1');
      assert.strictEqual(numbered.byOriginal.F.sounding, 'F');
      assert.strictEqual(numbered.byOriginal.Bb.shown, '4');
      assert.strictEqual(numbered.byOriginal.Dm.shown, '6m');
      assert.strictEqual(numbered.byOriginal['F/A'].shown, '1/3');
      assert.strictEqual(numbered.byOriginal.C.shown, '5');
      assert.ok(numbered.cards.includes('F'), `diagram cards should keep sounding names, got ${numbered.cards.join(', ')}`);
      assert.ok(!numbered.cards.includes('1'), 'diagram cards must not switch to Nashville numbers');
      if (numbered.byOriginal.F.hasDiagram) {
        assert.strictEqual(numbered.byOriginal.F.tip, true, 'inline tooltip should still resolve the sounding F chord');
      }

      await evaluate(cdp, song.sessionId, `document.getElementById('transpose-up').click()`);
      await waitFor(cdp, song.sessionId, `document.getElementById('transpose-readout').textContent === '+1'`, 'nashville transpose');
      const transposed = await evaluate(cdp, song.sessionId, `(() => {
        const fChord = [...document.querySelectorAll('.chord[data-chord]')].find((el) => el.dataset.chord === 'F' && el.firstChild);
        const cards = [...document.querySelectorAll('.chord-diagram-card .chord-diagram-name')].map((el) => el.textContent);
        return {
          key: document.querySelector('.key-badge').textContent,
          shown: fChord.firstChild.nodeValue,
          sounding: fChord.getAttribute('data-sounding-chord'),
          cards,
        };
      })()`);
      assert.strictEqual(transposed.key, 'Key of F#');
      assert.strictEqual(transposed.sounding, 'F#');
      assert.strictEqual(transposed.shown, '1', 'Nashville numbers stay relative to the transposed key');
      assert.ok(transposed.cards.includes('F#'), `transposed diagrams should resolve F#, got ${transposed.cards.join(', ')}`);

      await cdp.send('Emulation.setEmulatedMedia', { media: 'print' }, song.sessionId);
      const printed = await evaluate(cdp, song.sessionId, `(() => {
        const fChord = [...document.querySelectorAll('.chord[data-chord]')].find((el) => el.dataset.chord === 'F' && el.firstChild);
        return fChord.firstChild.nodeValue;
      })()`);
      assert.strictEqual(printed, '1', 'print output should keep the active Nashville mode');
      await cdp.send('Emulation.setEmulatedMedia', { media: 'screen' }, song.sessionId);
      await cdp.send('Target.closeTarget', { targetId: song.targetId });

      const persist = await openSongPage(cdp, `${origin}/songs/amazing_grace.html`, viewport, 'screen');
      await waitFor(cdp, persist.sessionId, 'document.getElementById("nashville-toggle") && document.getElementById("nashville-toggle").getAttribute("aria-pressed") === "true"', 'nashville preference persisted');
      const persistedShown = await evaluate(cdp, persist.sessionId, `[...document.querySelectorAll('.chord[data-chord]')].find((el) => el.dataset.chord === 'F' && el.firstChild).firstChild.nodeValue`);
      assert.strictEqual(persistedShown, '1');
      await evaluate(cdp, persist.sessionId, `document.getElementById('nashville-toggle').click(); localStorage.removeItem('lead-sheets-transpose:amazing_grace');`);
      await cdp.send('Target.closeTarget', { targetId: persist.targetId });

      const minor = await openSongPage(cdp, `${origin}/songs/california_dreamin.html`, viewport, 'screen');
      await waitFor(cdp, minor.sessionId, '!!document.getElementById("nashville-toggle")', 'minor key nashville toggle');
      await evaluate(cdp, minor.sessionId, `localStorage.setItem(${JSON.stringify(NASHVILLE_KEY)}, '1')`);
      await cdp.send('Page.reload', { ignoreCache: true }, minor.sessionId);
      await waitFor(cdp, minor.sessionId, 'document.getElementById("nashville-toggle").getAttribute("aria-pressed") === "true"', 'minor nashville on');
      const minorState = await evaluate(cdp, minor.sessionId, `(() => {
        const names = [...new Set([...document.querySelectorAll('.chord[data-chord]')].filter((el) => el.dataset.chord && el.firstChild).map((el) => el.dataset.chord + '=' + el.firstChild.nodeValue))];
        return { key: document.querySelector('.key-badge').textContent, names };
      })()`);
      assert.strictEqual(minorState.key, 'Key of Am');
      assert.ok(minorState.names.some((entry) => entry === 'Am=1m' || entry.startsWith('Am=1m')), `expected Am to become 1m, got ${minorState.names.join(', ')}`);
      await cdp.send('Target.closeTarget', { targetId: minor.targetId });

      const missing = await openSongPage(cdp, `${origin}/songs/i_would_do_anything.html`, viewport, 'screen');
      await waitFor(cdp, missing.sessionId, '!!document.getElementById("nashville-toggle")', 'no-key nashville toggle');
      const disabled = await evaluate(cdp, missing.sessionId, `(() => {
        const btn = document.getElementById('nashville-toggle');
        const chord = [...document.querySelectorAll('.chord[data-chord]')].find((el) => el.dataset.chord && el.firstChild);
        return {
          disabled: btn.disabled,
          title: btn.title,
          shown: chord && chord.firstChild.nodeValue,
          original: chord && chord.dataset.chord,
        };
      })()`);
      assert.strictEqual(disabled.disabled, true);
      assert.match(disabled.title, /key/i);
      assert.strictEqual(disabled.shown, disabled.original);
      await cdp.send('Target.closeTarget', { targetId: missing.targetId });
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function testPerformanceAndColumns() {
  const build = spawnSync(process.execPath, [path.join(__dirname, 'build-site.js')], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  assert.strictEqual(build.status, 0, build.stderr || build.stdout || 'build-site failed');

  const siteDir = path.join(ROOT, '_site');
  const songHtml = fs.readFileSync(path.join(siteDir, 'songs', 'california_dreamin.html'), 'utf8');
  assert.ok(songHtml.includes('id="performance-toggle"'));
  assert.ok(songHtml.includes('id="columns-toggle"'));
  assert.ok(songHtml.includes('comment-note'), 'long california dreamin notes should be marked');

  const server = await startSiteServer(siteDir);
  const { port } = server.address();
  const origin = `http://127.0.0.1:${port}`;

  try {
    await withChrome(async (cdp) => {
      const tablet = { width: 768, height: 1024 };
      const song = await openSongPage(cdp, `${origin}/songs/california_dreamin.html`, tablet, 'screen');
      await waitFor(cdp, song.sessionId, '!!document.getElementById("performance-toggle")', 'performance toggle');
      await evaluate(cdp, song.sessionId, `localStorage.removeItem(${JSON.stringify(PERFORMANCE_KEY)}); localStorage.removeItem(${JSON.stringify(COLUMNS_KEY)});`);
      await cdp.send('Page.reload', { ignoreCache: true }, song.sessionId);
      await waitFor(cdp, song.sessionId, '!!document.getElementById("performance-toggle")', 'reloaded view toggles');

      const before = await evaluate(cdp, song.sessionId, `(() => {
        const tab = document.querySelector('.chord-sheet .tab');
        const note = document.querySelector('.chord-sheet .comment-note');
        const practice = document.querySelector('.practice-panel');
        return {
          tab: tab ? getComputedStyle(tab).display : null,
          note: note ? getComputedStyle(note).display : null,
          practice: practice ? getComputedStyle(practice).display : null,
          columns: getComputedStyle(document.querySelector('.chord-sheet')).columnCount,
        };
      })()`);
      assert.notStrictEqual(before.tab, 'none');
      assert.notStrictEqual(before.note, 'none');
      assert.notStrictEqual(before.practice, 'none');
      assert.strictEqual(before.columns, 'auto');

      await evaluate(cdp, song.sessionId, `document.getElementById('performance-toggle').click()`);
      const performing = await evaluate(cdp, song.sessionId, `(() => {
        const tab = document.querySelector('.chord-sheet .tab');
        const note = document.querySelector('.chord-sheet .comment-note');
        const practice = document.querySelector('.practice-panel');
        const lyrics = document.querySelector('.chord-sheet .lyrics');
        const chord = document.querySelector('.chord-sheet .chord');
        return {
          pressed: document.getElementById('performance-toggle').getAttribute('aria-pressed'),
          stored: localStorage.getItem(${JSON.stringify(PERFORMANCE_KEY)}),
          tab: tab ? getComputedStyle(tab).display : null,
          note: note ? getComputedStyle(note).display : null,
          practice: practice ? getComputedStyle(practice).display : null,
          lyrics: lyrics ? getComputedStyle(lyrics).display : null,
          chord: chord ? getComputedStyle(chord).display : null,
          diagrams: document.querySelector('.chord-diagrams') ? getComputedStyle(document.querySelector('.chord-diagrams')).display : null,
        };
      })()`);
      assert.strictEqual(performing.pressed, 'true');
      assert.strictEqual(performing.stored, '1');
      assert.strictEqual(performing.tab, 'none');
      assert.strictEqual(performing.note, 'none');
      assert.strictEqual(performing.practice, 'none');
      assert.notStrictEqual(performing.lyrics, 'none');
      assert.notStrictEqual(performing.chord, 'none');
      if (performing.diagrams) assert.strictEqual(performing.diagrams, 'none');

      await evaluate(cdp, song.sessionId, `document.getElementById('columns-toggle').click()`);
      const twoCol = await evaluate(cdp, song.sessionId, `(() => {
        const sheet = document.querySelector('.chord-sheet');
        const row = document.querySelector('.chord-sheet .row:has(.lyrics)');
        const columns = [...row.querySelectorAll('.column')].slice(0, 2).map((col) => {
          const chord = col.querySelector('.chord');
          const lyrics = col.querySelector('.lyrics');
          return {
            chordLeft: chord ? chord.getBoundingClientRect().left : null,
            lyricLeft: lyrics ? lyrics.getBoundingClientRect().left : null,
          };
        });
        return {
          stored: localStorage.getItem(${JSON.stringify(COLUMNS_KEY)}),
          columnCount: getComputedStyle(sheet).columnCount,
          breakInside: getComputedStyle(row).breakInside,
          columns,
        };
      })()`);
      assert.strictEqual(twoCol.stored, '1');
      assert.strictEqual(twoCol.columnCount, '2');
      assert.ok(twoCol.breakInside === 'avoid' || twoCol.breakInside === 'avoid-column', `row break-inside ${twoCol.breakInside}`);
      twoCol.columns.forEach((col) => {
        if (col.chordLeft != null && col.lyricLeft != null) {
          assert.ok(Math.abs(col.chordLeft - col.lyricLeft) < 2, 'chord and lyric should stay aligned in a column');
        }
      });
      const overflow = await evaluate(cdp, song.sessionId, `({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
        overflowingRows: [...document.querySelectorAll('.chord-sheet .row')].filter((row) => row.scrollWidth > row.clientWidth + 2).length,
      })`);
      assert.ok(overflow.scrollWidth <= overflow.clientWidth + 1, `2-column layout overflowed: ${overflow.scrollWidth} > ${overflow.clientWidth}`);
      assert.strictEqual(overflow.overflowingRows, 0, '2-column rows should stay inside their column');

      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: 375, height: 812, deviceScaleFactor: 1, mobile: true,
      }, song.sessionId);
      const phone = await evaluate(cdp, song.sessionId, `getComputedStyle(document.querySelector('.chord-sheet')).columnCount`);
      assert.strictEqual(phone, 'auto', 'phones should stay one column');

      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: 768, height: 1024, deviceScaleFactor: 1, mobile: false,
      }, song.sessionId);
      await cdp.send('Emulation.setEmulatedMedia', { media: 'print' }, song.sessionId);
      const printed = await evaluate(cdp, song.sessionId, `({
        columns: getComputedStyle(document.querySelector('.chord-sheet')).columnCount,
        lyrics: getComputedStyle(document.querySelector('.chord-sheet .lyrics')).display,
        tab: getComputedStyle(document.querySelector('.chord-sheet .tab')).display,
      })`);
      assert.strictEqual(printed.columns, '1', 'print should stay single-column');
      assert.notStrictEqual(printed.lyrics, 'none');
      assert.strictEqual(printed.tab, 'none', 'performance mode should still hide tabs in print');
      await cdp.send('Target.closeTarget', { targetId: song.targetId });

      const persist = await openSongPage(cdp, `${origin}/songs/amazing_grace.html`, tablet, 'screen');
      await waitFor(cdp, persist.sessionId, 'document.documentElement.classList.contains("performance-mode") && document.documentElement.classList.contains("columns-2")', 'view preferences persisted');
      await evaluate(cdp, persist.sessionId, `localStorage.removeItem(${JSON.stringify(PERFORMANCE_KEY)}); localStorage.removeItem(${JSON.stringify(COLUMNS_KEY)});`);
      await cdp.send('Target.closeTarget', { targetId: persist.targetId });
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function testShareablePrintableSetlists() {
  const build = spawnSync(process.execPath, [path.join(__dirname, 'build-site.js')], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  assert.strictEqual(build.status, 0, build.stderr || build.stdout || 'build-site failed');

  const siteDir = path.join(ROOT, '_site');
  assert.ok(fs.existsSync(path.join(siteDir, 'setlist.html')), 'printable setlist page missing');

  const server = await startSiteServer(siteDir);
  const { port } = server.address();
  const origin = `http://127.0.0.1:${port}`;
  const viewport = { width: 1100, height: 900 };

  try {
    await withChrome(async (cdp) => {
      const index = await openSongPage(cdp, `${origin}/index.html`, viewport, 'screen');
      await waitFor(cdp, index.sessionId, '!!document.getElementById("setlist-filter")', 'setlist filter');
      await evaluate(cdp, index.sessionId, `localStorage.setItem(${JSON.stringify(SETLIST_KEY)}, JSON.stringify(['amazing_grace']));`);
      await cdp.send('Page.reload', { ignoreCache: true }, index.sessionId);
      await waitFor(cdp, index.sessionId, 'document.getElementById("setlist-count").textContent === "1"', 'local setlist restored');

      await evaluate(cdp, index.sessionId, `document.querySelector('.setlist-star[data-slug="behold_him"]').click()`);
      await evaluate(cdp, index.sessionId, `document.getElementById('setlist-filter').click()`);
      await waitFor(cdp, index.sessionId, '!document.getElementById("setlist-panel").hidden', 'setlist panel open');
      await evaluate(cdp, index.sessionId, `navigator.clipboard.writeText = function () { return Promise.resolve(); };`);
      await evaluate(cdp, index.sessionId, `document.getElementById('setlist-copy').click()`);
      const copied = await waitFor(
        cdp,
        index.sessionId,
        `(() => { const status = document.getElementById('setlist-copy-status'); return status && !status.hidden ? status.textContent : ''; })()`,
        'copy feedback',
      );
      assert.match(copied, /copied/i);
      const shareUrl = await evaluate(cdp, index.sessionId, `document.getElementById('setlist-copy').getAttribute('data-share-url')`);
      assert.match(shareUrl, /[?&]setlist=amazing_grace(?:%2C|,)behold_him/);
      const printHref = await evaluate(cdp, index.sessionId, `document.getElementById('setlist-print').getAttribute('href')`);
      assert.match(printHref, /^setlist\.html\?setlist=/);
      await evaluate(cdp, index.sessionId, `localStorage.setItem(${JSON.stringify(SETLIST_KEY)}, JSON.stringify(['amazing_grace']));`);
      await cdp.send('Target.closeTarget', { targetId: index.targetId });

      const shared = await openSongPage(
        cdp,
        `${origin}/index.html?setlist=behold_him,california_dreamin`,
        viewport,
        'screen',
      );
      await waitFor(cdp, shared.sessionId, '!document.getElementById("setlist-shared").hidden', 'shared setlist banner');
      const sharedState = await evaluate(cdp, shared.sessionId, `(() => {
        return {
          local: JSON.parse(localStorage.getItem(${JSON.stringify(SETLIST_KEY)})),
          banner: document.getElementById('setlist-shared-text').textContent,
          order: [...document.querySelectorAll('#setlist-list li')].map((li) => li.getAttribute('data-slug')),
        };
      })()`);
      assert.deepStrictEqual(sharedState.local, ['amazing_grace'], 'opening a shared link must not wipe the local setlist');
      assert.deepStrictEqual(sharedState.order, ['behold_him', 'california_dreamin']);
      assert.match(sharedState.banner, /Shared setlist/);

      await evaluate(cdp, shared.sessionId, `document.getElementById('setlist-import').click()`);
      const imported = await evaluate(cdp, shared.sessionId, `JSON.parse(localStorage.getItem(${JSON.stringify(SETLIST_KEY)}))`);
      assert.deepStrictEqual(imported, ['amazing_grace', 'behold_him', 'california_dreamin']);
      await cdp.send('Target.closeTarget', { targetId: shared.targetId });

      const printed = await openSongPage(
        cdp,
        `${origin}/setlist.html?setlist=behold_him,amazing_grace`,
        viewport,
        'screen',
      );
      await waitFor(
        cdp,
        printed.sessionId,
        'document.querySelectorAll(".setlist-print-song").length === 2',
        'printable setlist songs',
      );
      const printState = await evaluate(cdp, printed.sessionId, `(() => {
        const songs = [...document.querySelectorAll('.setlist-print-song')];
        return {
          order: songs.map((song) => song.getAttribute('data-slug')),
          titles: songs.map((song) => song.querySelector('h1.title') && song.querySelector('h1.title').textContent),
          sheets: songs.map((song) => !!song.querySelector('.chord-sheet')),
          breakBefore: getComputedStyle(songs[1]).breakBefore,
          pageBreakBefore: getComputedStyle(songs[1]).pageBreakBefore,
        };
      })()`);
      assert.deepStrictEqual(printState.order, ['behold_him', 'amazing_grace']);
      assert.deepStrictEqual(printState.titles, ['Behold Him', 'Amazing Grace']);
      assert.deepStrictEqual(printState.sheets, [true, true]);
      assert.ok(
        printState.breakBefore === 'page' || printState.pageBreakBefore === 'always',
        `expected page break between songs, got ${printState.breakBefore} / ${printState.pageBreakBefore}`,
      );

      await cdp.send('Emulation.setEmulatedMedia', { media: 'print' }, printed.sessionId);
      const printHidden = await evaluate(cdp, printed.sessionId, `({
        header: getComputedStyle(document.querySelector('.site-header')).display,
        bar: getComputedStyle(document.querySelector('.setlist-print-bar')).display,
      })`);
      assert.strictEqual(printHidden.header, 'none');
      assert.strictEqual(printHidden.bar, 'none');
      await cdp.send('Target.closeTarget', { targetId: printed.targetId });

      const subpath = await openSongPage(
        cdp,
        `${origin}/index.html?setlist=amazing_grace`,
        viewport,
        'screen',
      );
      await waitFor(cdp, subpath.sessionId, '!document.getElementById("setlist-shared").hidden', 'subpath-safe shared setlist');
      const relativePrint = await evaluate(cdp, subpath.sessionId, `document.getElementById('setlist-print').getAttribute('href')`);
      assert.strictEqual(relativePrint, 'setlist.html?setlist=amazing_grace');
      await cdp.send('Target.closeTarget', { targetId: subpath.targetId });
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function testPwaOfflineMode() {
  const build = spawnSync(process.execPath, [path.join(__dirname, 'build-site.js')], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  assert.strictEqual(build.status, 0, build.stderr || build.stdout || 'build-site failed');

  const siteDir = path.join(ROOT, '_site');
  const manifest = JSON.parse(fs.readFileSync(path.join(siteDir, 'manifest.webmanifest'), 'utf8'));
  assert.strictEqual(manifest.start_url, './');
  assert.strictEqual(manifest.display, 'standalone');
  const icon192 = fs.readFileSync(path.join(siteDir, 'icon-192.png'));
  const icon512 = fs.readFileSync(path.join(siteDir, 'icon-512.png'));
  assert.deepStrictEqual(pngSize(icon192), { width: 192, height: 192 });
  assert.deepStrictEqual(pngSize(icon512), { width: 512, height: 512 });
  const sw = fs.readFileSync(path.join(siteDir, 'sw.js'), 'utf8');
  assert.match(sw, /CACHE_NAME = 'lead-sheets-[0-9a-f]{12}'/);
  const songPages = fs.readdirSync(path.join(siteDir, 'songs')).filter((name) => name.endsWith('.html'));
  assert.ok(songPages.length >= 350, `expected 350+ song pages, got ${songPages.length}`);
  songPages.forEach((name) => {
    assert.ok(sw.includes(`./songs/${name}`), `sw.js missing ${name}`);
  });
  assert.ok(sw.includes('./index.html'));
  assert.ok(sw.includes('./chord-diagram-runtime.js'));
  assert.ok(sw.includes('./setlist.html'));

  const indexHtml = fs.readFileSync(path.join(siteDir, 'index.html'), 'utf8');
  const songHtml = fs.readFileSync(path.join(siteDir, 'songs', 'amazing_grace.html'), 'utf8');
  assert.ok(indexHtml.includes('rel="manifest" href="manifest.webmanifest"'));
  assert.ok(songHtml.includes('rel="manifest" href="../manifest.webmanifest"'));
  assert.ok(indexHtml.includes("./sw.js"));
  assert.ok(songHtml.includes("../sw.js"));

  const server = await startSiteServer(siteDir);
  const { port } = server.address();
  const origin = `http://127.0.0.1:${port}`;
  const viewport = { width: 1100, height: 900 };

  try {
    await withChrome(async (cdp) => {
      const index = await openSongPage(cdp, `${origin}/index.html`, viewport, 'screen');
      await waitFor(cdp, index.sessionId, '!!document.querySelector("link[rel=manifest]")', 'index manifest link');
      let registered = '';
      for (let i = 0; i < 80; i += 1) {
        registered = await evaluate(
          cdp,
          index.sessionId,
          `navigator.serviceWorker.getRegistration().then((reg) => reg && reg.active ? reg.active.scriptURL : '')`,
        );
        if (registered) break;
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      assert.match(registered, /\/sw\.js$/, 'index service worker should activate after precache');
      await evaluate(cdp, index.sessionId, `window.dispatchEvent(new Event('offline')); Object.defineProperty(navigator, 'onLine', { configurable: true, get: function () { return false; } }); window.dispatchEvent(new Event('offline'));`);
      const offline = await waitFor(
        cdp,
        index.sessionId,
        `(() => { const el = document.getElementById('offline-indicator'); return el && !el.hidden ? el.textContent : ''; })()`,
        'offline indicator',
      );
      assert.match(offline, /Offline|Cached/);
      await cdp.send('Target.closeTarget', { targetId: index.targetId });

      const song = await openSongPage(cdp, `${origin}/songs/amazing_grace.html`, viewport, 'screen');
      let songReg = '';
      for (let i = 0; i < 40; i += 1) {
        songReg = await evaluate(
          cdp,
          song.sessionId,
          `navigator.serviceWorker.getRegistration().then((reg) => reg && (reg.active || reg.installing || reg.waiting) ? (reg.scope || 'registered') : '')`,
        );
        if (songReg) break;
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      assert.ok(songReg, 'song page should register the service worker');
      await cdp.send('Target.closeTarget', { targetId: song.targetId });
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function main() {
  testCapo();
  testSuffixAliases();
  testDefines();
  testLinksAndBridge();
  testTagsAndPlayed();
  testFontClamp();
  testSongHeaderSpacing();
  testChordTooltipCss();
  testChordTooltipBehavior();
  testChordDiagramOrder();
  testDiagramCatalogRuntime();
  testNashvilleHelpers();
  testPerformanceViewHelpers();
  testSetlistShareHelpers();
  testPwaHelpers();
  testPartialTabAndStackedChordLint();
  testBlackbirdSixStringTab();
  testPracticeMarkup();
  testTempoAndMetronomeHelpers();
  await testCommentQuoteWrapping();
  await testResponsiveSongAndTabLayout();
  await testPracticeNotesAndFilters();
  await testWakeLockAndMetronome();
  await testLiveTransposingDiagrams();
  await testNashvilleNumbers();
  await testPerformanceAndColumns();
  await testShareablePrintableSetlists();
  await testPwaOfflineMode();
  console.log('test-site-ux: ok');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
