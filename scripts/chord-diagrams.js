#!/usr/bin/env node
// Resolves ChordPro chord names (e.g. "F#m7", "C/E") to guitar fingerings from
// @tombatossals/chords-db and renders them as inline SVG fretboard diagrams.
// Chords that don't resolve (exotic alterations, malformed annotations) are
// skipped by the caller rather than erroring the build - see build-site.js.
//
// Sheet chords and the HTML formatter disagree about spelling: the formatter
// rewrites add9 → (9), maj7 → ma7, sus4 → sus, #9 → (#9). Aliases below accept
// both the source spelling and that rendered spelling, plus the other shorthand
// that shows up across sheets/ ({define} fingerings win over the generic database).
'use strict';

const { Chord } = require('chordsheetjs');
const db = require('@tombatossals/chords-db/lib/guitar.json');

const SEMITONE_TO_KEY = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const KEY_TO_CHORDS_PROP = { 'C#': 'Csharp', 'F#': 'Fsharp' };
const NOTE_TO_SEMITONE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

// chords-db's suffix vocabulary doesn't exactly match chordsheetjs's parsed
// suffix strings, the HTML formatter's normalized spellings, or common ChordPro
// shorthand. Map every variant we actually render onto a chords-db suffix.
const SUFFIX_ALIASES = {
  '': 'major',
  m: 'minor',
  min: 'minor',
  mi: 'minor',
  minor: 'minor',
  sus: 'sus4',
  sus4: 'sus4',
  sus2: 'sus2',
  '2': 'sus2',
  '4': 'sus4',
  M: 'major',
  ma: 'major',
  maj: 'major',
  Maj: 'major',
  MAJ: 'major',
  major: 'major',
  M7: 'maj7',
  ma7: 'maj7',
  Ma7: 'maj7',
  MA7: 'maj7',
  Maj7: 'maj7',
  MAJ7: 'maj7',
  maj7: 'maj7',
  major7: 'maj7',
  min7: 'm7',
  mi7: 'm7',
  minor7: 'm7',
  m7: 'm7',
  add6: '6',
  '6': '6',
  dom7: '7',
  '7': '7',
  '7sus': '7sus4',
  '7sus4': '7sus4',
  '+': 'aug',
  aug: 'aug',
  dim: 'dim',
  '°': 'dim',
  dim7: 'dim7',
  '°7': 'dim7',
  '9': '9',
  add9: 'add9',
  '(9)': 'add9',
  '(add9)': 'add9',
  add2: 'add9',
  '(add2)': 'add9',
  '(2)': 'sus2',
  '(4)': 'sus4',
  ma9: 'maj9',
  Ma9: 'maj9',
  MA9: 'maj9',
  Maj9: 'maj9',
  MAJ9: 'maj9',
  maj9: 'maj9',
  major9: 'maj9',
  'm(9)': 'madd9',
  'm(add9)': 'madd9',
  m2: 'madd9',
  madd9: 'madd9',
  min2: 'madd9',
  'm(add11)': 'm11',
  'm(11)': 'm11',
  madd11: 'm11',
  'm+4': 'm11',
  'm#4': 'm11',
  '(11)': '11',
  add11: '11',
  '11': '11',
  '(13)': '13',
  add13: '13',
  '13': '13',
  '7#9': '7#9',
  '7(#9)': '7#9',
  '7+9': '7#9',
  '7add9': '9',
  '7(add9)': '9',
  'maj7+9': 'maj9',
  'maj7#9': 'maj9',
  'ma7#9': 'maj9',
  'ma7(#9)': 'maj9',
  'maj7(#9)': 'maj9',
  '2sus': 'sus2',
  '2add6': '69',
  '2(add6)': '69',
  '2(6)': '69',
  '6(9)': '69',
  '69': '69',
  '6/9': '69',
  // "m6+7" is how a few charts write a minor-6 color; the HTML formatter
  // prints it as m6(ma7). chords-db has m6, not that combined suffix.
  'm6+7': 'm6',
  'm6(ma7)': 'm6',
  'm6(maj7)': 'm6',
  'm6maj7': 'm6',
  '#4': '11',
  '(#4)': '11',
  '+4': '11',
  'sus(add9)': '11',
  '7sus(add9)': '11',
  '7sus4(add9)': '11',
  mmaj7: 'mmaj7',
  'm(ma7)': 'mmaj7',
  'm(maj7)': 'mmaj7',
};

