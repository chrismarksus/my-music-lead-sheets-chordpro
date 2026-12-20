#!/usr/bin/env node
// Checks the site-UX helpers: capo math, chord-spelling aliases, {define}
// parsing, alternate-arrangement links, bridge paragraph classes, and
// alphabetical chord-diagram card order.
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
  installChordTooltips,
  CHROME_CSS,
  CHORD_TOOLTIP_SCRIPT,
  songBadgeHtml,
  buildIndexPage,
  compareChordDiagramNames,
  sortedDiagramChordNames,
  buildChordDiagramsStrip,
  TRANSPOSE_SCRIPT,
} = require('./build-site');
const {
  readSheetMeta,
  isRealCalendarDate,
  checkOptionalMeta,
  tagCasingErrors,
  canonicalTagSpellings,
  listSongFiles,
  lintFile,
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
  assert.deepStrictEqual(repoCanon.get('lbc'), { spelling: 'LBC', filename: 'behold_him.chordpro' });
  [
    'behold_him.chordpro',
    'go_tell_it_on_the_mountain.chordpro',
    'to_the_world_ii.chordpro',
    'we_three_kings_of_orient_are.chordpro',
    'what_child_is_this_ii.chordpro',
  ].forEach((name) => {
    const sheet = fs.readFileSync(path.join(SHEETS, name), 'utf8');
    assert.ok(sheet.includes('{meta: tags LBC}\n{meta: played 2026-12-20}\n'), name);
    assert.deepStrictEqual(lintFile(name).filter((message) => /tags|played/i.test(message)), [], name);
  });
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
  assert.deepStrictEqual(openNames(chords), ['D']);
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

  // Client-side transpose rewrites lyric-sheet chord text only. Diagram cards
  // stay in the original key, so their alphabetical order is unchanged after
  // transpose / capo. If a later change re-renders the strip, it must keep
  // using sortedDiagramChordNames / compareChordDiagramNames.
  assert.ok(TRANSPOSE_SCRIPT.includes('.chord[data-chord]'));
  assert.ok(
    !TRANSPOSE_SCRIPT.includes('.chord-diagrams') && !TRANSPOSE_SCRIPT.includes('chord-diagram-card'),
    'transpose must not rebuild diagram cards without the shared alphabetical sort',
  );
  assert.ok(TRANSPOSE_SCRIPT.includes("document.body.classList.toggle('transpose-active', offset !== 0)"));
}

function main() {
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
  console.log('test-site-ux: ok');
}

main();