const COMPOSED_SUFFIXES = {
  maj7add9: 'maj9',
  maj7add2: 'maj9',
  'maj7#9': 'maj9',
  '2add6': '69',
  sus4add9: '11',
  susadd9: '11',
  '7sus4add9': '11',
  '7susadd9': '11',
  madd11: 'm11',
  madd9: 'madd9',
  m6maj7: 'm6',
};

const NON_CHORDS = new Set(['', '-', '–', '—', 'N.C.', 'NC', 'n.c.', 'nc']);

function noteToSemitone(note) {
  const letter = note[0].toUpperCase();
  let semitone = NOTE_TO_SEMITONE[letter];
  if (semitone === undefined) return null;
  for (const ch of note.slice(1)) {
    if (ch === '#') semitone += 1;
    else if (ch === 'b') semitone -= 1;
  }
  return ((semitone % 12) + 12) % 12;
}

function noteLabel(note) {
  if (!note) return '';
  if (typeof note === 'string') return note;
  if (typeof note.toString === 'function') {
    const rendered = note.toString();
    if (rendered && rendered !== '[object Object]') return rendered;
  }
  return note.note || '';
}

function parenExtension(n) {
  if (n === '2') return 'sus2';
  if (n === '4') return 'sus4';
  if (n === '9') return 'add9';
  if (n === '6') return '6';
  return n;
}

function addExpansion(n) {
  if (n === '2' || n === '9') return 'add9';
  if (n === '4' || n === '11') return 'add11';
  if (n === '6') return 'add6';
  if (n === '13') return 'add13';
  return `add${n}`;
}

// Map a parsed chord suffix onto a chords-db suffix. Unknown leftovers are
// returned unchanged so the database lookup can still miss cleanly.
function suffixToDb(raw) {
  if (raw == null) raw = '';
  const original = String(raw).trim();
  if (Object.prototype.hasOwnProperty.call(SUFFIX_ALIASES, original)) {
    return SUFFIX_ALIASES[original];
  }
  let s = original.replace(/\s+/g, '');
  if (Object.prototype.hasOwnProperty.call(SUFFIX_ALIASES, s)) return SUFFIX_ALIASES[s];

  s = s.replace(/\(([#b]\d+)\)/gi, '$1');
  s = s.replace(/\(ma(?:j)?7\)/gi, 'maj7');
  s = s.replace(/\(add(\d+)\)/gi, (_, n) => addExpansion(n));
  s = s.replace(/\((\d+)\)/g, (_, n) => parenExtension(n));
  s = s.replace(/\+(\d+)/g, '#$1');
  // "ma7" / "Maj7" / "maj7", but not the leading "m" of minor qualities ("m7").
  s = s.replace(/ma(?:j)?7/gi, 'maj7');
  s = s.replace(/ma(?:j)?9/gi, 'maj9');
  if (Object.prototype.hasOwnProperty.call(SUFFIX_ALIASES, s)) return SUFFIX_ALIASES[s];
  if (COMPOSED_SUFFIXES[s]) return COMPOSED_SUFFIXES[s];
  return s;
}

// Make a chord token parseable: drop "let ring" stars, parenthetical bass
// notes, and slash-bass chords written as G/Bm (keep the bass root).
function prepareChordName(name) {
  if (name == null) return null;
  let n = String(name).trim();
  if (!n || NON_CHORDS.has(n)) return null;
  n = n.replace(/\*+$/g, '').trim();
  if (!n || NON_CHORDS.has(n)) return null;
  n = n.replace(/\s+/g, '');
  n = n.replace(/^([A-G][#b]?[^()/]*)\(([A-G][#b]?)\)$/i, (_, body, bass) => `${body}/${bass}`);
  n = n.replace(/\/([A-G][#b]?)(?:m|min|maj|dim|aug|sus|add|ma)[^/]*$/i, '/$1');
  n = n.replace(/^[a-g]/, (ch) => ch.toUpperCase());
  return n;
}

function parseChord(name) {
  if (!name) return null;
  try {
    const chord = Chord.parse(name);
    if (!chord || !chord.root) return null;
    return chord;
  } catch (e) {
    return null;
  }
}

function chordIdentity(name) {
  const prepared = prepareChordName(name);
  if (!prepared) return null;
  const chord = parseChord(prepared) || parseChord(String(name).trim());
  if (!chord) return null;
  const rootLabel = noteLabel(chord.root);
  const root = noteToSemitone(rootLabel);
  if (root === null) return null;
  const suffix = suffixToDb(chord.suffix || '');
  let bass = null;
  if (chord.bass) {
    bass = noteToSemitone(noteLabel(chord.bass));
    if (bass === null) bass = null;
  }
  return {
    root,
    suffix,
    bass,
    key: `${root}|${suffix}|${bass === null ? '' : bass}`,
    quality: `${root}|${suffix}`,
  };
}

// "D-Dsus" / "Dsus-D-Asus" are two or three chords written in one bracket.
// A single hyphenated suffix (none of ours start with a note letter) is left alone.
function chordRunParts(name) {
  if (!name || !name.includes('-')) return null;
  const parts = name.split('-');
  if (parts.length < 2) return null;
  if (!parts.every((part) => /^[A-G][#b]?[\w()#+]*$/i.test(part))) return null;
  return parts;
}

function lookupDatabase(name) {
  const chord = parseChord(name);
  if (!chord) return null;
  const rootLabel = noteLabel(chord.root);
  const root = noteToSemitone(rootLabel);
  if (root === null) return null;
  const dbKey = SEMITONE_TO_KEY[root];
  const chordsProp = KEY_TO_CHORDS_PROP[dbKey] || dbKey;
  const suffix = suffixToDb(chord.suffix || '');
  const entries = db.chords[chordsProp];
  if (!entries) return null;
  const entry = entries.find((e) => e.suffix === suffix);
  if (!entry || !entry.positions.length) return null;
  return entry.positions[0];
}

function indexCustomDefinitions(definitions) {
  const exact = new Map();
  const byIdentity = new Map();
  const byQuality = new Map();
  (definitions || []).forEach((def) => {
    if (!def || !def.position) return;
    exact.set(def.name, def.position);
    const id = chordIdentity(def.name);
    if (!id) return;
    byIdentity.set(id.key, def.position);
    if (id.bass === null) byQuality.set(id.quality, def.position);
  });
  return { exact, byIdentity, byQuality };
}

// Returns the fingering for a chord name, or null if it can't be resolved.
// `custom` is an index from indexCustomDefinitions(); {define} fingerings
// override the generic database, including alias/normalized names.
function resolveChordPosition(chordName, custom) {
  if (chordName == null) return null;
  const raw = String(chordName).trim();
  if (!raw) return null;
  const prepared = prepareChordName(raw);
  if (!prepared) return null;

  if (custom) {
    if (custom.exact && custom.exact.has(raw)) return custom.exact.get(raw);
    if (custom.exact && prepared !== raw && custom.exact.has(prepared)) return custom.exact.get(prepared);
    const id = chordIdentity(prepared);
    if (id && custom.byIdentity && custom.byIdentity.has(id.key)) return custom.byIdentity.get(id.key);
    if (id && custom.byQuality && custom.byQuality.has(id.quality)) return custom.byQuality.get(id.quality);
  }

  const run = chordRunParts(prepared);
  if (run) {
    const positions = run.map((part) => resolveChordPosition(part, custom));
    if (positions.every(Boolean)) return { compound: positions };
  }

  return lookupDatabase(prepared);
}

function parseFretToken(token) {
  if (/^(x|X|n|N|-1|-)$/.test(token)) return -1;
  if (/^\d+$/.test(token)) return Number(token);
  return null;
}

function inferBarres(frets) {
  const barres = [];
  const seen = new Set();
  frets.forEach((fret) => {
    if (fret <= 0 || seen.has(fret)) return;
    const idxs = [];
    frets.forEach((f, i) => {
      if (f === fret) idxs.push(i);
    });
    if (idxs.length < 2) return;
    const lo = idxs[0];
    const hi = idxs[idxs.length - 1];
    for (let s = lo; s <= hi; s += 1) {
      if (frets[s] < fret) return;
    }
    seen.add(fret);
    barres.push(fret);
  });
  return barres;
}

// absolute frets: -1 muted, 0 open, >0 fret number counting from the nut.
function positionFromAbsoluteFrets(absolute, fingers = []) {
  const positives = absolute.filter((f) => f > 0);
  const maxFret = positives.length ? Math.max(...positives) : 0;
  const minFret = positives.length ? Math.min(...positives) : 1;
  const hasOpen = absolute.some((f) => f === 0);
  let baseFret = 1;
  let frets = absolute.slice();
  let fretCount = 4;
  if (maxFret > 4) {
    const span = maxFret - minFret;
    if (!hasOpen && span <= 3) {
      baseFret = minFret;
      frets = absolute.map((f) => (f <= 0 ? f : f - minFret + 1));
      fretCount = 4;
    } else {
      baseFret = 1;
      frets = absolute.slice();
      fretCount = Math.max(4, maxFret);
    }
  }
  return {
    frets,
    fingers: fingers.length >= 6 ? fingers.slice(0, 6) : [],
    baseFret,
    barres: inferBarres(frets),
    fretCount,
  };
}

// Accepts the {define} spellings actually used in sheets/:
//   {define: G base-fret 1 frets 3 2 0 0 3 3}
//   {define: Em7 1 base-frets 0 2 2 0 3 3}
//   {define: D 0 0 0 0 2 3 2}          (leading 0 = nut, then 6 strings)
//   {define: FM7: 0 X 0 0 5 6 0}
//   {define: Cadd9 base-fret 1 frets - 3 2 0 3 3}
function parseDefineDirective(line) {
  let s = String(line).trim();
  s = s.replace(/^\{define:\s*/i, '').replace(/\}\s*$/, '').trim();
  const nameMatch = s.match(/^([A-Ga-g][#b♯♭]?[^\s:]*)\s*:?\s+(.+)$/);
  if (!nameMatch) return null;
  const name = nameMatch[1].replace(/^[a-g]/, (ch) => ch.toUpperCase());
  let rest = nameMatch[2].trim();
  let fretsAreRelative = false;
  let declaredBase = 1;
  const keywordSource = nameMatch[2];

  let matched = rest.match(/^base-fret\s+(\d+)\s+frets\s+(.+)$/i);
  if (matched) {
    declaredBase = parseInt(matched[1], 10) || 1;
    fretsAreRelative = true;
    rest = matched[2];
  } else {
    matched = rest.match(/^(?:(\d+)\s+)?base-frets?\s+(.+)$/i);
    if (matched) {
      declaredBase = matched[1] ? parseInt(matched[1], 10) : 1;
      fretsAreRelative = false;
      rest = matched[2];
    }
  }

  const tokens = rest.split(/\s+/);
  const nums = [];
  let fingerStart = -1;
  for (let i = 0; i < tokens.length; i += 1) {
    if (/^fingers?$/i.test(tokens[i])) {
      fingerStart = i + 1;
      break;
    }
    const value = parseFretToken(tokens[i]);
    if (value === null) break;
    nums.push(value);
  }
  const fingers = [];
  if (fingerStart >= 0) {
    for (const token of tokens.slice(fingerStart)) {
      const n = parseInt(token, 10);
      if (!Number.isFinite(n)) break;
      fingers.push(n);
    }
  }

  let absolute;
  if (fretsAreRelative) {
    if (nums.length < 6) return null;
    absolute = nums.slice(0, 6).map((fret) => (fret <= 0 ? fret : fret + declaredBase - 1));
  } else if (/base-frets?/i.test(keywordSource)) {
    if (nums.length < 6) return null;
    absolute = nums.slice(0, 6);
  } else if (nums.length >= 7) {
    const base = nums[0];
    const frets = nums.slice(1, 7);
    if (base <= 1) absolute = frets;
    else if (frets.every((fret) => fret <= 0 || fret <= 5)) {
      absolute = frets.map((fret) => (fret <= 0 ? fret : fret + base - 1));
    } else absolute = frets;
  } else if (nums.length >= 6) {
    absolute = nums.slice(0, 6);
  } else return null;

  if (!absolute || absolute.length !== 6) return null;
  return {
    name,
    absoluteFrets: absolute,
    fingers,
    position: positionFromAbsoluteFrets(absolute, fingers),
  };
}

function parseDefinesFromSheet(content) {
  const defs = [];
  const re = /\{define:\s*([^}]*)\}/gi;
  let match = re.exec(content);
  while (match) {
    const parsed = parseDefineDirective(`{define: ${match[1]}}`);
    if (parsed) defs.push(parsed);
    match = re.exec(content);
  }
  return defs;
}

const STRING_COUNT = 6;
const NECK_LEFT = 10;
const NECK_RIGHT = 80;
const NECK_TOP = 20;
const FRET_COUNT = 4;
const FRET_HEIGHT = 16;
const DOT_RADIUS = 6;

function stringX(index) {
  return NECK_LEFT + (index * (NECK_RIGHT - NECK_LEFT)) / (STRING_COUNT - 1);
}

function fretY(fretRow) {
  // fretRow is 1-based, relative to baseFret
  return NECK_TOP + (fretRow - 0.5) * FRET_HEIGHT;
}

function escapeXml(str) {
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function renderChordDiagramSvg(position) {
  if (!position) return '';
  if (position.compound) {
    return `<span class="chord-diagram-compound">${position.compound.map((part) => renderChordDiagramSvg(part)).join('')}</span>`;
  }
  const { frets, fingers = [], baseFret } = position;
  const fretCount = position.fretCount || FRET_COUNT;
  const neckBottom = NECK_TOP + fretCount * FRET_HEIGHT;
  const parts = [];

  parts.push(
    `<svg class="chord-diagram" viewBox="0 0 90 ${neckBottom + 10}" xmlns="http://www.w3.org/2000/svg" role="img" aria-hidden="true">`
  );

  // open/muted markers above the nut
  frets.forEach((fret, i) => {
    const x = stringX(i);
    if (fret === 0) {
      parts.push(`<circle class="chord-diagram-mark" cx="${x}" cy="${NECK_TOP - 8}" r="3.5" fill="none"/>`);
    } else if (fret < 0) {
      const r = 3.2;
      parts.push(
        `<path class="chord-diagram-mark" d="M${x - r},${NECK_TOP - 8 - r} L${x + r},${NECK_TOP - 8 + r} M${x + r},${NECK_TOP - 8 - r} L${x - r},${NECK_TOP - 8 + r}"/>`
      );
    }
  });

  // strings
  for (let i = 0; i < STRING_COUNT; i += 1) {
    const x = stringX(i);
    parts.push(`<line class="chord-diagram-string" x1="${x}" y1="${NECK_TOP}" x2="${x}" y2="${neckBottom}"/>`);
  }

  // frets (horizontal lines), thick nut when at the first position
  for (let row = 0; row <= fretCount; row += 1) {
    const y = NECK_TOP + row * FRET_HEIGHT;
    const isNut = row === 0 && baseFret === 1;
    parts.push(
      `<line class="${isNut ? 'chord-diagram-nut' : 'chord-diagram-fret'}" x1="${NECK_LEFT}" y1="${y}" x2="${NECK_RIGHT}" y2="${y}"/>`
    );
  }

  if (baseFret > 1) {
    parts.push(
      `<text class="chord-diagram-basefret" x="${NECK_LEFT - 6}" y="${fretY(1) + 4}" text-anchor="end">${baseFret}fr</text>`
    );
  }

  // barres: for each barred fret row, span from the lowest to highest string held at that fret
  (position.barres || []).forEach((barreFret) => {
    const indices = frets.reduce((acc, fret, i) => (fret === barreFret ? [...acc, i] : acc), []);
    if (indices.length < 2) return;
    const x1 = stringX(Math.min(...indices));
    const x2 = stringX(Math.max(...indices));
    const y = fretY(barreFret);
    parts.push(
      `<rect class="chord-diagram-barre" x="${x1 - DOT_RADIUS}" y="${y - DOT_RADIUS}" width="${x2 - x1 + DOT_RADIUS * 2}" height="${DOT_RADIUS * 2}" rx="${DOT_RADIUS}"/>`
    );
  });

  // finger dots
  frets.forEach((fret, i) => {
    if (fret <= 0) return;
    const x = stringX(i);
    const y = fretY(fret);
    parts.push(`<circle class="chord-diagram-dot" cx="${x}" cy="${y}" r="${DOT_RADIUS}"/>`);
    const finger = fingers[i];
    if (finger) {
      parts.push(
        `<text class="chord-diagram-finger" x="${x}" y="${y + 3}" text-anchor="middle">${finger}</text>`
      );
    }
  });

  parts.push('</svg>');
  return parts.join('');
}

// Builds a { [chordName]: svgString } map for the given chord names,
// silently omitting any that can't be resolved. `definitions` is the array
// returned by parseDefinesFromSheet() for the current song; those fingerings
// replace the generic database for matching (including normalized) names.
function buildChordDiagrams(chordNames, definitions) {
  const custom = indexCustomDefinitions(definitions || []);
  const diagrams = {};
  chordNames.forEach((name) => {
    if (!name) return;
    const position = resolveChordPosition(name, custom);
    if (!position) return;
    diagrams[name] = renderChordDiagramSvg(position);
  });
  return diagrams;
}

// Display-spelling transpose used by the song-page transpose controls and by
// the shared diagram catalog. Keep this self-contained so build-site.js can
// stringify it into the client script without pulling in chordsheetjs.
function transposeDisplayChordName(name, delta) {
  if (!delta) return name;
  const SEMITONE_TO_KEY_DISPLAY = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  const NOTE_TO_SEMITONE_DISPLAY = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  function displayNoteToSemitone(note) {
    if (!note) return null;
    const letter = note.charAt(0).toUpperCase();
    if (!(letter in NOTE_TO_SEMITONE_DISPLAY)) return null;
    let semitone = NOTE_TO_SEMITONE_DISPLAY[letter];
    for (let i = 1; i < note.length; i += 1) {
      const ch = note.charAt(i);
      if (ch === '#') semitone += 1;
      else if (ch === 'b') semitone -= 1;
      else return null;
    }
    return ((semitone % 12) + 12) % 12;
  }
  const match = /^([A-Ga-g])([#b]*)([^/]*)(?:\/([A-Ga-g][#b]*))?$/.exec(String(name).trim());
  if (!match) return name;
  const root = match[1].toUpperCase() + match[2];
  if (displayNoteToSemitone(root) === null) return name;
  if (match[4] && displayNoteToSemitone(match[4]) === null) return name;
  const newRootSemitone = displayNoteToSemitone(root);
  const newRoot = SEMITONE_TO_KEY_DISPLAY[((newRootSemitone + delta) % 12 + 12) % 12];
  let result = newRoot + (match[3] || '');
  if (match[4]) {
    const bassSemitone = displayNoteToSemitone(match[4]);
    result += `/${SEMITONE_TO_KEY_DISPLAY[((bassSemitone + delta) % 12 + 12) % 12]}`;
  }
  return result;
}

function serializeDiagramPosition(position) {
  if (!position) return null;
  if (position.compound) {
    return { compound: position.compound.map((part) => serializeDiagramPosition(part)) };
  }
  return {
    frets: position.frets,
    fingers: position.fingers || [],
    baseFret: position.baseFret,
    barres: position.barres || [],
    fretCount: position.fretCount || FRET_COUNT,
  };
}

// Compact generic-voicing catalog for every chord name that can appear after
// transposing the collection. Custom {define:} fingerings stay baked into
// each song page and are restored when transpose returns to 0.
function buildDiagramPositionCatalog(chordNames) {
  const catalog = {};
  (chordNames || []).forEach((name) => {
    if (!name || catalog[name]) return;
    const position = resolveChordPosition(name);
    if (!position) return;
    catalog[name] = serializeDiagramPosition(position);
  });
  return catalog;
}

function collectTransposedChordNames(chordNames) {
  const names = new Set();
  (chordNames || []).forEach((name) => {
    if (!name) return;
    for (let delta = -11; delta <= 11; delta += 1) {
      names.add(transposeDisplayChordName(name, delta));
    }
  });
  return [...names];
}

function buildClientDiagramRuntime(catalog) {
  return `(function () {
  var CATALOG = ${JSON.stringify(catalog || {})};
  var STRING_COUNT = ${STRING_COUNT};
  var NECK_LEFT = ${NECK_LEFT};
  var NECK_RIGHT = ${NECK_RIGHT};
  var NECK_TOP = ${NECK_TOP};
  var FRET_COUNT = ${FRET_COUNT};
  var FRET_HEIGHT = ${FRET_HEIGHT};
  var DOT_RADIUS = ${DOT_RADIUS};
  ${stringX.toString()}
  ${fretY.toString()}
  ${renderChordDiagramSvg.toString()}
  function svgFor(name) {
    var position = CATALOG[name];
    return position ? renderChordDiagramSvg(position) : '';
  }
  window.LeadSheetDiagrams = { svgFor: svgFor };
})();
`;
}

module.exports = {
  buildChordDiagrams,
  resolveChordPosition,
  renderChordDiagramSvg,
  escapeXml,
  suffixToDb,
  prepareChordName,
  parseDefineDirective,
  parseDefinesFromSheet,
  positionFromAbsoluteFrets,
  transposeDisplayChordName,
  serializeDiagramPosition,
  buildDiagramPositionCatalog,
  collectTransposedChordNames,
  buildClientDiagramRuntime,
  // Exported for scripts/detect-keys.js, which needs the same note-name -> pitch-class
  // mapping to compare chord roots against candidate keys.
  noteToSemitone,
};
