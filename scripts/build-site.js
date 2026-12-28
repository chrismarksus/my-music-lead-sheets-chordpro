#!/usr/bin/env node
// Builds a static HTML site (into _site/, gitignored) from the ChordPro song files in
// sheets/: one page per song plus an index. Run via `npm run build-site`; deployed to
// GitHub Pages by .github/workflows/pages.yml on every push to master.
//
// Redesign notes (Classical-derived look, phone/tablet-first):
//  - style.css below is the full stylesheet — see handoff/style.css for the same
//    content with commentary. Keep the two in sync if you tune tokens.
//  - Index groups songs under A–Z letter headers with a jump strip, per request.
//  - Search matches title, artist, tags, play-date years, and exact played dates.
//  - Practice notes, status, and the index practice filter live in localStorage
//    (keyed by song slug) so GitHub Pages stays fully static.
//  - Light/dark toggle kept, restyled to the new palette.
//  - Tab blocks ({sot}...{eot}) are pulled out before chordsheetjs parses and
//    re-injected as a monospace plate after formatting, so ASCII string
//    diagrams stay aligned instead of running through the chord/lyric column
//    layout in the body serif font.
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { ChordProParser, HtmlDivFormatter } = require('chordsheetjs');
const {
  buildChordDiagrams,
  parseDefinesFromSheet,
  transposeDisplayChordName,
  collectTransposedChordNames,
  buildDiagramPositionCatalog,
  buildClientDiagramRuntime,
} = require('./chord-diagrams');
const { readSheetMeta, readSongTempo } = require('./lint');

const ROOT = path.resolve(__dirname, '..');
const SHEETS_DIR = path.join(ROOT, 'sheets');
const OUT_DIR = path.join(ROOT, '_site');
const SONGS_DIR = path.join(OUT_DIR, 'songs');
const SPOTIFY_LINKS_PATH = path.join(ROOT, 'data', 'spotify-links.json');

// Keep in sync with GENRES in scripts/lint.js. Order here is display order for the index
// page's filter pills — worship-adjacent genres first (this collection's overwhelming
// majority), then secular genres roughly by how common they are in the collection.
const GENRES = [
  'Worship/CCM', 'Hymn', 'Christmas', 'Rock', 'Pop', 'Folk/Singer-Songwriter',
  'Country', 'Jazz/Standards', 'R&B/Soul',
];

// Only "high" confidence matches (title + artist both verified against the Spotify result)
// get linked from the site — see scripts/fetch-spotify-links.js. Lower-confidence and
// unverified matches are left out rather than risk linking the wrong recording.
function loadSpotifyLinks() {
  if (!fs.existsSync(SPOTIFY_LINKS_PATH)) return {};
  const data = JSON.parse(fs.readFileSync(SPOTIFY_LINKS_PATH, 'utf8'));
  const links = {};
  for (const [filename, entry] of Object.entries(data)) {
    if (entry.confidence === 'high' && entry.track?.url && entry.track?.id) {
      links[filename] = { url: entry.track.url, id: entry.track.id };
    }
  }
  return links;
}

const CHROME_CSS = `
@import url('https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,500;0,600;1,500&family=Lora:ital,wght@0,400;0,600;1,400&display=swap');

:root {
  --bg: #f3f2f2;
  --surface: #eae9e9;
  --text: #201f1d;
  --muted: #67635f;
  --divider: rgba(32, 31, 29, 0.15);
  --accent: #b68235;
  --accent-text: #7d5411;
  --link: var(--accent-text);
  --font-heading: "Cormorant Garamond", Georgia, serif;
  --font-body: "Lora", Georgia, serif;
}
:root[data-theme="dark"] {
  --bg: #1c1b1a; --surface: #26241f; --text: #f1efec; --muted: #a49d94;
  --divider: rgba(241, 239, 236, 0.16); --accent: #dbaf70; --accent-text: #e7bd82;
  --link: var(--accent-text);
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
    --bg: #1c1b1a; --surface: #26241f; --text: #f1efec; --muted: #a49d94;
    --divider: rgba(241, 239, 236, 0.16); --accent: #dbaf70; --accent-text: #e7bd82;
    --link: var(--accent-text);
  }
}
* { box-sizing: border-box; }
[hidden] { display: none !important; }
body {
  margin: 0; background: var(--bg); color: var(--text);
  font-family: var(--font-body); font-size: 17px; line-height: 1.6;
  -webkit-font-smoothing: antialiased; overflow-x: hidden;
}
a { color: var(--link); text-underline-offset: 3px; }
a:hover { color: var(--accent); }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
::selection { background: rgba(182, 130, 53, 0.28); }

.site-header {
  position: sticky; top: 0; z-index: 10; display: flex; align-items: center; gap: 12px;
  padding: 14px 20px; background: var(--bg); border-bottom: 1px solid var(--divider);
}
.site-header .back { font-family: var(--font-heading); font-weight: 600; font-size: 15px; color: var(--text); text-decoration: none; white-space: nowrap; margin-right: auto; }
.site-header .back:hover { color: var(--accent-text); }
.site-header .brand { font-family: var(--font-heading); font-weight: 600; font-size: 19px; margin-right: auto; text-decoration: none; color: var(--text); }
#theme-toggle, #scroll-top {
  flex: none; width: 38px; height: 38px; display: inline-flex; align-items: center; justify-content: center;
  background: transparent; border: 1px solid var(--divider); border-radius: 6px; color: var(--text); cursor: pointer;
}
#theme-toggle:hover, #scroll-top:hover { border-color: var(--accent); color: var(--accent-text); }
#scroll-top { display: none; }
#scroll-top.visible { display: inline-flex; }
#scroll-top svg { width: 18px; height: 18px; }

main { max-width: 680px; margin: 0 auto; padding: 24px 20px 64px; }
/* Song pages grow with the viewport so chord rows and tab plates can use a
   wide screen, while the index stays a compact reading column. */
body[data-slug] main {
  width: min(100%, 42rem);
  max-width: min(100%, 42rem);
}
@media (min-width: 768px) {
  body[data-slug] main {
    width: min(100%, 58rem);
    max-width: min(100%, 58rem);
    padding-left: 28px;
    padding-right: 28px;
  }
}
@media (min-width: 1100px) {
  body[data-slug] main {
    width: min(100%, 76rem);
    max-width: min(100%, 76rem);
    padding-left: 32px;
    padding-right: 32px;
  }
}

h1.page-title { font-family: var(--font-heading); font-weight: 600; font-size: 34px; letter-spacing: -0.01em; margin: 4px 0 16px; }

.search-wrap { position: sticky; top: 61px; z-index: 9; background: var(--bg); padding-bottom: 10px; margin-bottom: 4px; }
#song-search {
  width: 100%; box-sizing: border-box; padding: 12px 14px; font: inherit; font-size: 16px;
  color: var(--text); background: var(--surface); border: 1px solid var(--divider); border-radius: 8px;
}
#song-search:focus-visible { border-color: var(--accent); outline-offset: 0; }
#song-search::placeholder { color: var(--muted); }

#song-count { color: var(--muted); font-size: 13px; margin: 10px 2px 6px; }
#no-results { display: none; color: var(--muted); padding: 24px 2px; }

.az-jump { display: flex; flex-wrap: wrap; gap: 2px; margin: 4px 0 18px; padding: 8px 0; border-top: 1px solid var(--divider); border-bottom: 1px solid var(--divider); }
.az-jump a, .az-jump span {
  font-family: var(--font-heading); font-weight: 600; font-size: 13px; width: 24px; height: 24px;
  display: inline-flex; align-items: center; justify-content: center; color: var(--text); text-decoration: none; border-radius: 4px;
}
.az-jump a:hover { background: rgba(182, 130, 53, 0.14); color: var(--accent-text); }
.az-jump span { color: var(--muted); opacity: 0.4; }

.genre-filter, .tag-filter, .key-filter, .practice-filter, .practice-io, .setlist-bar { display: flex; flex-wrap: wrap; gap: 6px; margin: 0 0 12px; align-items: center; }
.genre-filter button, .tag-filter button, .key-filter button, .practice-filter button, .practice-io button, .practice-io .practice-import-btn, .setlist-bar button {
  font-family: var(--font-body); font-size: 12.5px; font-weight: 600; color: var(--muted);
  background: var(--surface); border: 1px solid var(--divider); border-radius: 999px;
  padding: 5px 12px; cursor: pointer;
}
.genre-filter button:hover, .tag-filter button:hover, .key-filter button:hover, .practice-filter button:hover, .practice-io button:hover, .practice-io .practice-import-btn:hover, .setlist-bar button:hover { border-color: var(--accent); color: var(--accent-text); }
.genre-filter button[aria-pressed="true"], .tag-filter button[aria-pressed="true"], .key-filter button[aria-pressed="true"], .practice-filter button[aria-pressed="true"], .setlist-bar button[aria-pressed="true"] {
  background: rgba(182, 130, 53, 0.16); border-color: var(--accent); color: var(--accent-text);
}
.genre-filter button .n, .tag-filter button .n, .key-filter button .n, .practice-filter button .n, .setlist-bar button .n { opacity: 0.7; font-weight: 400; }
.key-filter { margin-bottom: 12px; }
.practice-io { margin-bottom: 18px; }
.practice-io .practice-import-btn { display: inline-flex; align-items: center; }
.practice-io input[type="file"] { position: absolute; width: 1px; height: 1px; opacity: 0; overflow: hidden; }
.practice-replace {
  display: inline-flex; align-items: center; gap: 6px; font-size: 12.5px; color: var(--muted); cursor: pointer;
}
.practice-replace input { accent-color: var(--accent); }
#practice-io-status { flex: 1 1 100%; margin: 2px 2px 0; color: var(--muted); font-size: 13px; }
#practice-io-status.is-error { color: #9b3a2f; }
:root[data-theme="dark"] #practice-io-status.is-error { color: #e8a399; }
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) #practice-io-status.is-error { color: #e8a399; }
}
.setlist-panel {
  margin: 0 0 22px; padding: 12px 14px 8px; border: 1px solid var(--divider); border-radius: 10px; background: var(--surface);
}
.setlist-panel h2 {
  font-family: var(--font-heading); font-weight: 600; font-size: 20px; margin: 0;
}
.setlist-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 8px; flex-wrap: wrap; }
.setlist-actions { display: flex; flex-wrap: wrap; gap: 6px; }
.setlist-head button, .setlist-actions a, .setlist-shared button, .setlist-print-bar button, .setlist-print-bar a {
  font-family: var(--font-body); font-size: 12.5px; font-weight: 600; color: var(--muted);
  background: transparent; border: 1px solid var(--divider); border-radius: 999px; padding: 4px 12px; cursor: pointer;
  text-decoration: none; display: inline-flex; align-items: center;
}
.setlist-head button:hover, .setlist-actions a:hover, .setlist-shared button:hover, .setlist-print-bar button:hover, .setlist-print-bar a:hover { border-color: var(--accent); color: var(--accent-text); }
.setlist-shared {
  margin: 0 0 12px; padding: 10px 12px; border: 1px solid var(--accent); border-radius: 8px; background: rgba(182, 130, 53, 0.1);
}
.setlist-shared p { margin: 0 0 8px; color: var(--text); font-size: 14px; }
.setlist-shared-actions { display: flex; flex-wrap: wrap; gap: 6px; }
#setlist-copy-status, #setlist-print-status { color: var(--muted); font-size: 13px; margin: 6px 0 0; }
.setlist-print-bar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin: 0 0 18px; }
.setlist-print-song { margin: 0 0 28px; }
.setlist-print-song + .setlist-print-song { break-before: page; page-break-before: always; }
#setlist-list { list-style: none; margin: 0; padding: 0; }
#setlist-list li {
  display: flex; align-items: center; gap: 8px; padding: 8px 0; border-top: 1px solid var(--divider);
}
#setlist-list a { flex: 1; min-width: 0; color: var(--text); text-decoration: none; font-family: var(--font-heading); font-weight: 600; font-size: 17px; }
#setlist-list a:hover { color: var(--accent-text); }
.setlist-moves { display: flex; gap: 4px; flex: none; }
.setlist-moves button {
  width: 32px; height: 32px; border-radius: 6px; border: 1px solid var(--divider); background: var(--bg);
  color: var(--text); cursor: pointer; font-size: 14px;
}
.setlist-moves button:hover { border-color: var(--accent); color: var(--accent-text); }
.setlist-moves button:disabled { opacity: 0.35; cursor: default; }
#setlist-empty { color: var(--muted); font-size: 14px; margin: 8px 0 12px; }
.setlist-star, #setlist-toggle {
  flex: none; width: 38px; height: 38px; display: inline-flex; align-items: center; justify-content: center;
  background: transparent; border: 1px solid var(--divider); border-radius: 6px; color: var(--muted);
  cursor: pointer; font-size: 18px; line-height: 1;
}
.setlist-star { border: none; width: 36px; }
.setlist-star:hover, #setlist-toggle:hover { color: var(--accent-text); }
.setlist-star[aria-pressed="true"], #setlist-toggle[aria-pressed="true"] { color: var(--accent-text); }

.letter-group { scroll-margin-top: 130px; margin-bottom: 6px; }
.letter-group h2 {
  font-family: var(--font-heading); font-weight: 600; font-size: 15px; color: var(--accent-text);
  letter-spacing: 0.04em; margin: 22px 0 2px; padding-bottom: 4px; border-bottom: 1px solid var(--divider);
}

ul.song-list { list-style: none; margin: 0; padding: 0; }
.song-list li { display: flex; align-items: stretch; border-bottom: 1px solid var(--divider); }
.song-list li.hidden { display: none; }
.song-list a { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; padding: 13px 2px; text-decoration: none; color: var(--text); flex: 1; min-width: 0; }
.song-list a:hover .title { color: var(--accent-text); }
.song-list .title-wrap { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.song-list .title { font-family: var(--font-heading); font-weight: 600; font-size: 18px; }
.song-list .meta { display: flex; flex-wrap: wrap; gap: 8px; align-items: baseline; }
.song-list .genre, .song-list .key { color: var(--muted); font-size: 11.5px; text-transform: uppercase; letter-spacing: 0.04em; }
.song-list .key, .song-list .tag { color: var(--accent-text); }
.song-list .tag, .song-list .played { font-size: 11.5px; letter-spacing: 0.04em; }
.song-list .played { color: var(--muted); letter-spacing: 0.02em; white-space: nowrap; }
.song-list .practice-status-badge, .song-list .practice-notes-badge {
  font-size: 11.5px; letter-spacing: 0.04em; font-weight: 600;
}
.song-list .practice-status-badge[data-status="needs-work"] { color: #9b3a2f; }
.song-list .practice-status-badge[data-status="stage-ready"] { color: var(--accent-text); }
.song-list .practice-notes-badge { color: var(--muted); font-weight: 400; }
:root[data-theme="dark"] .song-list .practice-status-badge[data-status="needs-work"] { color: #e8a399; }
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) .song-list .practice-status-badge[data-status="needs-work"] { color: #e8a399; }
}
.song-list .artist { color: var(--muted); font-size: 13.5px; text-align: right; flex: none; max-width: 45%; }

h1.title { font-family: var(--font-heading); font-weight: 600; font-size: 32px; line-height: 1.2; letter-spacing: -0.01em; margin: 6px 0 0; }
h2.subtitle { font-family: var(--font-body); font-style: italic; font-weight: 400; font-size: 16px; color: var(--muted); margin: 4px 0 20px; }
/* Top margin must stay positive. A negative value pulled the pills up into the
   title line box (descenders sat on the chips). With a subtitle, this collapses
   with the subtitle's bottom margin to the larger of the two. */
.song-badges { margin: 18px 0 20px; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.genre-badge, .key-badge, .tag-badge, .played-badge, .tempo-badge {
  margin: 0; display: inline-block; font-family: var(--font-body); font-size: 11.5px;
  font-weight: 600; text-transform: uppercase; letter-spacing: 0.05em; color: var(--accent-text);
  background: rgba(182, 130, 53, 0.14); border-radius: 999px; padding: 4px 12px;
}
.tag-badge, .played-badge { text-transform: none; letter-spacing: 0.03em; }
.key-badge, .played-badge, .tempo-badge { background: transparent; border: 1px solid var(--divider); }
.spotify-link { margin: -10px 0 20px; display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.spotify-link a {
  display: inline-flex; align-items: center; gap: 6px; font-family: var(--font-heading);
  font-weight: 600; font-size: 14px; text-decoration: none; color: var(--accent-text);
  border: 1px solid var(--divider); border-radius: 999px; padding: 5px 12px 5px 10px;
}
.spotify-link a:hover { border-color: var(--accent); }
.spotify-link svg { width: 14px; height: 14px; flex: none; fill: currentColor; }
.spotify-play-btn {
  font-family: var(--font-heading); font-weight: 600; font-size: 14px; color: var(--muted);
  background: none; border: 1px solid var(--divider); border-radius: 999px; padding: 5px 12px;
  cursor: pointer;
}
.spotify-play-btn:hover { border-color: var(--accent); color: var(--accent-text); }
.capo-fret-pill {
  display: inline-flex; align-items: center; gap: 6px; font-family: var(--font-heading);
  font-weight: 600; font-size: 14px; color: var(--muted);
  border: 1px solid var(--divider); border-radius: 999px; padding: 5px 12px;
}
#capo-fret-value { color: var(--accent-text); }
.spotify-embed:not([hidden]) { margin: -10px 0 20px; }
.spotify-embed iframe { display: block; }
.song-divider { height: 1px; border: 0; background: var(--divider); margin: 0 0 22px; }

.practice-panel {
  margin: 0 0 20px; padding: 12px 14px 10px; border: 1px solid var(--divider); border-radius: 10px; background: var(--surface);
}
.practice-status { display: flex; flex-wrap: wrap; gap: 6px; margin: 0 0 10px; }
.practice-status button {
  font-family: var(--font-body); font-size: 12.5px; font-weight: 600; color: var(--muted);
  background: var(--bg); border: 1px solid var(--divider); border-radius: 999px;
  padding: 5px 12px; cursor: pointer;
}
.practice-status button:hover { border-color: var(--accent); color: var(--accent-text); }
.practice-status button[aria-pressed="true"] {
  background: rgba(182, 130, 53, 0.16); border-color: var(--accent); color: var(--accent-text);
}
.practice-notes { margin: 0; }
.practice-notes summary {
  display: flex; align-items: center; gap: 8px; cursor: pointer; list-style: none;
  font-family: var(--font-heading); font-weight: 600; font-size: 16px; color: var(--text);
}
.practice-notes summary::-webkit-details-marker { display: none; }
.practice-notes summary::before {
  content: ""; width: 0.45em; height: 0.45em; border-right: 2px solid var(--muted); border-bottom: 2px solid var(--muted);
  transform: rotate(-45deg); flex: none; margin-top: -2px;
}
.practice-notes[open] summary::before { transform: rotate(45deg); margin-top: -4px; }
.practice-notes.has-notes summary { color: var(--accent-text); }
.practice-notes-cue {
  font-family: var(--font-body); font-size: 11.5px; font-weight: 600; letter-spacing: 0.04em;
  color: var(--accent-text); background: rgba(182, 130, 53, 0.14); border-radius: 999px; padding: 2px 8px;
}
#practice-notes-input {
  display: block; width: 100%; box-sizing: border-box; margin: 10px 0 6px; padding: 10px 12px;
  font: inherit; font-size: 15px; line-height: 1.5; color: var(--text); background: var(--bg);
  border: 1px solid var(--divider); border-radius: 8px; resize: vertical; min-height: 5.5em;
}
#practice-notes-input:focus-visible { border-color: var(--accent); outline-offset: 0; }
#practice-notes-input::placeholder { color: var(--muted); }
.practice-notes-hint { margin: 0; color: var(--muted); font-size: 12.5px; }
.visually-hidden {
  position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden;
  clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0;
}

.chord-diagrams { display: flex; flex-wrap: wrap; gap: 14px; margin: 0 0 6px; }
.chord-diagrams-note { display: none; color: var(--muted); font-size: 12px; font-style: italic; margin: 0 0 22px; }
.chord-diagrams-note.is-visible { display: block; }
.chord-diagram-card {
  display: flex; flex-direction: column; align-items: center; gap: 4px; width: 62px;
  padding: 8px 4px 6px; border: 1px solid var(--divider); border-radius: 6px; background: var(--surface);
}
.chord-diagram-card.is-missing { opacity: 0.78; }
.chord-diagram-card .chord-diagram-name { font-family: var(--font-heading); font-weight: 600; font-size: 13px; color: var(--accent-text); }
.chord-diagram-missing {
  display: flex; align-items: center; justify-content: center; width: 54px; height: 72px;
  border: 1px dashed var(--divider); border-radius: 4px; color: var(--muted);
  font-family: var(--font-body); font-size: 11px; text-align: center; line-height: 1.2; padding: 4px;
}
svg.chord-diagram { display: block; width: 54px; height: auto; overflow: visible; }
.chord-diagram-compound { display: flex; gap: 4px; }
.chord-diagram-card:has(.chord-diagram-compound) { width: auto; flex-direction: row; align-items: flex-end; }
.chord-diagram-compound svg.chord-diagram { width: 48px; }
.chord-diagram-string { stroke: var(--muted); stroke-width: 1; }
.chord-diagram-fret { stroke: var(--divider); stroke-width: 1; }
.chord-diagram-nut { stroke: var(--text); stroke-width: 3; }
.chord-diagram-barre { fill: var(--accent); opacity: 0.28; }
.chord-diagram-dot { fill: var(--accent-text); }
.chord-diagram-finger { fill: var(--surface); font-size: 8px; font-family: var(--font-body); }
.chord-diagram-mark { stroke: var(--muted); stroke-width: 1.4; fill: none; }
.chord-diagram-basefret { fill: var(--muted); font-size: 8px; font-family: var(--font-body); }

.chord-sheet {
  font-size: calc(17px * var(--song-font-scale, 1)); line-height: 1.9;
  overflow-x: auto; max-width: 100%; -webkit-overflow-scrolling: touch;
  scrollbar-width: thin; scrollbar-color: var(--accent) transparent;
}
.chord-sheet::-webkit-scrollbar { height: 8px; }
.chord-sheet::-webkit-scrollbar-thumb { background: rgba(182, 130, 53, 0.75); border-radius: 999px; }
.chord-sheet::-webkit-scrollbar-track { background: transparent; }
.chord-sheet .paragraph { margin-bottom: 22px; }
.chord-sheet .paragraph.chorus { padding: 2px 0 2px 14px; border-left: 2px solid var(--divider); }
.chord-sheet .paragraph.bridge {
  padding: 8px 12px 6px 14px; border-left: 3px solid var(--accent);
  background: rgba(182, 130, 53, 0.1); border-radius: 0 8px 8px 0;
}
.chord-sheet .row { display: flex; flex-wrap: nowrap; width: max-content; min-width: 100%; }
/* {c:} notes sit in .row, and lyric rows stay max-content so chords line up
   over the words. That same sizing keeps a long comment on one line and
   pushes it past the sheet, where body overflow-x:hidden clips the rest.
   Comment rows stay inside the sheet and wrap; lyric-only rows are unchanged. */
.chord-sheet .row:has(.comment) {
  width: 100%; max-width: 100%; min-width: 0; flex-wrap: wrap;
}
/* Tab plates replace {c:} placeholders, so they sit in a .row that would
   otherwise size to max-content and push the ASCII staff past the sheet. */
.chord-sheet .row:has(.tab) {
  width: 100%; max-width: 100%; min-width: 0; flex-wrap: wrap;
}
.chord-sheet .row:has(.tab) > .comment,
.chord-sheet .row:has(.tab) > .tab { flex: 1 1 100%; max-width: 100%; min-width: 0; }
.chord-sheet .column { display: flex; flex-direction: column; padding-right: 0.35em; }
.chord-sheet .chord { font-family: var(--font-heading); font-weight: 600; font-size: 0.88em; color: var(--accent-text); min-height: 1.3em; }
.chord-sheet .chord.has-diagram {
  position: relative; cursor: pointer; text-decoration: underline dotted; text-underline-offset: 3px;
  text-decoration-color: var(--divider);
}
.chord-sheet .chord-tooltip {
  display: none; position: fixed; z-index: 30; left: 0; top: 0; pointer-events: none;
  background: var(--surface); border: 1px solid var(--divider); border-radius: 8px; padding: 8px 6px 6px;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.18); white-space: normal;
}
/* Visibility is the tooltip-open class only. Hover and focus selectors must not
   show these: on touch-capable Edge a tap sticks the hover state, and a fixed
   diagram then stays pinned to the viewport after the pointer has moved on. */
.chord-sheet .chord.has-diagram.tooltip-open > .chord-tooltip { display: block; }
.chord-sheet .lyrics { white-space: pre; }
.chord-sheet .comment {
  display: block; font-style: italic; color: var(--muted); font-size: 0.85em; margin: 10px 0; padding: 6px 10px;
  border-left: 2px solid var(--divider); white-space: normal; overflow-wrap: anywhere; word-wrap: break-word;
  max-width: min(100%, 42rem); min-width: 0; flex: 1 1 auto; overflow: visible;
}
.chord-sheet .row:has(> .column) > .comment { flex: 1 1 100%; }
.chord-sheet .comment a.arrangement-link { font-style: normal; font-weight: 600; }

.chord-sheet .tab { display: block; margin: 4px 0 22px; width: 100%; max-width: 100%; min-width: 0; }
.chord-sheet .tab-label { display: block; font-family: var(--font-heading); font-weight: 600; font-size: 12px; letter-spacing: 0.08em; text-transform: uppercase; color: var(--accent-text); margin: 0 0 6px; }
.chord-sheet .tab-block {
  display: block; margin: 0; overflow-x: auto; -webkit-overflow-scrolling: touch;
  max-width: 100%; width: 100%; box-sizing: border-box; padding: 14px 16px;
  border: 1px solid var(--divider); border-radius: 4px; background: var(--surface); color: var(--text);
  font-family: ui-monospace, "SF Mono", "Cascadia Mono", Menlo, Consolas, monospace;
  font-size: 13.5px; line-height: 1.6; white-space: pre; -webkit-font-smoothing: auto;
}
@media (max-width: 768px) {
  .chord-sheet .tab-block { font-size: 12px; line-height: 1.55; }
}

.song-nav { display: flex; justify-content: space-between; gap: 12px; margin-top: 32px; padding-top: 16px; border-top: 1px solid var(--divider); }
.song-nav a { display: flex; flex-direction: column; text-decoration: none; color: var(--text); max-width: 46%; }
.song-nav .next { margin-left: auto; text-align: right; align-items: flex-end; }
.song-nav .dir { font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); }
.song-nav .nav-title { font-family: var(--font-heading); font-weight: 600; font-size: 15px; }
.song-nav a:hover .nav-title { color: var(--accent-text); }

main.has-autoscroll { padding-bottom: 104px; }
main.has-transpose { padding-bottom: 104px; }
.song-control-bars {
  position: fixed; left: 50%; bottom: 18px; transform: translateX(-50%); z-index: 15;
  display: flex; align-items: center; max-width: calc(100vw - 24px);
  overflow-x: auto; scrollbar-width: none; -ms-overflow-style: none;
}
.song-control-bars::-webkit-scrollbar { display: none; }
.song-control-bar {
  display: flex; flex-wrap: nowrap; flex: none; align-items: center; gap: 12px; background: var(--surface);
  border: 1px solid var(--divider); border-radius: 999px; padding: 8px 16px 8px 8px;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.18); white-space: nowrap;
}
.control-divider { flex: none; width: 1px; align-self: stretch; margin: 2px 0; background: var(--divider); }
#autoscroll-toggle {
  flex: none; width: 36px; height: 36px; display: inline-flex; align-items: center; justify-content: center;
  background: var(--accent); color: #fff; border: none; border-radius: 50%; cursor: pointer;
}
#autoscroll-toggle:hover { opacity: 0.88; }
#autoscroll-toggle svg { width: 16px; height: 16px; }
.autoscroll-speed { display: flex; align-items: center; gap: 8px; }
#autoscroll-speed-range { width: 88px; accent-color: var(--accent); }
#autoscroll-speed-label { font-family: var(--font-heading); font-weight: 600; font-size: 13px; color: var(--muted); min-width: 24px; }

#transpose-down, #transpose-up, #transpose-reset, #nashville-toggle, #font-smaller, #font-larger, #wake-lock-toggle,
#metronome-toggle, #metronome-slower, #metronome-faster, #metronome-tap, #metronome-accent {
  flex: none; min-width: 32px; height: 32px; padding: 0 8px; display: inline-flex;
  align-items: center; justify-content: center; background: var(--accent); color: #fff;
  border: none; border-radius: 999px; font-family: var(--font-heading); font-weight: 600;
  font-size: 15px; cursor: pointer;
}
#transpose-down:hover, #transpose-up:hover, #transpose-reset:hover, #nashville-toggle:hover,
#font-smaller:hover, #font-larger:hover, #wake-lock-toggle:hover,
#metronome-toggle:hover, #metronome-slower:hover, #metronome-faster:hover,
#metronome-tap:hover, #metronome-accent:hover { opacity: 0.88; }
#transpose-down:disabled, #transpose-up:disabled, #nashville-toggle:disabled, #wake-lock-toggle:disabled { opacity: 0.4; cursor: default; }
#nashville-toggle {
  background: transparent; color: var(--muted); border: 1px solid var(--divider); font-size: 12px; padding: 0 10px;
}
#nashville-toggle[aria-pressed="true"] {
  background: rgba(182, 130, 53, 0.16); border-color: var(--accent); color: var(--accent-text);
}
#performance-toggle, #columns-toggle {
  flex: none; min-width: 32px; height: 32px; padding: 0 10px; display: inline-flex;
  align-items: center; justify-content: center; background: transparent; color: var(--muted);
  border: 1px solid var(--divider); border-radius: 999px; font-family: var(--font-heading);
  font-weight: 600; font-size: 12px; cursor: pointer;
}
#performance-toggle:hover, #columns-toggle:hover { border-color: var(--accent); color: var(--accent-text); }
#performance-toggle[aria-pressed="true"], #columns-toggle[aria-pressed="true"] {
  background: rgba(182, 130, 53, 0.16); border-color: var(--accent); color: var(--accent-text);
}
.view-bar { display: flex; flex: none; align-items: center; gap: 8px; }
html.performance-mode .chord-sheet .tab,
html.performance-mode .chord-sheet .comment-note,
html.performance-mode .practice-panel,
html.performance-mode .spotify-link,
html.performance-mode .spotify-embed,
html.performance-mode .chord-diagrams,
html.performance-mode .chord-diagrams-note,
html.performance-mode .song-nav,
html.performance-mode .genre-badge,
html.performance-mode .tag-badge,
html.performance-mode .played-badge,
html.performance-mode .tempo-badge {
  display: none !important;
}
html.performance-mode .song-badges:not(:has(.key-badge)) { display: none; }
@media (min-width: 768px) {
  html.columns-2 body[data-slug] main {
    width: min(100%, 76rem);
    max-width: min(100%, 76rem);
  }
  html.columns-2 .chord-sheet {
    column-count: 2;
    column-gap: 28px;
    overflow-x: hidden;
    font-size: calc(15px * var(--song-font-scale, 1));
  }
  html.columns-2 .chord-sheet .paragraph,
  html.columns-2 .chord-sheet .row,
  html.columns-2 .chord-sheet .tab {
    break-inside: avoid;
    page-break-inside: avoid;
  }
  html.columns-2 .chord-sheet .row {
    width: 100%;
    min-width: 0;
    max-width: 100%;
    flex-wrap: wrap;
  }
  html.columns-2 .chord-sheet .column {
    min-width: 0;
    max-width: 100%;
  }
  html.columns-2 .chord-sheet .lyrics {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
}
#transpose-reset { background: transparent; color: var(--muted); border: 1px solid var(--divider); font-size: 12px; padding: 0 10px; }
#font-smaller, #font-larger { background: transparent; color: var(--text); border: 1px solid var(--divider); font-size: 14px; padding: 0 10px; }
#wake-lock-toggle, #metronome-toggle, #metronome-tap, #metronome-accent {
  background: transparent; color: var(--muted); border: 1px solid var(--divider); font-size: 12px; padding: 0 12px;
}
#wake-lock-toggle[aria-pressed="true"], #metronome-toggle[aria-pressed="true"], #metronome-accent[aria-pressed="true"] {
  background: rgba(182, 130, 53, 0.16); border-color: var(--accent); color: var(--accent-text);
}
#metronome-slower, #metronome-faster {
  background: transparent; color: var(--text); border: 1px solid var(--divider); font-size: 14px; padding: 0 10px;
}
#metronome-bpm {
  width: 46px; height: 32px; padding: 0 4px; border: 1px solid var(--divider); border-radius: 999px;
  background: var(--bg); color: var(--text); font-family: var(--font-heading); font-weight: 600;
  font-size: 14px; text-align: center; -moz-appearance: textfield;
}
#metronome-bpm::-webkit-outer-spin-button, #metronome-bpm::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
.metronome-pulse {
  flex: none; width: 10px; height: 10px; border-radius: 50%; background: var(--divider);
  box-shadow: 0 0 0 0 rgba(182, 130, 53, 0);
}
.metronome-pulse.is-beat { background: var(--accent); }
.metronome-pulse.is-accent { background: var(--accent-text); box-shadow: 0 0 0 4px rgba(182, 130, 53, 0.22); }
#transpose-readout { font-family: var(--font-heading); font-weight: 600; font-size: 14px; color: var(--muted); min-width: 26px; text-align: center; }
.font-size-bar, .transpose-bar, .autoscroll-bar, .metronome-bar, .view-bar { display: flex; flex: none; align-items: center; gap: 8px; }
.spotify-link:not(:has(a)):not(:has(.capo-fret-pill:not([hidden]))) { display: none; }

@media (max-width: 420px) {
  main { padding: 18px 14px 56px; }
  body[data-slug] main { padding: 18px 14px 56px; }
  h1.page-title { font-size: 28px; }
  h1.title { font-size: 27px; }
  .song-list .artist { max-width: 38%; }
  .song-control-bars { bottom: 12px; }
  .song-control-bar { padding: 6px 12px 6px 6px; gap: 8px; }
  .autoscroll-bar, .transpose-bar, .font-size-bar, .metronome-bar, .view-bar { gap: 6px; }
  #nashville-toggle, #performance-toggle, #columns-toggle, #wake-lock-toggle, #metronome-toggle, #metronome-tap, #metronome-accent { padding: 0 8px; }
  #metronome-bpm { width: 42px; }
  #autoscroll-speed-range { width: 68px; }
  .chord-sheet .tab-block { font-size: 11px; padding: 10px 12px; }
}

@media print {
  .site-header, .search-wrap, .az-jump, .genre-filter, .tag-filter, .key-filter, .practice-filter, .practice-io, .setlist-bar, .setlist-panel, .setlist-star, .setlist-shared, .setlist-print-bar, .practice-panel, .song-nav, .spotify-link, .song-control-bars, .metronome-bar, #wake-lock-toggle { display: none !important; }
  .setlist-print-song + .setlist-print-song { break-before: page; page-break-before: always; }
  .song-list .practice-status-badge, .song-list .practice-notes-badge { display: none !important; }
  .chord-sheet { overflow: visible; }
  body { background: #fff; color: #000; font-size: 12pt; }
  a { color: #000; text-decoration: none; }
  main, body[data-slug] main { max-width: 100%; width: 100%; margin: 0; padding: 0; }
  h1.title { font-size: 22pt; }
  h2.subtitle { color: #333; }
  .genre-badge, .tag-badge, .played-badge { display: none; }
  .song-divider { background: #999; }
  .chord-sheet .chord { color: #000; }
  .chord-sheet .comment { border-left-color: #999; color: #333; white-space: normal; overflow-wrap: anywhere; max-width: 100%; }
  .chord-sheet .tab-block {
    border-color: #999; background: #fff; -webkit-print-color-adjust: exact;
    max-width: 100%; overflow-x: auto; font-size: 9pt;
  }
  .chord-sheet .chord-tooltip { display: none !important; }
  .chord-diagrams, .chord-diagram-card { opacity: 1; }
  .chord-diagrams-note.is-visible { display: block; }
  html.columns-2 .chord-sheet { column-count: 1; }
  html.performance-mode .chord-diagrams, html.performance-mode .chord-diagrams-note { display: none !important; }
  .offline-indicator { display: none !important; }
  @page { margin: 1.2cm; }
}
.offline-indicator {
  position: fixed; right: 14px; bottom: 78px; z-index: 25;
  font-family: var(--font-heading); font-weight: 600; font-size: 12px; letter-spacing: 0.04em;
  color: var(--accent-text); background: var(--surface); border: 1px solid var(--accent);
  border-radius: 999px; padding: 5px 10px; box-shadow: 0 4px 14px rgba(0, 0, 0, 0.12);
}
`;

const FAVICON_SVG = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'>
<rect width='64' height='64' rx='14' fill='#b68235'/>
<ellipse cx='24' cy='46' rx='8' ry='6' transform='rotate(-15 24 46)' fill='#fdf8f0'/>
<rect x='30' y='14' width='4' height='34' fill='#fdf8f0'/>
<path d='M34 14 Q48 18 46 30 Q44 24 34 24 Z' fill='#fdf8f0'/>
</svg>`;
const FAVICON_HREF = `data:image/svg+xml,${encodeURIComponent(FAVICON_SVG)}`;

const THEME_TOGGLE_ICONS = {
  sun: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/></svg>',
  moon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z"/></svg>',
};

const SCROLL_TOP_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg>';

// Shown only once the page has been scrolled down a bit, on every page (index
// and song pages alike) - clicking smooth-scrolls back to the top instead of
// making the reader hunt for the browser's own "scroll to top" affordance.
const SCROLL_TOP_SCRIPT = `<script>
(function () {
  var btn = document.getElementById('scroll-top');
  if (!btn) return;
  function update() {
    btn.classList.toggle('visible', window.scrollY > 400);
  }
  window.addEventListener('scroll', update, { passive: true });
  update();
  btn.addEventListener('click', function () {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
})();
</script>`;

const SEARCH_SCRIPT = `<script>
(function () {
  var input = document.getElementById('song-search');
  var items = Array.prototype.slice.call(document.querySelectorAll('#song-list li'));
  var groups = Array.prototype.slice.call(document.querySelectorAll('.letter-group'));
  var genreButtons = Array.prototype.slice.call(document.querySelectorAll('.genre-filter button'));
  var tagButtons = Array.prototype.slice.call(document.querySelectorAll('.tag-filter button'));
  var keyButtons = Array.prototype.slice.call(document.querySelectorAll('.key-filter button'));
  var countEl = document.getElementById('song-count');
  var noResultsEl = document.getElementById('no-results');
  var total = items.length;
  var activeGenre = null;
  var activeTag = null;
  var activeKey = null;
  function hasTag(attr, tag) {
    if (!tag) return true;
    if (!attr) return false;
    return attr.split(',').indexOf(tag) !== -1;
  }
  function matchesPractice(li) {
    var practice = document.body.getAttribute('data-practice-filter') || 'all';
    if (!practice || practice === 'all') return true;
    if (practice === 'needs-work') return li.dataset.practice === 'needs-work';
    if (practice === 'stage-ready') return li.dataset.practice === 'stage-ready';
    if (practice === 'has-notes') return li.dataset.notes === '1';
    if (practice === 'unmarked') return !li.dataset.practice;
    return true;
  }
  function filter() {
    var q = input.value.trim().toLowerCase();
    var visible = 0;
    items.forEach(function (li) {
      var tags = (li.dataset.tags || '').toLowerCase();
      var played = (li.dataset.played || '').toLowerCase();
      var matchesText = !q || li.dataset.title.indexOf(q) !== -1 || li.dataset.artist.indexOf(q) !== -1 || tags.indexOf(q) !== -1 || played.indexOf(q) !== -1;
      var matchesGenre = !activeGenre || li.dataset.genre === activeGenre;
      var matchesTag = hasTag(li.dataset.tags, activeTag);
      var matchesKey = !activeKey || li.dataset.key === activeKey;
      var match = matchesText && matchesGenre && matchesTag && matchesKey && matchesPractice(li);
      li.classList.toggle('hidden', !match);
      if (match) visible++;
    });
    groups.forEach(function (g) {
      var anyVisible = g.querySelector('li:not(.hidden)');
      g.style.display = anyVisible ? '' : 'none';
    });
    var practice = document.body.getAttribute('data-practice-filter') || 'all';
    var filtering = !!(q || activeGenre || activeTag || activeKey || (practice && practice !== 'all'));
    countEl.textContent = filtering ? (visible + ' of ' + total + ' songs.') : (total + ' songs.');
    if (visible === 0) {
      noResultsEl.textContent = 'No songs match your search.';
      noResultsEl.style.display = 'block';
    } else {
      noResultsEl.style.display = 'none';
    }
  }
  window.leadSheetsApplySongFilter = filter;
  input.addEventListener('input', filter);
  genreButtons.forEach(function (btn) {
    btn.addEventListener('click', function () {
      var g = btn.dataset.genre;
      activeGenre = activeGenre === g ? null : g;
      genreButtons.forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.genre === activeGenre)); });
      filter();
    });
  });
  tagButtons.forEach(function (btn) {
    btn.addEventListener('click', function () {
      var t = btn.dataset.tag;
      activeTag = activeTag === t ? null : t;
      tagButtons.forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.tag === activeTag)); });
      filter();
    });
  });
  keyButtons.forEach(function (btn) {
    btn.addEventListener('click', function () {
      var k = btn.dataset.key;
      activeKey = activeKey === k ? null : k;
      keyButtons.forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.key === activeKey)); });
      filter();
    });
  });
})();
</script>`;

// One diagram at a time. The class is the only thing that shows a tooltip.
// Inline display and hover or focus selectors are not used, because a
// touch-capable browser can stick those and leave several fixed popups up.
function installChordTooltips(doc, win) {
  var bound = [];
  var active = null;
  var mode = null;
  var lastPointerType = 'mouse';
  var suppressHover = false;
  var gestureOnActive = false;

  function fineHover() {
    return !!(win.matchMedia && win.matchMedia('(hover: hover) and (pointer: fine)').matches);
  }

  function place(el) {
    var tip = el.querySelector('.chord-tooltip');
    if (!tip) return;
    var rect = el.getBoundingClientRect();
    var tipRect = tip.getBoundingClientRect();
    var width = tipRect.width || 0;
    var left = rect.left + (rect.width / 2) - (width / 2);
    var maxLeft = (win.innerWidth || 0) - width - 8;
    if (left < 8) left = 8;
    if (width && left > maxLeft) left = maxLeft < 8 ? 8 : maxLeft;
    var top = rect.top - tipRect.height - 8;
    if (top < 8) top = rect.bottom + 8;
    tip.style.left = left + 'px';
    tip.style.top = top + 'px';
  }

  function closeAll() {
    if (!active) return;
    active.classList.remove('tooltip-open');
    active = null;
    mode = null;
  }

  function open(el, nextMode) {
    if (!el || !el.classList.contains('has-diagram')) return;
    if (active && active !== el) active.classList.remove('tooltip-open');
    if (active === el && mode === 'pinned' && nextMode !== 'pinned') {
      place(el);
      return;
    }
    active = el;
    mode = nextMode;
    el.classList.add('tooltip-open');
    place(el);
  }

  function notePointer(e) {
    if (e && e.pointerType) lastPointerType = e.pointerType;
  }

  function hoverAllowed(e) {
    if (suppressHover || !fineHover()) return false;
    var type = (e && e.pointerType) || lastPointerType;
    return type !== 'touch';
  }

  function dismissFromPointerTravel() {
    suppressHover = true;
    closeAll();
  }

  function bindChord(el) {
    if (!el || bound.indexOf(el) !== -1) return;
    bound.push(el);
    el.addEventListener('pointerenter', function (e) {
      notePointer(e);
      if (!hoverAllowed(e)) return;
      open(el, 'hover');
    });
    el.addEventListener('mouseenter', function () {
      if (!hoverAllowed({ pointerType: lastPointerType })) return;
      open(el, 'hover');
    });
    function leaveIfHover() {
      if (active === el && mode === 'hover') closeAll();
    }
    el.addEventListener('pointerleave', leaveIfHover);
    el.addEventListener('mouseleave', leaveIfHover);
    el.addEventListener('focus', function () {
      if (active === el) return;
      open(el, 'focus');
    });
    el.addEventListener('blur', function () {
      if (active === el && mode === 'focus') closeAll();
    });
    el.addEventListener('click', function (e) {
      if (e && e.stopPropagation) e.stopPropagation();
      if (active === el && mode === 'pinned') closeAll();
      else open(el, 'pinned');
    });
  }

  function refreshChordTooltips() {
    var chords = Array.prototype.slice.call(doc.querySelectorAll('.chord.has-diagram'));
    chords.forEach(bindChord);
    if (active && !active.classList.contains('has-diagram')) closeAll();
  }

  refreshChordTooltips();
  win.refreshChordTooltips = refreshChordTooltips;
  win.closeChordTooltips = closeAll;

  function outside(e) {
    if (!active) return;
    var target = e && e.target;
    if (target && active.contains && active.contains(target)) return;
    closeAll();
  }
  doc.addEventListener('pointerdown', function (e) {
    notePointer(e);
    outside(e);
  }, true);
  doc.addEventListener('click', outside);
  doc.addEventListener('touchstart', function (e) {
    var target = e && e.target;
    gestureOnActive = !!(active && target && active.contains && active.contains(target));
  }, { capture: true, passive: true });

  win.addEventListener('scroll', dismissFromPointerTravel, { capture: true, passive: true });
  doc.addEventListener('scroll', dismissFromPointerTravel, { capture: true, passive: true });
  win.addEventListener('wheel', dismissFromPointerTravel, { capture: true, passive: true });
  win.addEventListener('touchmove', function () {
    if (gestureOnActive) return;
    dismissFromPointerTravel();
  }, { capture: true, passive: true });
  win.addEventListener('blur', closeAll);
  win.addEventListener('resize', closeAll);
  doc.addEventListener('visibilitychange', function () {
    if (doc.hidden || doc.visibilityState === 'hidden') closeAll();
  });
  doc.addEventListener('keydown', function (e) {
    if (!e || (e.key !== 'Escape' && e.key !== 'Esc')) return;
    var el = active;
    closeAll();
    if (el && el.blur) el.blur();
  });
  // A scroll that slides lyrics under a still pointer must not immediately
  // re-open a diagram. The next real pointer movement (non-zero movement)
  // arms hover again. movementX/Y are absent on some synthetic events; those
  // still count as a deliberate move.
  win.addEventListener('pointermove', function (e) {
    if (!e || e.pointerType === 'touch') return;
    if (e.movementX === 0 && e.movementY === 0) return;
    suppressHover = false;
  }, { passive: true });
}

const CHORD_TOOLTIP_SCRIPT = `<script>
${installChordTooltips.toString()}
installChordTooltips(document, window);
</script>`;

// The Spotify player iframe isn't inserted until the button is clicked, so
// song pages don't pay for a third-party embed load until someone asks for it.
const SPOTIFY_EMBED_SCRIPT = `<script>
(function () {
  var btn = document.querySelector('.spotify-play-btn');
  if (!btn) return;
  btn.addEventListener('click', function () {
    var container = btn.parentElement.nextElementSibling;
    var iframe = document.createElement('iframe');
    iframe.src = 'https://open.spotify.com/embed/track/' + btn.dataset.trackId + '?utm_source=generator';
    iframe.width = '100%';
    iframe.height = '152';
    iframe.frameBorder = '0';
    iframe.allow = 'autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture';
    iframe.loading = 'lazy';
    container.appendChild(iframe);
    container.hidden = false;
    btn.hidden = true;
  });
})();
</script>`;

const AUTOSCROLL_ICONS = {
  play: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg>',
};

// Scrolls the page at a steady rate via requestAnimationFrame (frame-rate independent,
// unlike a setInterval + fixed-pixel step). Speed is a 1-10 dial persisted in
// localStorage; any manual wheel/touch scroll outside the control bar cancels playback,
// since at that point the reader has taken over.
const AUTOSCROLL_SCRIPT = `<script>
(function () {
  var bar = document.querySelector('.autoscroll-bar');
  if (!bar) return;
  var toggleBtn = document.getElementById('autoscroll-toggle');
  var range = document.getElementById('autoscroll-speed-range');
  var speedLabel = document.getElementById('autoscroll-speed-label');
  var ICONS = ${JSON.stringify(AUTOSCROLL_ICONS)};
  var PX_PER_SEC_PER_UNIT = 7;
  var scrolling = false;
  var rafId = null;
  var lastTime = null;
  var pxRemainder = 0;
  var stored = parseFloat(localStorage.getItem('autoscroll-speed'));
  var speed = isNaN(stored) ? 3 : Math.min(10, Math.max(1, stored));

  range.value = String(speed);
  speedLabel.textContent = speed + '×';
  toggleBtn.innerHTML = ICONS.play;

  function atBottom() {
    return window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 1;
  }

  function step(timestamp) {
    if (!scrolling) return;
    if (lastTime != null) {
      var dt = (timestamp - lastTime) / 1000;
      pxRemainder += speed * PX_PER_SEC_PER_UNIT * dt;
      var delta = Math.floor(pxRemainder);
      if (delta > 0) {
        window.scrollBy(0, delta);
        pxRemainder -= delta;
      }
      if (atBottom()) {
        stop();
        return;
      }
    }
    lastTime = timestamp;
    rafId = requestAnimationFrame(step);
  }

  function start() {
    if (atBottom()) return;
    scrolling = true;
    lastTime = null;
    pxRemainder = 0;
    toggleBtn.innerHTML = ICONS.pause;
    toggleBtn.setAttribute('aria-label', 'Pause auto-scroll');
    rafId = requestAnimationFrame(step);
  }

  function stop() {
    scrolling = false;
    if (rafId != null) cancelAnimationFrame(rafId);
    rafId = null;
    toggleBtn.innerHTML = ICONS.play;
    toggleBtn.setAttribute('aria-label', 'Start auto-scroll');
  }

  toggleBtn.addEventListener('click', function () {
    if (scrolling) stop(); else start();
  });

  range.addEventListener('input', function () {
    speed = parseFloat(range.value);
    localStorage.setItem('autoscroll-speed', String(speed));
    speedLabel.textContent = speed + '×';
  });

  ['wheel', 'touchstart'].forEach(function (evt) {
    window.addEventListener(evt, function (e) {
      if (scrolling && !bar.contains(e.target)) stop();
    }, { passive: true });
  });

  document.addEventListener('visibilitychange', function () {
    if (document.hidden && scrolling) stop();
  });
})();
</script>`;

// Positive capo fret for a downward transpose only. -1 → 1, -2 → 2, and the
// fret wraps modulo 12 (so -12 is the same sounding pitch and shows nothing).
// Upward transposes do not get a capo — a capo cannot lower the sounding pitch
// of the shapes on the page — and the fret is never negative.
function capoFretForOffset(offset) {
  const n = Number(offset);
  if (!Number.isFinite(n) || n >= 0) return null;
  const fret = (((-n) % 12) + 12) % 12;
  return fret === 0 ? null : fret;
}

// Transposes displayed chord names client-side from each .chord div's
// data-chord (the untransposed original — always re-parsed from there, never
// from already-mutated text, so repeated +/- clicks never compound rounding
// or parsing error). The offset is remembered per song in localStorage; Reset
// returns it to 0 and clears that memory. Chords this can't parse are left
// exactly as rendered. Diagram cards and inline tooltips are re-resolved from
// the shared catalog in chord-diagram-runtime.js so they stay accurate at
// every transpose step. Offset 0 restores the original baked-in diagrams,
// including any custom {define:} voicings from that song.
const NASHVILLE_KEY = 'lead-sheets-nashville';

const TRANSPOSE_SCRIPT = `<script>
${capoFretForOffset.toString()}
${transposeDisplayChordName.toString()}
${parseSongKey.toString()}
${transposeSongKey.toString()}
(function () {
  var bar = document.querySelector('.transpose-bar');
  if (!bar) return;
  var chordEls = Array.prototype.slice.call(document.querySelectorAll('.chord[data-chord]'));
  var downBtn = document.getElementById('transpose-down');
  var upBtn = document.getElementById('transpose-up');
  var resetBtn = document.getElementById('transpose-reset');
  var readout = document.getElementById('transpose-readout');
  var capoFretValue = document.getElementById('capo-fret-value');
  var capoPill = document.getElementById('capo-fret-pill');
  var MIN_OFFSET = -11, MAX_OFFSET = 11;
  var slug = document.body.getAttribute('data-slug') || '';
  var storageKey = slug ? ('lead-sheets-transpose:' + slug) : '';
  var storedOffset = storageKey ? parseInt(localStorage.getItem(storageKey), 10) : 0;
  var offset = 0;
  if (!isNaN(storedOffset)) offset = Math.max(MIN_OFFSET, Math.min(MAX_OFFSET, storedOffset));
  var originalStrip = document.querySelector('.chord-diagrams');
  var originalNote = document.querySelector('.chord-diagrams-note');
  var originalStripHtml = originalStrip ? originalStrip.outerHTML : '';
  var originalNoteHtml = originalNote ? originalNote.outerHTML : '';
  var originalHadStrip = !!originalStrip;
  var originalChordState = chordEls.map(function (el) {
    var tip = el.querySelector('.chord-tooltip');
    return {
      hasDiagram: el.classList.contains('has-diagram'),
      tabindex: el.getAttribute('tabindex'),
      tipHtml: tip ? tip.innerHTML : '',
    };
  });

  function compareChordDiagramNames(a, b) {
    var byName = a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' });
    return byName !== 0 ? byName : a.localeCompare(b);
  }

  function svgFor(name) {
    return window.LeadSheetDiagrams && window.LeadSheetDiagrams.svgFor
      ? window.LeadSheetDiagrams.svgFor(name)
      : '';
  }

  function displayedChordName(el) {
    return transposeDisplayChordName(el.dataset.chord || '', offset);
  }

  function setChordTooltip(el, svg) {
    var tip = el.querySelector('.chord-tooltip');
    if (svg) {
      el.classList.add('has-diagram');
      el.setAttribute('tabindex', '0');
      if (!tip) {
        tip = document.createElement('span');
        tip.className = 'chord-tooltip';
        el.appendChild(tip);
      }
      tip.innerHTML = svg;
    } else {
      el.classList.remove('has-diagram');
      el.classList.remove('tooltip-open');
      if (el.getAttribute('tabindex') === '0') el.removeAttribute('tabindex');
      if (tip) tip.parentNode.removeChild(tip);
    }
  }

  function ensureDiagramChrome() {
    var strip = document.querySelector('.chord-diagrams');
    var note = document.querySelector('.chord-diagrams-note');
    var sheet = document.querySelector('.chord-sheet');
    if (!strip && sheet && sheet.parentNode) {
      strip = document.createElement('div');
      strip.className = 'chord-diagrams';
      sheet.parentNode.insertBefore(strip, sheet);
    }
    if (!note && strip && strip.parentNode) {
      note = document.createElement('p');
      note.className = 'chord-diagrams-note';
      strip.parentNode.insertBefore(note, strip.nextSibling);
    }
    return { strip: strip, note: note };
  }

  function restoreOriginalDiagrams() {
    var strip = document.querySelector('.chord-diagrams');
    var note = document.querySelector('.chord-diagrams-note');
    if (originalHadStrip) {
      if (strip) strip.outerHTML = originalStripHtml;
      else if (originalStripHtml) {
        var sheet = document.querySelector('.chord-sheet');
        if (sheet) sheet.insertAdjacentHTML('beforebegin', originalStripHtml);
      }
      note = document.querySelector('.chord-diagrams-note');
      if (originalNoteHtml) {
        if (note) note.outerHTML = originalNoteHtml;
        else {
          var restoredStrip = document.querySelector('.chord-diagrams');
          if (restoredStrip) restoredStrip.insertAdjacentHTML('afterend', originalNoteHtml);
        }
      } else if (note) {
        note.parentNode.removeChild(note);
      }
    } else {
      if (strip) strip.parentNode.removeChild(strip);
      if (note) note.parentNode.removeChild(note);
    }
    chordEls.forEach(function (el, i) {
      var state = originalChordState[i];
      setChordTooltip(el, state.hasDiagram ? state.tipHtml : '');
      if (state.tabindex == null) el.removeAttribute('tabindex');
      else el.setAttribute('tabindex', state.tabindex);
    });
  }

  function renderTransposedDiagrams() {
    var chrome = ensureDiagramChrome();
    if (!chrome.strip) return;
    var unique = [];
    var seen = {};
    chordEls.forEach(function (el) {
      var name = displayedChordName(el);
      if (!name || seen[name]) return;
      seen[name] = true;
      unique.push(name);
    });
    unique.sort(compareChordDiagramNames);
    var missing = [];
    chrome.strip.innerHTML = '';
    unique.forEach(function (name) {
      var svg = svgFor(name);
      var card = document.createElement('div');
      card.className = 'chord-diagram-card' + (svg ? '' : ' is-missing');
      var label = document.createElement('span');
      label.className = 'chord-diagram-name';
      label.textContent = name;
      card.appendChild(label);
      if (svg) card.insertAdjacentHTML('beforeend', svg);
      else {
        missing.push(name);
        var placeholder = document.createElement('span');
        placeholder.className = 'chord-diagram-missing';
        placeholder.textContent = 'No diagram';
        card.appendChild(placeholder);
      }
      chrome.strip.appendChild(card);
    });
    if (chrome.note) {
      if (missing.length) {
        chrome.note.textContent = missing.length === 1
          ? ('No diagram for ' + missing[0] + '.')
          : ('No diagram for ' + missing.join(', ') + '.');
        chrome.note.classList.add('is-visible');
      } else {
        chrome.note.textContent = '';
        chrome.note.classList.remove('is-visible');
      }
    }
    chordEls.forEach(function (el) {
      setChordTooltip(el, svgFor(displayedChordName(el)));
    });
  }

  function render() {
    if (window.closeChordTooltips) window.closeChordTooltips();
    chordEls.forEach(function (el) {
      var sounding = transposeDisplayChordName(el.dataset.chord, offset);
      el.setAttribute('data-sounding-chord', sounding);
      if (el.firstChild && el.firstChild.nodeType === 3) {
        el.firstChild.nodeValue = sounding;
      }
    });
    if (offset === 0) restoreOriginalDiagrams();
    else renderTransposedDiagrams();
    if (window.refreshChordTooltips) window.refreshChordTooltips();
    document.body.classList.toggle('transpose-active', offset !== 0);
    readout.textContent = (offset > 0 ? '+' : '') + offset;
    var fret = capoFretForOffset(offset);
    if (capoFretValue) capoFretValue.textContent = fret == null ? '' : String(fret);
    if (capoPill) capoPill.hidden = fret == null;
    resetBtn.hidden = offset === 0;
    downBtn.disabled = offset <= MIN_OFFSET;
    upBtn.disabled = offset >= MAX_OFFSET;
    var originalKey = document.body.getAttribute('data-key') || '';
    var keyBadge = document.querySelector('.key-badge');
    if (keyBadge && originalKey) {
      keyBadge.textContent = 'Key of ' + transposeSongKey(originalKey, offset);
    }
    window.leadSheetTransposeOffset = offset;
    if (window.applyNashvilleDisplay) window.applyNashvilleDisplay();
  }

  function setOffset(n) {
    offset = Math.max(MIN_OFFSET, Math.min(MAX_OFFSET, n));
    if (storageKey) {
      if (offset === 0) localStorage.removeItem(storageKey);
      else localStorage.setItem(storageKey, String(offset));
    }
    render();
  }

  downBtn.addEventListener('click', function () { setOffset(offset - 1); });
  upBtn.addEventListener('click', function () { setOffset(offset + 1); });
  resetBtn.addEventListener('click', function () { setOffset(0); });
  render();
})();
</script>`;

const NASHVILLE_SCRIPT = `<script>
${parseSongKey.toString()}
${transposeSongKey.toString()}
${nashvilleDegreeLabel.toString()}
${nashvilleNumberForChord.toString()}
${transposeDisplayChordName.toString()}
(function () {
  var btn = document.getElementById('nashville-toggle');
  if (!btn) return;
  var KEY = ${JSON.stringify(NASHVILLE_KEY)};
  var originalKey = document.body.getAttribute('data-key') || '';
  var parsedKey = parseSongKey(originalKey);
  var chordEls = Array.prototype.slice.call(document.querySelectorAll('.chord[data-chord]'));

  function currentOffset() {
    var n = parseInt(window.leadSheetTransposeOffset, 10);
    return isNaN(n) ? 0 : n;
  }

  function currentKey() {
    return transposeSongKey(originalKey, currentOffset());
  }

  function soundingName(el) {
    return el.getAttribute('data-sounding-chord')
      || transposeDisplayChordName(el.dataset.chord || '', currentOffset());
  }

  function applyNashvilleDisplay() {
    var on = !btn.disabled && btn.getAttribute('aria-pressed') === 'true';
    var key = currentKey();
    document.body.classList.toggle('nashville-active', on);
    chordEls.forEach(function (el) {
      if (!(el.firstChild && el.firstChild.nodeType === 3)) return;
      var sounding = soundingName(el);
      el.setAttribute('data-sounding-chord', sounding);
      el.firstChild.nodeValue = on ? nashvilleNumberForChord(sounding, key) : sounding;
    });
  }

  window.applyNashvilleDisplay = applyNashvilleDisplay;

  if (!parsedKey) {
    btn.disabled = true;
    btn.setAttribute('aria-pressed', 'false');
    btn.title = 'Nashville numbers need a {key:} on this song';
    btn.setAttribute('aria-label', 'Nashville numbers unavailable without a song key');
    applyNashvilleDisplay();
    return;
  }

  btn.disabled = false;
  btn.title = 'Show chords as Nashville numbers';
  var stored = localStorage.getItem(KEY) === '1';
  btn.setAttribute('aria-pressed', String(stored));
  btn.setAttribute('aria-label', stored ? 'Show letter chord names' : 'Show Nashville numbers');

  btn.addEventListener('click', function () {
    if (btn.disabled) return;
    var next = btn.getAttribute('aria-pressed') !== 'true';
    btn.setAttribute('aria-pressed', String(next));
    btn.setAttribute('aria-label', next ? 'Show letter chord names' : 'Show Nashville numbers');
    if (next) localStorage.setItem(KEY, '1');
    else localStorage.removeItem(KEY);
    applyNashvilleDisplay();
  });

  applyNashvilleDisplay();
})();
</script>`;

const PERFORMANCE_KEY = 'lead-sheets-performance';
const COLUMNS_KEY = 'lead-sheets-columns';

const VIEW_SCRIPT = `<script>
(function () {
  var performanceBtn = document.getElementById('performance-toggle');
  var columnsBtn = document.getElementById('columns-toggle');
  if (!performanceBtn && !columnsBtn) return;
  var PERFORMANCE_KEY = ${JSON.stringify(PERFORMANCE_KEY)};
  var COLUMNS_KEY = ${JSON.stringify(COLUMNS_KEY)};
  var root = document.documentElement;

  function apply() {
    var performanceOn = localStorage.getItem(PERFORMANCE_KEY) === '1';
    var columnsOn = localStorage.getItem(COLUMNS_KEY) === '1';
    root.classList.toggle('performance-mode', performanceOn);
    root.classList.toggle('columns-2', columnsOn);
    if (performanceBtn) {
      performanceBtn.setAttribute('aria-pressed', String(performanceOn));
      performanceBtn.setAttribute('aria-label', performanceOn ? 'Exit performance mode' : 'Enter performance mode');
    }
    if (columnsBtn) {
      columnsBtn.setAttribute('aria-pressed', String(columnsOn));
      columnsBtn.setAttribute('aria-label', columnsOn ? 'Use one-column layout' : 'Use two-column layout');
    }
  }

  if (performanceBtn) {
    performanceBtn.addEventListener('click', function () {
      var next = localStorage.getItem(PERFORMANCE_KEY) !== '1';
      if (next) localStorage.setItem(PERFORMANCE_KEY, '1');
      else localStorage.removeItem(PERFORMANCE_KEY);
      apply();
    });
  }
  if (columnsBtn) {
    columnsBtn.addEventListener('click', function () {
      var next = localStorage.getItem(COLUMNS_KEY) !== '1';
      if (next) localStorage.setItem(COLUMNS_KEY, '1');
      else localStorage.removeItem(COLUMNS_KEY);
      apply();
    });
  }
  apply();
})();
</script>`;

const FONT_SCALE_KEY = 'lead-sheets-font-scale';
const FONT_SCALE_MIN = 0.8;
const FONT_SCALE_MAX = 1.7;
const FONT_SCALE_STEP = 0.1;

function clampFontScale(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 1;
  const stepped = Math.round(n * 10) / 10;
  return Math.min(FONT_SCALE_MAX, Math.max(FONT_SCALE_MIN, stepped));
}

const FONT_SCRIPT = `<script>
(function () {
  var down = document.getElementById('font-smaller');
  var up = document.getElementById('font-larger');
  if (!down || !up) return;
  var KEY = ${JSON.stringify(FONT_SCALE_KEY)};
  var MIN = ${FONT_SCALE_MIN}, MAX = ${FONT_SCALE_MAX}, STEP = ${FONT_SCALE_STEP};
  function clamp(n) {
    var stepped = Math.round(n * 10) / 10;
    return Math.min(MAX, Math.max(MIN, stepped));
  }
  function current() {
    var raw = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--song-font-scale'));
    if (isNaN(raw) || raw <= 0) raw = parseFloat(localStorage.getItem(KEY));
    return clamp(isNaN(raw) ? 1 : raw);
  }
  function apply(scale) {
    scale = clamp(scale);
    document.documentElement.style.setProperty('--song-font-scale', String(scale));
    localStorage.setItem(KEY, String(scale));
    down.disabled = scale <= MIN;
    up.disabled = scale >= MAX;
  }
  apply(current());
  down.addEventListener('click', function () { apply(current() - STEP); });
  up.addEventListener('click', function () { apply(current() + STEP); });
})();
</script>`;

const WAKE_LOCK_KEY = 'lead-sheets-wake-lock';
const BPM_MIN = 30;
const BPM_MAX = 240;
const BPM_DEFAULT = 100;
const BPM_STORAGE_PREFIX = 'lead-sheets-bpm:';
const METRONOME_ACCENT_KEY = 'lead-sheets-metronome-accent';
const TAP_RESET_MS = 2000;

function clampBpm(value) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return BPM_DEFAULT;
  return Math.min(BPM_MAX, Math.max(BPM_MIN, n));
}

function bpmFromTapTimes(times) {
  if (!Array.isArray(times) || times.length < 2) return null;
  const recent = times.slice(-5);
  const intervals = [];
  for (let i = 1; i < recent.length; i += 1) {
    const dt = recent[i] - recent[i - 1];
    if (!(dt > 0)) return null;
    intervals.push(dt);
  }
  const avg = intervals.reduce((sum, dt) => sum + dt, 0) / intervals.length;
  return clampBpm(60000 / avg);
}

const WAKE_SCRIPT = `<script>
(function () {
  var btn = document.getElementById('wake-lock-toggle');
  if (!btn) return;
  btn.hidden = false;
  var supported = !!(navigator.wakeLock && typeof navigator.wakeLock.request === 'function');
  if (!supported) {
    btn.disabled = true;
    btn.setAttribute('aria-pressed', 'false');
    btn.setAttribute('aria-label', 'Keep the screen awake');
    btn.title = 'Screen wake lock is not supported in this browser';
    return;
  }
  btn.disabled = false;
  var KEY = ${JSON.stringify(WAKE_LOCK_KEY)};
  var sentinel = null;
  var wanted = localStorage.getItem(KEY) === '1';

  function render() {
    var on = !!sentinel;
    btn.setAttribute('aria-pressed', String(on));
    btn.textContent = on ? 'Screen awake' : 'Keep awake';
    btn.setAttribute('aria-label', on ? 'Allow the screen to sleep' : 'Keep the screen awake');
    if (wanted && !on) btn.title = 'Keep the screen awake. Tap to retry if the browser declined the last request.';
    else if (on) btn.title = 'Screen is being kept awake';
    else btn.title = 'Keep the screen awake while this song is open';
  }

  function requestLock() {
    if (!wanted) return Promise.resolve();
    return navigator.wakeLock.request('screen').then(function (lock) {
      if (!wanted) {
        sentinel = null;
        return lock.release().catch(function () {});
      }
      sentinel = lock;
      lock.addEventListener('release', function () {
        if (sentinel === lock) sentinel = null;
        render();
      });
      render();
    }).catch(function () {
      sentinel = null;
      render();
    });
  }

  function releaseLock() {
    var current = sentinel;
    sentinel = null;
    render();
    if (current) return current.release().catch(function () {});
    return Promise.resolve();
  }

  btn.addEventListener('click', function () {
    wanted = !wanted;
    localStorage.setItem(KEY, wanted ? '1' : '0');
    if (wanted) requestLock();
    else releaseLock();
  });

  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && wanted && !sentinel) requestLock();
  });

  window.addEventListener('pagehide', function () {
    releaseLock();
  });

  render();
  if (wanted) requestLock();
})();
</script>`;

const METRONOME_SCRIPT = `<script>
(function () {
  var bar = document.querySelector('.metronome-bar');
  if (!bar) return;
  var toggleBtn = document.getElementById('metronome-toggle');
  var slowerBtn = document.getElementById('metronome-slower');
  var fasterBtn = document.getElementById('metronome-faster');
  var bpmInput = document.getElementById('metronome-bpm');
  var tapBtn = document.getElementById('metronome-tap');
  var accentBtn = document.getElementById('metronome-accent');
  var pulse = document.getElementById('metronome-pulse');
  if (!toggleBtn || !slowerBtn || !fasterBtn || !bpmInput || !tapBtn || !accentBtn || !pulse) return;

  var MIN = ${BPM_MIN}, MAX = ${BPM_MAX}, DEFAULT = ${BPM_DEFAULT};
  var PREFIX = ${JSON.stringify(BPM_STORAGE_PREFIX)};
  var ACCENT_KEY = ${JSON.stringify(METRONOME_ACCENT_KEY)};
  var TAP_RESET = ${TAP_RESET_MS};
  var slug = document.body.getAttribute('data-slug') || '';
  var sheetBpm = clamp(document.body.getAttribute('data-default-bpm'));
  var storageKey = slug ? PREFIX + slug : '';
  var bpm = sheetBpm;
  var stored = storageKey ? parseInt(localStorage.getItem(storageKey), 10) : NaN;
  if (!isNaN(stored)) bpm = clamp(stored);
  var accent = localStorage.getItem(ACCENT_KEY) !== '0';
  var running = false;
  var ctx = null;
  var nextNoteTime = 0;
  var currentBeat = 0;
  var timerId = null;
  var pulseTimer = null;
  var taps = [];
  var LOOKAHEAD_MS = 25;
  var SCHEDULE_AHEAD = 0.1;
  var BEATS_PER_BAR = 4;

  function clamp(value) {
    var n = Math.round(Number(value));
    if (!isFinite(n)) return DEFAULT;
    return Math.min(MAX, Math.max(MIN, n));
  }

  function persistBpm() {
    if (!storageKey) return;
    if (bpm === sheetBpm) localStorage.removeItem(storageKey);
    else localStorage.setItem(storageKey, String(bpm));
  }

  function renderBpm() {
    bpmInput.value = String(bpm);
    slowerBtn.disabled = bpm <= MIN;
    fasterBtn.disabled = bpm >= MAX;
  }

  function renderAccent() {
    accentBtn.setAttribute('aria-pressed', String(accent));
    accentBtn.setAttribute('aria-label', accent ? 'Turn off beat 1 accent' : 'Accent beat 1');
  }

  function renderToggle() {
    toggleBtn.setAttribute('aria-pressed', String(running));
    toggleBtn.textContent = running ? 'Stop' : 'Click';
    toggleBtn.setAttribute('aria-label', running ? 'Stop metronome' : 'Start metronome');
  }

  function setBpm(next) {
    bpm = clamp(next);
    persistBpm();
    renderBpm();
  }

  function flashPulse(isAccent) {
    pulse.classList.remove('is-beat', 'is-accent');
    void pulse.offsetWidth;
    pulse.classList.add(isAccent ? 'is-accent' : 'is-beat');
    if (pulseTimer) clearTimeout(pulseTimer);
    pulseTimer = setTimeout(function () {
      pulse.classList.remove('is-beat', 'is-accent');
    }, 90);
  }

  function ensureContext() {
    var Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return null;
    if (!ctx) ctx = new Ctor();
    if (ctx.state === 'suspended' && ctx.resume) ctx.resume();
    return ctx;
  }

  function scheduleClick(beatNumber, time) {
    var isAccent = accent && beatNumber === 0;
    var audio = ctx;
    if (audio) {
      var osc = audio.createOscillator();
      var gain = audio.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(isAccent ? 1240 : 880, time);
      gain.gain.setValueAtTime(isAccent ? 0.18 : 0.1, time);
      gain.gain.exponentialRampToValueAtTime(0.001, time + 0.05);
      osc.connect(gain);
      gain.connect(audio.destination);
      osc.start(time);
      osc.stop(time + 0.06);
    }
    var delay = audio ? Math.max(0, (time - audio.currentTime) * 1000) : 0;
    setTimeout(function () {
      if (running) flashPulse(isAccent);
    }, delay);
  }

  function nextNote() {
    nextNoteTime += 60 / bpm;
    currentBeat = (currentBeat + 1) % BEATS_PER_BAR;
  }

  function scheduler() {
    if (!running) return;
    var audio = ctx;
    if (audio) {
      while (nextNoteTime < audio.currentTime + SCHEDULE_AHEAD) {
        scheduleClick(currentBeat, nextNoteTime);
        nextNote();
      }
      timerId = setTimeout(scheduler, LOOKAHEAD_MS);
      return;
    }
    scheduleClick(currentBeat, 0);
    nextNote();
    timerId = setTimeout(scheduler, Math.round(60000 / bpm));
  }

  function start() {
    if (running) return;
    running = true;
    currentBeat = 0;
    renderToggle();
    var audio = ensureContext();
    nextNoteTime = audio ? audio.currentTime + 0.05 : 0;
    scheduler();
  }

  function stop() {
    running = false;
    if (timerId != null) clearTimeout(timerId);
    timerId = null;
    if (pulseTimer) clearTimeout(pulseTimer);
    pulseTimer = null;
    pulse.classList.remove('is-beat', 'is-accent');
    renderToggle();
  }

  toggleBtn.addEventListener('click', function () {
    if (running) stop();
    else start();
  });
  slowerBtn.addEventListener('click', function () { setBpm(bpm - 1); });
  fasterBtn.addEventListener('click', function () { setBpm(bpm + 1); });
  bpmInput.addEventListener('change', function () { setBpm(bpmInput.value); });
  bpmInput.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') {
      e.preventDefault();
      setBpm(bpmInput.value);
      bpmInput.blur();
    }
  });
  accentBtn.addEventListener('click', function () {
    accent = !accent;
    localStorage.setItem(ACCENT_KEY, accent ? '1' : '0');
    renderAccent();
  });
  tapBtn.addEventListener('click', function () {
    var now = (window.performance && performance.now) ? performance.now() : Date.now();
    if (taps.length && now - taps[taps.length - 1] > TAP_RESET) taps = [];
    taps.push(now);
    if (taps.length > 8) taps.shift();
    if (taps.length < 2) return;
    var recent = taps.slice(-5);
    var intervals = [];
    for (var i = 1; i < recent.length; i++) intervals.push(recent[i] - recent[i - 1]);
    var avg = intervals.reduce(function (sum, dt) { return sum + dt; }, 0) / intervals.length;
    setBpm(60000 / avg);
  });

  window.addEventListener('pagehide', stop);
  document.addEventListener('visibilitychange', function () {
    if (document.hidden && running) stop();
  });

  renderBpm();
  renderAccent();
  renderToggle();
})();
</script>`;

const SETLIST_KEY = 'lead-sheets-setlist';

function parseSetlistParam(value) {
  return String(value || '')
    .split(',')
    .map((slug) => slug.trim())
    .filter((slug) => /^[a-z0-9][a-z0-9_-]*$/.test(slug));
}

const SETLIST_SCRIPT = `<script>
${parseSetlistParam.toString()}
(function () {
  var KEY = ${JSON.stringify(SETLIST_KEY)};
  var sharedSlugs = [];
  var viewingShared = false;

  function read() {
    try {
      var value = JSON.parse(localStorage.getItem(KEY));
      if (!Array.isArray(value)) return [];
      return value.filter(function (slug) { return typeof slug === 'string' && slug; });
    } catch (e) {
      return [];
    }
  }

  function write(slugs) {
    localStorage.setItem(KEY, JSON.stringify(slugs));
    render();
  }

  function songInfo(slug) {
    var rows = document.querySelectorAll('.song-list li');
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].getAttribute('data-slug') === slug) {
        var link = rows[i].querySelector('a');
        var titleEl = rows[i].querySelector('.title');
        return {
          title: titleEl ? titleEl.textContent : slug,
          href: link ? link.getAttribute('href') : ('songs/' + slug + '.html'),
        };
      }
    }
    if (document.body.getAttribute('data-slug') === slug) {
      return { title: document.body.getAttribute('data-title') || slug, href: null };
    }
    return { title: slug.replace(/_/g, ' '), href: 'songs/' + slug + '.html' };
  }

  function currentSlugs() {
    return viewingShared ? sharedSlugs.slice() : read();
  }

  function shareUrl(slugs) {
    var url = new URL(window.location.href);
    url.hash = '';
    if (slugs.length) url.searchParams.set('setlist', slugs.join(','));
    else url.searchParams.delete('setlist');
    return url.toString();
  }

  function printUrl(slugs) {
    return 'setlist.html?setlist=' + encodeURIComponent(slugs.join(','));
  }

  function renderPanel(slugs) {
    var list = document.getElementById('setlist-list');
    var empty = document.getElementById('setlist-empty');
    var count = document.getElementById('setlist-count');
    if (count) count.textContent = String(read().length);
    if (!list) return;
    if (empty) empty.hidden = slugs.length !== 0;
    list.innerHTML = slugs.map(function (slug, index) {
      var info = songInfo(slug);
      var title = info.title.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      var href = info.href ? info.href.replace(/"/g, '&quot;') : '';
      var label = href
        ? '<a href="' + href + '">' + title + '</a>'
        : '<span>' + title + '</span>';
      return '<li data-slug="' + slug.replace(/"/g, '&quot;') + '">' + label +
        (viewingShared ? '' : ('<span class="setlist-moves">' +
        '<button type="button" data-move="up" aria-label="Move up"' + (index === 0 ? ' disabled' : '') + '>&#8593;</button>' +
        '<button type="button" data-move="down" aria-label="Move down"' + (index === slugs.length - 1 ? ' disabled' : '') + '>&#8595;</button>' +
        '<button type="button" data-move="remove" aria-label="Remove from setlist">&#10005;</button>' +
        '</span>')) + '</li>';
    }).join('');
  }

  function render() {
    var slugs = read();
    var member = {};
    slugs.forEach(function (slug) { member[slug] = true; });
    document.querySelectorAll('.setlist-star').forEach(function (btn) {
      var on = !!member[btn.getAttribute('data-slug')];
      btn.setAttribute('aria-pressed', String(on));
      btn.textContent = on ? '\\u2605' : '\\u2606';
      var name = btn.getAttribute('data-label') || 'this song';
      btn.setAttribute('aria-label', (on ? 'Remove ' : 'Add ') + name + (on ? ' from the setlist' : ' to the setlist'));
    });
    var pageStar = document.getElementById('setlist-toggle');
    if (pageStar) {
      var pageSlug = document.body.getAttribute('data-slug');
      var onPage = !!member[pageSlug];
      pageStar.setAttribute('aria-pressed', String(onPage));
      pageStar.textContent = onPage ? '\\u2605' : '\\u2606';
      var pageName = document.body.getAttribute('data-title') || 'this song';
      pageStar.setAttribute('aria-label', (onPage ? 'Remove ' : 'Add ') + pageName + (onPage ? ' from the setlist' : ' to the setlist'));
    }
    renderPanel(viewingShared ? sharedSlugs : slugs);
    var copyBtn = document.getElementById('setlist-copy');
    var printLink = document.getElementById('setlist-print');
    var active = viewingShared ? sharedSlugs : slugs;
    if (copyBtn) copyBtn.disabled = active.length === 0;
    if (printLink) {
      printLink.setAttribute('href', active.length ? printUrl(active) : 'setlist.html');
      printLink.setAttribute('aria-disabled', active.length === 0 ? 'true' : 'false');
    }
  }

  function toggleSlug(slug) {
    if (!slug) return;
    var slugs = read();
    var index = slugs.indexOf(slug);
    if (index >= 0) slugs.splice(index, 1);
    else slugs.push(slug);
    write(slugs);
  }

  document.querySelectorAll('.setlist-star').forEach(function (btn) {
    btn.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      toggleSlug(btn.getAttribute('data-slug'));
    });
  });

  var pageStar = document.getElementById('setlist-toggle');
  if (pageStar) {
    pageStar.addEventListener('click', function () {
      toggleSlug(document.body.getAttribute('data-slug'));
    });
  }

  var filterBtn = document.getElementById('setlist-filter');
  var panel = document.getElementById('setlist-panel');
  function setPanelOpen(open) {
    if (!panel || !filterBtn) return;
    panel.hidden = !open;
    filterBtn.setAttribute('aria-pressed', String(open));
    if (open) history.replaceState(null, '', location.pathname + location.search + '#setlist');
    else if (location.hash === '#setlist') history.replaceState(null, '', location.pathname + location.search);
  }
  if (filterBtn && panel) {
    filterBtn.addEventListener('click', function () {
      setPanelOpen(panel.hidden);
    });
    if (location.hash === '#setlist') setPanelOpen(true);
  }

  var clearBtn = document.getElementById('setlist-clear');
  if (clearBtn) {
    clearBtn.addEventListener('click', function () {
      viewingShared = false;
      write([]);
    });
  }

  function knownSlug(slug) {
    return !!document.querySelector('.song-list li[data-slug="' + slug.replace(/"/g, '') + '"]');
  }

  function readSharedFromUrl() {
    var params = new URLSearchParams(window.location.search);
    if (!params.has('setlist')) return [];
    return parseSetlistParam(params.get('setlist')).filter(knownSlug);
  }

  function setSharedBanner(open) {
    var banner = document.getElementById('setlist-shared');
    var text = document.getElementById('setlist-shared-text');
    if (!banner) return;
    banner.hidden = !open;
    if (open && text) {
      text.textContent = sharedSlugs.length
        ? ('Shared setlist with ' + sharedSlugs.length + ' song' + (sharedSlugs.length === 1 ? '' : 's') + '. Save it to keep it on this device.')
        : 'This shared setlist link did not match any songs.';
    }
  }

  var copyBtn = document.getElementById('setlist-copy');
  var copyStatus = document.getElementById('setlist-copy-status');
  if (copyBtn) {
    copyBtn.addEventListener('click', function () {
      var slugs = currentSlugs();
      if (!slugs.length) return;
      var url = shareUrl(slugs);
      copyBtn.setAttribute('data-share-url', url);
      function copied() {
        if (copyStatus) {
          copyStatus.hidden = false;
          copyStatus.textContent = 'Setlist link copied.';
        }
        copyBtn.textContent = 'Copied';
        setTimeout(function () { copyBtn.textContent = 'Copy link'; }, 1600);
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url).then(copied).catch(function () {
          window.prompt('Copy this setlist link', url);
          copied();
        });
      } else {
        window.prompt('Copy this setlist link', url);
        copied();
      }
    });
  }

  var importBtn = document.getElementById('setlist-import');
  if (importBtn) {
    importBtn.addEventListener('click', function () {
      var local = read();
      var merged = local.slice();
      sharedSlugs.forEach(function (slug) {
        if (merged.indexOf(slug) < 0) merged.push(slug);
      });
      viewingShared = false;
      setSharedBanner(false);
      write(merged);
      if (copyStatus) {
        copyStatus.hidden = false;
        copyStatus.textContent = local.length
          ? 'Shared songs added to your setlist.'
          : 'Shared setlist saved on this device.';
      }
    });
  }

  var replaceBtn = document.getElementById('setlist-replace');
  if (replaceBtn) {
    replaceBtn.addEventListener('click', function () {
      viewingShared = false;
      setSharedBanner(false);
      write(sharedSlugs.slice());
      if (copyStatus) {
        copyStatus.hidden = false;
        copyStatus.textContent = 'Your setlist was replaced with the shared setlist.';
      }
    });
  }

  var dismissBtn = document.getElementById('setlist-dismiss-shared');
  if (dismissBtn) {
    dismissBtn.addEventListener('click', function () {
      viewingShared = false;
      setSharedBanner(false);
      render();
    });
  }

  sharedSlugs = readSharedFromUrl();
  if (new URLSearchParams(window.location.search).has('setlist')) {
    viewingShared = true;
    setSharedBanner(true);
    if (filterBtn && panel) setPanelOpen(true);
  }

  var list = document.getElementById('setlist-list');
  if (list) {
    list.addEventListener('click', function (e) {
      var btn = e.target.closest('button');
      if (!btn || !list.contains(btn)) return;
      var li = btn.closest('li');
      if (!li) return;
      if (viewingShared) return;
      var slug = li.getAttribute('data-slug');
      var slugs = read();
      var index = slugs.indexOf(slug);
      if (index < 0) return;
      var move = btn.getAttribute('data-move');
      if (move === 'up' && index > 0) {
        var previous = slugs[index - 1];
        slugs[index - 1] = slugs[index];
        slugs[index] = previous;
      } else if (move === 'down' && index < slugs.length - 1) {
        var next = slugs[index + 1];
        slugs[index + 1] = slugs[index];
        slugs[index] = next;
      } else if (move === 'remove') {
        slugs.splice(index, 1);
      } else return;
      write(slugs);
    });
  }

  render();
})();
</script>`;

const PRACTICE_KEY = 'lead-sheets-practice';

const PRACTICE_PANEL_HTML = `<section class="practice-panel" aria-label="Practice">
<div class="practice-status" role="group" aria-label="Practice status">
<button type="button" data-status="" aria-pressed="true">Unmarked</button>
<button type="button" data-status="needs-work" aria-pressed="false">Needs work</button>
<button type="button" data-status="stage-ready" aria-pressed="false">Stage-ready</button>
</div>
<details class="practice-notes" id="practice-notes">
<summary><span>Practice notes</span><span class="practice-notes-cue" id="practice-notes-cue" hidden>Saved</span></summary>
<label class="visually-hidden" for="practice-notes-input">Practice notes for this song</label>
<textarea id="practice-notes-input" rows="4" placeholder="POD Go patch, capo, tone, strum pattern, or lesson focus&hellip;"></textarea>
<p class="practice-notes-hint">Saved automatically on this device.</p>
</details>
</section>`;

// Notes and status are stored as one JSON blob keyed by song slug so a rebuild
// (or a GitHub Pages deploy) does not drop personal reminders. The same blob
// is what Export / Import moves between a PC, tablet, and phone.
const PRACTICE_SCRIPT = `<script>
(function () {
  var KEY = ${JSON.stringify(PRACTICE_KEY)};
  var STATUS_LABELS = { 'needs-work': 'Needs work', 'stage-ready': 'Stage-ready' };

  function emptyStore() {
    return { version: 1, songs: {} };
  }

  function normalizeStatus(value) {
    if (value == null || value === '' || value === 'unmarked') return '';
    if (value === 'needs-work' || value === 'needs work' || value === 'Needs work') return 'needs-work';
    if (value === 'stage-ready' || value === 'stage ready' || value === 'Stage-ready') return 'stage-ready';
    return null;
  }

  function songFromEntry(entry, strict) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return strict ? null : { notes: '', status: '' };
    var notes = entry.notes;
    if (notes == null) notes = '';
    if (typeof notes !== 'string') return strict ? null : { notes: '', status: '' };
    var status = normalizeStatus(entry.status);
    if (status === null) return strict ? null : { notes: notes.trim() ? notes : '', status: '' };
    if (!notes.trim()) notes = '';
    return { notes: notes, status: status };
  }

  function sanitizeStore(parsed, strict) {
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    var songsIn = parsed.songs;
    if (songsIn == null) {
      if (parsed.version != null || parsed.kind != null || parsed.app != null || parsed.exportedAt != null) return null;
      songsIn = parsed;
    }
    if (!songsIn || typeof songsIn !== 'object' || Array.isArray(songsIn)) return null;
    var songs = {};
    var keys = Object.keys(songsIn);
    for (var i = 0; i < keys.length; i++) {
      var slug = keys[i];
      if (!slug) continue;
      var song = songFromEntry(songsIn[slug], strict);
      if (!song) return null;
      if (song.notes || song.status) songs[slug] = song;
    }
    return { version: 1, songs: songs };
  }

  function readStore() {
    try {
      var raw = localStorage.getItem(KEY);
      if (!raw) return emptyStore();
      return sanitizeStore(JSON.parse(raw), false) || emptyStore();
    } catch (e) {
      return emptyStore();
    }
  }

  function writeStore(store) {
    localStorage.setItem(KEY, JSON.stringify(store));
  }

  function songRecord(store, slug) {
    return (store.songs && store.songs[slug]) || { notes: '', status: '' };
  }

  function setSong(slug, patch) {
    if (!slug) return { notes: '', status: '' };
    var store = readStore();
    var current = songRecord(store, slug);
    var next = {
      notes: patch.notes != null ? String(patch.notes) : current.notes,
      status: patch.status != null ? (normalizeStatus(patch.status) || '') : current.status,
    };
    if (!next.notes.trim()) next.notes = '';
    if (!next.notes && !next.status) delete store.songs[slug];
    else store.songs[slug] = next;
    writeStore(store);
    return next;
  }

  function renderSongPage() {
    var slug = document.body.getAttribute('data-slug');
    var panel = document.querySelector('.practice-panel');
    if (!slug || !panel) return;
    var record = songRecord(readStore(), slug);
    panel.querySelectorAll('.practice-status button').forEach(function (btn) {
      var status = btn.getAttribute('data-status') || '';
      btn.setAttribute('aria-pressed', String(status === (record.status || '')));
    });
    var input = document.getElementById('practice-notes-input');
    if (input && document.activeElement !== input) input.value = record.notes || '';
    var hasNotes = !!(record.notes && record.notes.trim());
    var cue = document.getElementById('practice-notes-cue');
    var details = document.getElementById('practice-notes');
    if (cue) cue.hidden = !hasNotes;
    if (details) details.classList.toggle('has-notes', hasNotes);
  }

  function bindSongPage() {
    var slug = document.body.getAttribute('data-slug');
    var panel = document.querySelector('.practice-panel');
    if (!slug || !panel) return;
    panel.querySelectorAll('.practice-status button').forEach(function (btn) {
      btn.addEventListener('click', function () {
        setSong(slug, { status: btn.getAttribute('data-status') || '' });
        renderSongPage();
      });
    });
    var input = document.getElementById('practice-notes-input');
    if (input) {
      input.addEventListener('input', function () {
        setSong(slug, { notes: input.value });
        var hasNotes = !!input.value.trim();
        var cue = document.getElementById('practice-notes-cue');
        var details = document.getElementById('practice-notes');
        if (cue) cue.hidden = !hasNotes;
        if (details) details.classList.toggle('has-notes', hasNotes);
      });
    }
    renderSongPage();
  }

  function applyIndexBadges() {
    var store = readStore();
    var counts = { 'needs-work': 0, 'stage-ready': 0, 'has-notes': 0, unmarked: 0, all: 0 };
    document.querySelectorAll('.song-list li').forEach(function (li) {
      var slug = li.getAttribute('data-slug');
      var record = songRecord(store, slug);
      var status = record.status || '';
      var hasNotes = !!(record.notes && record.notes.trim());
      li.dataset.practice = status;
      li.dataset.notes = hasNotes ? '1' : '';
      counts.all += 1;
      if (status === 'needs-work') counts['needs-work'] += 1;
      else if (status === 'stage-ready') counts['stage-ready'] += 1;
      else counts.unmarked += 1;
      if (hasNotes) counts['has-notes'] += 1;
      var badge = li.querySelector('.practice-status-badge');
      var notesBadge = li.querySelector('.practice-notes-badge');
      if (badge) {
        if (status && STATUS_LABELS[status]) {
          badge.hidden = false;
          badge.textContent = STATUS_LABELS[status];
          badge.setAttribute('data-status', status);
        } else {
          badge.hidden = true;
          badge.textContent = '';
          badge.removeAttribute('data-status');
        }
      }
      if (notesBadge) notesBadge.hidden = !hasNotes;
    });
    document.querySelectorAll('.practice-filter button').forEach(function (btn) {
      var key = btn.getAttribute('data-practice');
      var n = btn.querySelector('.n');
      if (n && counts[key] != null) n.textContent = String(counts[key]);
    });
  }

  function setPracticeFilter(next) {
    var value = next || 'all';
    document.body.setAttribute('data-practice-filter', value);
    document.querySelectorAll('.practice-filter button').forEach(function (btn) {
      btn.setAttribute('aria-pressed', String((btn.getAttribute('data-practice') || 'all') === value));
    });
    if (typeof window.leadSheetsApplySongFilter === 'function') window.leadSheetsApplySongFilter();
  }

  function setIoStatus(message, isError) {
    var el = document.getElementById('practice-io-status');
    if (!el) return;
    el.hidden = !message;
    el.textContent = message || '';
    el.classList.toggle('is-error', !!isError);
  }

  function importPracticeText(text) {
    var parsed;
    try {
      parsed = JSON.parse(text);
    } catch (e) {
      setIoStatus('Could not import practice data: the file is not valid JSON.', true);
      return false;
    }
    var incoming = sanitizeStore(parsed, true);
    if (!incoming) {
      setIoStatus('Could not import practice data: expected a JSON object of song notes and statuses.', true);
      return false;
    }
    var replace = document.getElementById('practice-import-replace');
    var store = replace && replace.checked ? emptyStore() : readStore();
    Object.keys(incoming.songs).forEach(function (slug) {
      store.songs[slug] = incoming.songs[slug];
    });
    writeStore(store);
    applyIndexBadges();
    if (typeof window.leadSheetsApplySongFilter === 'function') window.leadSheetsApplySongFilter();
    var count = Object.keys(incoming.songs).length;
    var noun = count === 1 ? 'song' : 'songs';
    setIoStatus(replace && replace.checked
      ? ('Replaced practice data with ' + count + ' ' + noun + '.')
      : ('Imported practice data for ' + count + ' ' + noun + '.'));
    return true;
  }

  function bindIndex() {
    if (!document.getElementById('song-search')) return;
    document.body.setAttribute('data-practice-filter', document.body.getAttribute('data-practice-filter') || 'all');
    applyIndexBadges();
    document.querySelectorAll('.practice-filter button').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var value = btn.getAttribute('data-practice') || 'all';
        var current = document.body.getAttribute('data-practice-filter') || 'all';
        if (value !== 'all' && current === value) value = 'all';
        setPracticeFilter(value);
      });
    });

    var exportBtn = document.getElementById('practice-export');
    if (exportBtn) {
      exportBtn.addEventListener('click', function () {
        var store = readStore();
        var payload = {
          app: 'my-music-lead-sheets-chordpro',
          kind: 'practice',
          version: 1,
          exportedAt: new Date().toISOString(),
          songs: store.songs,
        };
        var blob = new Blob([JSON.stringify(payload, null, 2) + '\\n'], { type: 'application/json' });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = 'lead-sheets-practice.json';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
        setIoStatus('Exported practice notes and statuses.');
      });
    }

    var importInput = document.getElementById('practice-import');
    var importBtn = document.getElementById('practice-import-btn');
    if (importBtn && importInput) {
      importBtn.addEventListener('click', function () { importInput.click(); });
      importInput.addEventListener('change', function () {
        var file = importInput.files && importInput.files[0];
        importInput.value = '';
        if (!file) return;
        var reader = new FileReader();
        reader.onload = function () {
          importPracticeText(String(reader.result || ''));
        };
        reader.onerror = function () {
          setIoStatus('Could not read that file.', true);
        };
        reader.readAsText(file);
      });
    }

    window.leadSheetsImportPracticeText = importPracticeText;
  }

  bindSongPage();
  bindIndex();
})();
</script>`;

function listSongFiles() {
  return fs.readdirSync(SHEETS_DIR)
    .filter((f) => f.endsWith('.chordpro'))
    .sort();
}

function escapeHtml(str) {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// A comment glued to {soc}/{sob} makes chordsheetjs mark the whole paragraph
// indeterminate, which drops the chorus/bridge class. A blank line before the
// section start keeps the label comment and gives the section its own class.
function separateSectionDirectives(content) {
  return content.replace(
    /([^\n])\n[ \t]*(\{(?:sob|soc|start_of_bridge|start_of_chorus)(?:[:\s][^}]*)?\})/gi,
    '$1\n\n$2',
  );
}

// Turn "see also foo.chordpro" (and any other .chordpro mention) in comments
// into a link to that song's page in the same songs/ folder.
function linkChordproReferences(html, slugs) {
  const known = slugs instanceof Set ? slugs : new Set(slugs);
  return html.replace(/(<div class="comment">)([\s\S]*?)(<\/div>)/g, (full, open, inner, close) => {
    const linked = inner.replace(/(^|[^A-Za-z0-9_-])([A-Za-z0-9_-]+\.chordpro)\b/g, (match, pre, file) => {
      const slug = file.replace(/\.chordpro$/i, '');
      if (!known.has(slug)) return match;
      return `${pre}<a class="arrangement-link" href="${slug}.html">${file}</a>`;
    });
    return open + linked + close;
  });
}

const KEY_ORDER = [
  'C', 'C#', 'Db', 'D', 'D#', 'Eb', 'E', 'F', 'F#', 'Gb', 'G', 'G#', 'Ab', 'A', 'A#', 'Bb', 'B',
  'Cm', 'C#m', 'Dbm', 'Dm', 'D#m', 'Ebm', 'Em', 'Fm', 'F#m', 'Gbm', 'Gm', 'G#m', 'Abm', 'Am', 'A#m', 'Bbm', 'Bm',
];

function sortKeys(keys) {
  return keys.slice().sort((a, b) => {
    const ia = KEY_ORDER.indexOf(a);
    const ib = KEY_ORDER.indexOf(b);
    if (ia === -1 && ib === -1) return a.localeCompare(b);
    if (ia === -1) return 1;
    if (ib === -1) return -1;
    return ia - ib;
  });
}

function songKey(song) {
  const value = (typeof song.key === 'string' && song.key) || song.metadata.getSingle('key') || '';
  return String(value).trim();
}

// Nashville Number System helpers. Kept self-contained so the song-page
// client script can stringify them without pulling in chordsheetjs.
function parseSongKey(key) {
  const raw = String(key || '').trim();
  const match = /^([A-Ga-g])([#b]?)(.*)$/.exec(raw);
  if (!match) return null;
  const rest = match[3].trim().toLowerCase();
  const minor = rest === 'm' || rest === 'min' || rest === 'minor';
  if (rest && !minor) return null;
  const NOTE_TO_SEMITONE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const letter = match[1].toUpperCase();
  let semitone = NOTE_TO_SEMITONE[letter];
  if (match[2] === '#') semitone += 1;
  if (match[2] === 'b') semitone -= 1;
  return {
    tonic: letter + match[2],
    semitone: ((semitone % 12) + 12) % 12,
    minor,
    display: raw,
  };
}

function transposeSongKey(key, delta) {
  const parsed = parseSongKey(key);
  if (!parsed) return String(key || '').trim();
  const n = Number(delta) || 0;
  if (!n) return parsed.display;
  const SEMITONE_TO_KEY_DISPLAY = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  const next = SEMITONE_TO_KEY_DISPLAY[((parsed.semitone + n) % 12 + 12) % 12];
  return parsed.minor ? `${next}m` : next;
}

function nashvilleDegreeLabel(offset, spelling) {
  const n = ((Number(offset) % 12) + 12) % 12;
  const sharp = String(spelling || '').includes('#');
  const flat = String(spelling || '').includes('b');
  if (n === 0) return '1';
  if (n === 2) return '2';
  if (n === 4) return '3';
  if (n === 5) return '4';
  if (n === 7) return '5';
  if (n === 9) return '6';
  if (n === 11) return '7';
  if (n === 1) return sharp ? '♯1' : '♭2';
  if (n === 3) return sharp ? '♯2' : '♭3';
  if (n === 6) return flat ? '♭5' : '♯4';
  if (n === 8) return sharp ? '♯5' : '♭6';
  if (n === 10) return sharp ? '♯6' : '♭7';
  return String(n);
}

function nashvilleNumberForChord(name, key) {
  const raw = String(name || '').trim();
  if (!raw || /^n\.?c\.?$/i.test(raw)) return raw;
  const parsedKey = parseSongKey(key);
  if (!parsedKey) return raw;
  const match = /^([A-Ga-g])([#b]*)([^/]*)(?:\/([A-Ga-g][#b]*))?$/.exec(raw);
  if (!match) return raw;
  const NOTE_TO_SEMITONE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  function noteSemitone(note) {
    const letter = note.charAt(0).toUpperCase();
    if (!(letter in NOTE_TO_SEMITONE)) return null;
    let semitone = NOTE_TO_SEMITONE[letter];
    for (let i = 1; i < note.length; i += 1) {
      const ch = note.charAt(i);
      if (ch === '#') semitone += 1;
      else if (ch === 'b') semitone -= 1;
      else return null;
    }
    return ((semitone % 12) + 12) % 12;
  }
  const root = match[1].toUpperCase() + match[2];
  const rootSemi = noteSemitone(root);
  if (rootSemi == null) return raw;
  const degree = nashvilleDegreeLabel((rootSemi - parsedKey.semitone + 12) % 12, root);
  let result = degree + (match[3] || '');
  if (match[4]) {
    const bassSemi = noteSemitone(match[4]);
    if (bassSemi == null) return raw;
    result += `/${nashvilleDegreeLabel((bassSemi - parsedKey.semitone + 12) % 12, match[4])}`;
  }
  return result;
}

// Tab blocks ({sot}...{eot} / {start_of_tab}...{end_of_tab}) are ASCII string
// diagrams — chordsheetjs's chord/lyric column layout would re-flow their
// spacing and break alignment. Pull each block out before parsing (leaving a
// placeholder comment tag chordsheetjs passes through untouched), then swap
// the placeholder for a monospace block after formatting.
function extractTabs(content) {
  const tabs = [];
  const replaced = content.replace(
    /\{(?:sot|start_of_tab)\}[ \t]*\r?\n([\s\S]*?)\r?\n?\{(?:eot|end_of_tab)\}/gi,
    (match, body) => {
      const token = `__TAB_BLOCK_${tabs.length}__`;
      tabs.push(body.replace(/\n$/, ''));
      return `{comment: ${token}}`;
    },
  );
  return { replaced, tabs };
}

function renderTabPlate(body) {
  return `<div class="tab"><span class="tab-label">Tab</span><pre class="tab-block">${escapeHtml(body)}</pre></div>`;
}

// {c:} notes that sit inside {sot}/{eot} are transcription remarks, not tab
// columns. Lift them out of the monospace plate so they wrap like other
// comments and the staff lines can use the responsive tab width.
function renderTabBlock(body) {
  const parts = [];
  let tabLines = [];
  const flushTab = () => {
    const text = tabLines.join('\n').replace(/^\n+|\n+$/g, '');
    tabLines = [];
    if (text) parts.push(renderTabPlate(text));
  };
  body.split('\n').forEach((line) => {
    const comment = line.match(/^\{c:(.*)\}$/);
    if (comment) {
      flushTab();
      parts.push(`<div class="comment">${escapeHtml(comment[1].trim())}</div>`);
      return;
    }
    tabLines.push(line);
  });
  flushTab();
  return parts.join('');
}

function injectTabs(html, tabs) {
  if (!tabs.length) return html;
  return html.replace(/<div class="comment">__TAB_BLOCK_(\d+)__<\/div>/g, (match, idx) => {
    return renderTabBlock(tabs[Number(idx)]);
  });
}

function slugFor(filename) {
  return filename.replace(/\.chordpro$/, '');
}

// Natural alphabetical order for chord symbols: G before G/B, G7, and Gsus4;
// Am before Am7; G7 before G13. `numeric` keeps digit runs in numeric order
// (plain lexicographic order would put G13 ahead of G7). `sensitivity: 'base'`
// ignores case, with a default compare as a stable tie-break.
function compareChordDiagramNames(a, b) {
  const byName = a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' });
  return byName !== 0 ? byName : a.localeCompare(b);
}

// Unique chord names that have a resolved diagram, sorted for the song-page
// strip. Client-side transpose re-renders this same alphabetical card grid
// for the displayed chord names.
function sortedDiagramChordNames(chordNames, diagrams) {
  return [...new Set(chordNames)]
    .filter((name) => diagrams[name])
    .sort(compareChordDiagramNames);
}

function buildChordDiagramsStrip(chordNames, diagrams) {
  const cards = sortedDiagramChordNames(chordNames, diagrams)
    .map(
      (name) =>
        `<div class="chord-diagram-card"><span class="chord-diagram-name">${escapeHtml(name)}</span>${diagrams[name]}</div>`
    )
    .join('\n');
  if (!cards) return '';
  return `<div class="chord-diagrams">\n${cards}\n</div><p class="chord-diagrams-note"></p>`;
}

// Adds data-chord="OriginalName" to every rendered <div class="chord">Name</div>
// (so the client-side transpose script always transposes from the canonical
// original name, never from already-transposed text), and wraps chords with a
// known diagram in a hover/focus/tap tooltip. Chords without a resolved
// diagram (see chord-diagrams.js) get the data attribute but no tooltip.
function injectChordData(html, diagrams) {
  return html.replace(/<div class="chord">([^<]*)<\/div>/g, (match, name) => {
    const dataAttr = ` data-chord="${escapeHtml(name)}"`;
    const svg = diagrams[name];
    if (!svg) return `<div class="chord"${dataAttr}>${name}</div>`;
    return `<div class="chord has-diagram"${dataAttr} tabindex="0">${name}<span class="chord-tooltip">${svg}</span></div>`;
  });
}

function isLongCommentText(text) {
  const value = String(text || '').replace(/<[^>]+>/g, '').trim();
  if (!value) return false;
  if (value.length >= 48) return true;
  return /^(source|note|notes|capo|difficulty|tuning)\b/i.test(value);
}

function markLongComments(html) {
  return html.replace(/<div class="comment">([\s\S]*?)<\/div>/g, (match, inner) => {
    if (!isLongCommentText(inner)) return match;
    return `<div class="comment comment-note">${inner}</div>`;
  });
}

function pageShell({ title, bodyHtml, isSongPage, description, hasChords, slug, defaultBpm, key }) {
  const stylesheetHref = isSongPage ? '../style.css' : 'style.css';
  const manifestHref = isSongPage ? '../manifest.webmanifest' : 'manifest.webmanifest';
  const homeHref = isSongPage ? '../index.html' : null;
  const header = isSongPage
    ? `<a class="back" href="${homeHref}">&larr; Song list</a>`
    : `<span class="brand">Lead Sheets</span>`;
  const desc = escapeHtml(description || 'Personal collection of ChordPro lead sheets.');
  const autoscrollBarHtml = isSongPage
    ? `<div class="autoscroll-bar" role="group" aria-label="Auto-scroll controls">
<button id="autoscroll-toggle" type="button" aria-label="Start auto-scroll"></button>
<div class="autoscroll-speed">
<input type="range" id="autoscroll-speed-range" min="1" max="10" step="1" value="3" aria-label="Auto-scroll speed">
<span id="autoscroll-speed-label">3&times;</span>
</div>
</div>`
    : '';
  const transposeBarHtml = isSongPage && hasChords
    ? `<div class="transpose-bar" role="group" aria-label="Transpose controls">
<button id="transpose-down" type="button" aria-label="Transpose down one semitone">&minus;</button>
<span id="transpose-readout" aria-live="polite">0</span>
<button id="transpose-up" type="button" aria-label="Transpose up one semitone">&plus;</button>
<button id="transpose-reset" type="button" aria-label="Reset transpose to the original key" hidden>Reset</button>
<button id="nashville-toggle" type="button" aria-pressed="false" aria-label="Show Nashville numbers">123</button>
</div>`
    : '';
  const fontBarHtml = isSongPage
    ? `<div class="font-size-bar" role="group" aria-label="Song text size">
<button id="font-smaller" type="button" aria-label="Smaller text">A&minus;</button>
<button id="font-larger" type="button" aria-label="Larger text">A+</button>
</div>`
    : '';
  const viewBarHtml = isSongPage
    ? `<div class="view-bar" role="group" aria-label="Song view">
<button id="performance-toggle" type="button" aria-pressed="false" aria-label="Enter performance mode">Perform</button>
<button id="columns-toggle" type="button" aria-pressed="false" aria-label="Use two-column layout">2 col</button>
</div>`
    : '';
  const wakeHtml = isSongPage
    ? `<button id="wake-lock-toggle" type="button" hidden aria-pressed="false" title="Keep the screen awake while this song is open">Keep awake</button>`
    : '';
  const metronomeHtml = isSongPage
    ? `<div class="metronome-bar" role="group" aria-label="Metronome">
<button id="metronome-toggle" type="button" aria-pressed="false" aria-label="Start metronome">Click</button>
<span id="metronome-pulse" class="metronome-pulse" aria-hidden="true"></span>
<button id="metronome-slower" type="button" aria-label="Decrease tempo">&minus;</button>
<input id="metronome-bpm" type="number" min="${BPM_MIN}" max="${BPM_MAX}" step="1" inputmode="numeric" aria-label="Tempo in beats per minute" value="${clampBpm(defaultBpm)}">
<button id="metronome-faster" type="button" aria-label="Increase tempo">&plus;</button>
<button id="metronome-tap" type="button" aria-label="Tap tempo">Tap</button>
<button id="metronome-accent" type="button" aria-pressed="true" aria-label="Turn off beat 1 accent">Accent</button>
</div>`
    : '';
  const groups = [transposeBarHtml, viewBarHtml, fontBarHtml, wakeHtml, metronomeHtml, autoscrollBarHtml].filter(Boolean);
  const controlInner = groups.join('<span class="control-divider"></span>');
  const controlBarsHtml = isSongPage
    ? `<div class="song-control-bars"><div class="song-control-bar" role="group" aria-label="Song controls">${controlInner}</div></div>`
    : '';
  const setlistButton = isSongPage
    ? `<button id="setlist-toggle" type="button" aria-pressed="false" aria-label="Add this song to the setlist">&#9734;</button>`
    : '';
  const bodyAttrs = isSongPage
    ? ` data-slug="${escapeHtml(slug || '')}" data-title="${escapeHtml(title)}" data-default-bpm="${clampBpm(defaultBpm)}" data-key="${escapeHtml(key || '')}"`
    : '';
  const songScripts = isSongPage
    ? `${hasChords ? '<script src="../chord-diagram-runtime.js"></script>\n' : ''}${CHORD_TOOLTIP_SCRIPT}\n${SPOTIFY_EMBED_SCRIPT}\n${TRANSPOSE_SCRIPT}\n${NASHVILLE_SCRIPT}\n${VIEW_SCRIPT}\n${FONT_SCRIPT}\n${WAKE_SCRIPT}\n${METRONOME_SCRIPT}\n${AUTOSCROLL_SCRIPT}\n${SETLIST_SCRIPT}\n${PRACTICE_SCRIPT}\n${PWA_SCRIPT}`
    : `${SEARCH_SCRIPT}\n${SETLIST_SCRIPT}\n${PRACTICE_SCRIPT}\n${PWA_SCRIPT}`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<meta name="description" content="${desc}">
<meta name="theme-color" content="#b68235">
<meta property="og:type" content="website">
<meta property="og:title" content="${escapeHtml(title)}">
<meta property="og:description" content="${desc}">
<link rel="icon" href="${FAVICON_HREF}">
<link rel="manifest" href="${manifestHref}">
<link rel="apple-touch-icon" href="${isSongPage ? '../icon-192.png' : 'icon-192.png'}">
<link rel="stylesheet" href="${stylesheetHref}">
<script>
(function () {
  var stored = localStorage.getItem('theme');
  if (stored === 'dark' || stored === 'light') {
    document.documentElement.setAttribute('data-theme', stored);
  }
  var fontScale = parseFloat(localStorage.getItem(${JSON.stringify(FONT_SCALE_KEY)}));
  if (!isNaN(fontScale)) {
    var clamped = Math.min(${FONT_SCALE_MAX}, Math.max(${FONT_SCALE_MIN}, Math.round(fontScale * 10) / 10));
    document.documentElement.style.setProperty('--song-font-scale', String(clamped));
  }
  if (localStorage.getItem(${JSON.stringify(PERFORMANCE_KEY)}) === '1') {
    document.documentElement.classList.add('performance-mode');
  }
  if (localStorage.getItem(${JSON.stringify(COLUMNS_KEY)}) === '1') {
    document.documentElement.classList.add('columns-2');
  }
})();
</script>
</head>
<body${bodyAttrs}>
<header class="site-header">
${header}
${setlistButton}
<button id="scroll-top" type="button" aria-label="Scroll to top">${SCROLL_TOP_ICON}</button>
<button id="theme-toggle" type="button" aria-label="Toggle dark mode"></button>
</header>
<main${isSongPage ? ` class="has-autoscroll${hasChords ? ' has-transpose' : ''}"` : ''}>
${bodyHtml}
</main>
${controlBarsHtml}
<div id="offline-indicator" class="offline-indicator" hidden>Offline</div>
<script>
(function () {
  var root = document.documentElement;
  var btn = document.getElementById('theme-toggle');
  var ICONS = ${JSON.stringify(THEME_TOGGLE_ICONS)};
  function effectiveTheme() {
    return root.getAttribute('data-theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  }
  function render() {
    btn.innerHTML = effectiveTheme() === 'dark' ? ICONS.sun : ICONS.moon;
  }
  render();
  btn.addEventListener('click', function () {
    var next = effectiveTheme() === 'dark' ? 'light' : 'dark';
    root.setAttribute('data-theme', next);
    localStorage.setItem('theme', next);
    render();
  });
})();
</script>
${SCROLL_TOP_SCRIPT}
${songScripts}
</body>
</html>
`;
}

function letterFor(title) {
  const ch = title.trim().charAt(0).toUpperCase();
  return /[A-Z]/.test(ch) ? ch : '#';
}

function songBadgeHtml(genre, key, tags, played, tempo) {
  const tagList = tags || [];
  const playedList = played || [];
  const badges = [
    genre ? `<span class="genre-badge">${escapeHtml(genre)}</span>` : '',
    key ? `<span class="key-badge" data-original-key="${escapeHtml(key)}">Key of ${escapeHtml(key)}</span>` : '',
    tempo ? `<span class="tempo-badge">${escapeHtml(String(tempo))} BPM</span>` : '',
    ...tagList.map((tag) => `<span class="tag-badge">${escapeHtml(tag)}</span>`),
    playedList.length ? `<span class="played-badge">Played ${escapeHtml(playedList.join(', '))}</span>` : '',
  ].filter(Boolean).join('');
  return badges ? `<p class="song-badges">${badges}</p>` : '';
}

function buildTagFilterHtml(entries) {
  const counts = new Map();
  entries.forEach((entry) => {
    (entry.tags || []).forEach((tag) => counts.set(tag, (counts.get(tag) || 0) + 1));
  });
  const tags = [...counts.keys()].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));
  if (tags.length === 0) return '';
  const buttons = tags
    .map((tag) => `<button type="button" data-tag="${escapeHtml(tag)}" aria-pressed="false">${escapeHtml(tag)} <span class="n">${counts.get(tag)}</span></button>`)
    .join('\n');
  return `<div class="tag-filter" role="group" aria-label="Filter by tag">${buttons}</div>\n`;
}

function buildIndexPage(entries) {
  // group alphabetically by title's first letter; non-letters bucket under "#"
  const byLetter = new Map();
  entries.forEach((e) => {
    const letter = letterFor(e.title);
    if (!byLetter.has(letter)) byLetter.set(letter, []);
    byLetter.get(letter).push(e);
  });
  const letters = ['#', ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ".split('')];
  const present = letters.filter((l) => byLetter.has(l));

  const jumpHtml = letters
    .map((l) => (byLetter.has(l) ? `<a href="#letter-${l === '#' ? 'num' : l}">${l}</a>` : `<span>${l}</span>`))
    .join('');

  const groupsHtml = present
    .map((letter) => {
      const rows = byLetter.get(letter)
        .map(({ title, artist, genre, key, slug, tags, played }) => {
          const tagList = tags || [];
          const playedList = played || [];
          const meta = [
            genre ? `<span class="genre">${escapeHtml(genre)}</span>` : '',
            key ? `<span class="key">Key ${escapeHtml(key)}</span>` : '',
            ...tagList.map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`),
            playedList.length ? `<span class="played">${escapeHtml(`Played ${playedList.join(', ')}`)}</span>` : '',
            `<span class="practice-status-badge" hidden></span>`,
            `<span class="practice-notes-badge" hidden>Notes</span>`,
          ].filter(Boolean).join('');
          return `<li data-title="${escapeHtml(title.toLowerCase())}" data-artist="${escapeHtml(artist.toLowerCase())}" data-genre="${escapeHtml(genre)}" data-key="${escapeHtml(key || '')}" data-tags="${escapeHtml(tagList.join(','))}" data-played="${escapeHtml(playedList.join(','))}" data-slug="${escapeHtml(slug)}" data-practice="" data-notes=""><button type="button" class="setlist-star" data-slug="${escapeHtml(slug)}" data-label="${escapeHtml(title)}" aria-pressed="false" aria-label="Add ${escapeHtml(title)} to the setlist">&#9734;</button><a href="songs/${slug}.html"><span class="title-wrap"><span class="title">${escapeHtml(title)}</span>${meta ? `<span class="meta">${meta}</span>` : ''}</span>${artist ? `<span class="artist">${escapeHtml(artist)}</span>` : ''}</a></li>`;
        })
        .join('\n');
      const anchorId = letter === '#' ? 'num' : letter;
      return `<section class="letter-group" id="letter-${anchorId}">
<h2>${letter}</h2>
<ul class="song-list" id="song-list">
${rows}
</ul>
</section>`;
    })
    .join('\n');
  // Note: id="song-list" repeats per group intentionally so the existing
  // querySelectorAll('#song-list li') selector in SEARCH_SCRIPT still finds
  // every row across groups (ids aren't unique here, which is harmless for
  // a read-only selector but flag if you add code relying on getElementById).

  // Only render a pill for genres actually present in the collection, in GENRES order,
  // so an empty bucket (e.g. no Country songs yet) doesn't show up as a dead filter.
  const genreCounts = new Map();
  entries.forEach((e) => genreCounts.set(e.genre, (genreCounts.get(e.genre) || 0) + 1));
  const genreFilterHtml = GENRES.filter((g) => genreCounts.has(g))
    .map((g) => `<button type="button" data-genre="${escapeHtml(g)}" aria-pressed="false">${escapeHtml(g)} <span class="n">${genreCounts.get(g)}</span></button>`)
    .join('\n');

  const keyCounts = new Map();
  entries.forEach((e) => {
    if (e.key) keyCounts.set(e.key, (keyCounts.get(e.key) || 0) + 1);
  });
  const keyFilterHtml = sortKeys([...keyCounts.keys()])
    .map((k) => `<button type="button" data-key="${escapeHtml(k)}" aria-pressed="false">${escapeHtml(k)} <span class="n">${keyCounts.get(k)}</span></button>`)
    .join('\n');

  const bodyHtml = `<h1 class="page-title">Song Index</h1>
<div class="search-wrap">
<input type="search" id="song-search" placeholder="Search by title, artist, tag, or date&hellip;" aria-label="Search songs by title, artist, tag, or date">
<p id="song-count">${entries.length} songs.</p>
</div>
<div class="genre-filter" role="group" aria-label="Filter by genre">${genreFilterHtml}</div>
${buildTagFilterHtml(entries)}<div class="key-filter" role="group" aria-label="Filter by key">${keyFilterHtml}</div>
<div class="practice-filter" role="group" aria-label="Filter by practice status">
<button type="button" data-practice="all" aria-pressed="true">All</button>
<button type="button" data-practice="needs-work" aria-pressed="false">Needs work <span class="n">0</span></button>
<button type="button" data-practice="stage-ready" aria-pressed="false">Stage-ready <span class="n">0</span></button>
<button type="button" data-practice="has-notes" aria-pressed="false">Has notes <span class="n">0</span></button>
</div>
<div class="practice-io">
<button type="button" id="practice-export">Export practice data</button>
<button type="button" class="practice-import-btn" id="practice-import-btn">Import practice data</button>
<input type="file" id="practice-import" accept="application/json,.json" aria-label="Import practice data JSON">
<label class="practice-replace"><input type="checkbox" id="practice-import-replace"> Replace existing</label>
<p id="practice-io-status" role="status" hidden></p>
</div>
<div class="setlist-bar">
<button type="button" id="setlist-filter" aria-pressed="false" aria-controls="setlist-panel">Setlist <span class="n" id="setlist-count">0</span></button>
</div>
<section id="setlist-panel" class="setlist-panel" hidden>
<div class="setlist-head"><h2>Setlist</h2><div class="setlist-actions"><button type="button" id="setlist-copy">Copy link</button><a id="setlist-print" href="setlist.html">Print / PDF</a><button type="button" id="setlist-clear">Clear</button></div></div>
<div id="setlist-shared" class="setlist-shared" hidden>
<p id="setlist-shared-text">Shared setlist</p>
<div class="setlist-shared-actions">
<button type="button" id="setlist-import">Save to my setlist</button>
<button type="button" id="setlist-replace">Replace my setlist</button>
<button type="button" id="setlist-dismiss-shared">Dismiss</button>
</div>
</div>
<p id="setlist-copy-status" role="status" hidden></p>
<p id="setlist-empty">Star songs to build a Sunday set. Order here is your running order.</p>
<ol id="setlist-list"></ol>
</section>
<nav class="az-jump" aria-label="Jump to letter">${jumpHtml}</nav>
<p id="no-results">No songs match your search.</p>
${groupsHtml}`;
  return pageShell({
    title: 'Song Index',
    bodyHtml,
    isSongPage: false,
    description: `${entries.length} personal chord/lyric lead sheets, searchable by title, artist, tag, or play date and filterable by genre, tag, key, and practice status.`,
  });
}

function buildSetlistPage(entries) {
  const catalog = {};
  entries.forEach((entry) => {
    catalog[entry.slug] = { title: entry.title, artist: entry.artist || '' };
  });
  const bodyHtml = `<div class="setlist-print-bar">
<a href="index.html">&larr; Song list</a>
<button type="button" id="setlist-print-now">Print / PDF</button>
<p id="setlist-print-status" role="status">Loading setlist&hellip;</p>
</div>
<div id="setlist-print-root"></div>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Print setlist</title>
<meta name="description" content="Printable lead-sheet setlist.">
<meta name="theme-color" content="#b68235">
<link rel="icon" href="${FAVICON_HREF}">
<link rel="manifest" href="manifest.webmanifest">
<link rel="apple-touch-icon" href="icon-192.png">
<link rel="stylesheet" href="style.css">
<script>
(function () {
  var stored = localStorage.getItem('theme');
  if (stored === 'dark' || stored === 'light') {
    document.documentElement.setAttribute('data-theme', stored);
  }
})();
</script>
</head>
<body data-setlist-print="true">
<header class="site-header">
<a class="back" href="index.html">&larr; Song list</a>
<button id="theme-toggle" type="button" aria-label="Toggle dark mode"></button>
</header>
<main>
${bodyHtml}
</main>
<div id="offline-indicator" class="offline-indicator" hidden>Offline</div>
<script>
${parseSetlistParam.toString()}
(function () {
  var CATALOG = ${JSON.stringify(catalog)};
  var KEY = ${JSON.stringify(SETLIST_KEY)};
  var root = document.getElementById('setlist-print-root');
  var status = document.getElementById('setlist-print-status');
  var printBtn = document.getElementById('setlist-print-now');

  function localSetlist() {
    try {
      var value = JSON.parse(localStorage.getItem(KEY));
      return Array.isArray(value) ? value.filter(function (slug) { return typeof slug === 'string' && slug; }) : [];
    } catch (e) {
      return [];
    }
  }

  function requestedSlugs() {
    var params = new URLSearchParams(window.location.search);
    var fromUrl = params.has('setlist') ? parseSetlistParam(params.get('setlist')) : [];
    var slugs = fromUrl.length ? fromUrl : localSetlist();
    return slugs.filter(function (slug) { return !!CATALOG[slug]; });
  }

  function songUrl(slug) {
    return 'songs/' + encodeURIComponent(slug) + '.html';
  }

  function renderSong(slug, html) {
    var doc = new DOMParser().parseFromString(html, 'text/html');
    var article = document.createElement('article');
    article.className = 'setlist-print-song';
    article.setAttribute('data-slug', slug);
    var title = doc.querySelector('h1.title');
    var subtitle = doc.querySelector('h2.subtitle');
    var keyBadge = doc.querySelector('.key-badge');
    var sheet = doc.querySelector('.chord-sheet');
    if (title) article.appendChild(title.cloneNode(true));
    if (subtitle) article.appendChild(subtitle.cloneNode(true));
    if (keyBadge) {
      var badges = document.createElement('p');
      badges.className = 'song-badges';
      badges.appendChild(keyBadge.cloneNode(true));
      article.appendChild(badges);
    }
    if (sheet) article.appendChild(sheet.cloneNode(true));
    else {
      var missing = document.createElement('p');
      missing.textContent = 'Could not load this song.';
      article.appendChild(missing);
    }
    return article;
  }

  var slugs = requestedSlugs();
  if (!slugs.length) {
    status.textContent = 'No songs in this setlist.';
    return;
  }
  status.textContent = 'Loading ' + slugs.length + ' song' + (slugs.length === 1 ? '' : 's') + '…';
  Promise.all(slugs.map(function (slug) {
    return fetch(songUrl(slug)).then(function (response) {
      if (!response.ok) throw new Error('missing');
      return response.text();
    }).then(function (html) {
      return { slug: slug, html: html };
    }).catch(function () {
      return { slug: slug, html: '' };
    });
  })).then(function (songs) {
    songs.forEach(function (song) {
      root.appendChild(renderSong(song.slug, song.html));
    });
    status.textContent = songs.length + ' song' + (songs.length === 1 ? '' : 's') + ' in setlist order.';
  });

  if (printBtn) printBtn.addEventListener('click', function () { window.print(); });
})();
</script>
<script>
(function () {
  var root = document.documentElement;
  var btn = document.getElementById('theme-toggle');
  var ICONS = ${JSON.stringify(THEME_TOGGLE_ICONS)};
  function effectiveTheme() {
    return root.getAttribute('data-theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  }
  function render() {
    btn.innerHTML = effectiveTheme() === 'dark' ? ICONS.sun : ICONS.moon;
  }
  render();
  btn.addEventListener('click', function () {
    var next = effectiveTheme() === 'dark' ? 'light' : 'dark';
    root.setAttribute('data-theme', next);
    localStorage.setItem('theme', next);
    render();
  });
})();
</script>
${PWA_SCRIPT}
</body>
</html>
`;
}

function songNavHtml(prev, next) {
  const prevHtml = prev
    ? `<a href="${prev.slug}.html"><span class="dir">&larr; Prev</span><span class="nav-title">${escapeHtml(prev.title)}</span></a>`
    : '<span></span>';
  const nextHtml = next
    ? `<a class="next" href="${next.slug}.html"><span class="dir">Next &rarr;</span><span class="nav-title">${escapeHtml(next.title)}</span></a>`
    : '<span></span>';
  return `<nav class="song-nav" aria-label="Song navigation">${prevHtml}${nextHtml}</nav>`;
}

const PWA_SCRIPT = `<script>
(function () {
  var indicator = document.getElementById('offline-indicator');
  var fromCache = false;
  function render() {
    if (!indicator) return;
    var offline = navigator.onLine === false || fromCache;
    indicator.hidden = !offline;
    indicator.textContent = navigator.onLine === false ? 'Offline' : 'Cached';
  }
  window.addEventListener('online', function () { fromCache = false; render(); });
  window.addEventListener('offline', render);
  if (navigator.serviceWorker) {
    navigator.serviceWorker.addEventListener('message', function (event) {
      if (event.data && event.data.type === 'from-cache') {
        fromCache = true;
        render();
      }
    });
    var swUrl = document.body.hasAttribute('data-slug') ? '../sw.js' : './sw.js';
    navigator.serviceWorker.register(swUrl).catch(function () {});
  }
  render();
})();
</script>`;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (width * 4 + 1);
    raw[rowStart] = 0;
    rgba.copy(raw, rowStart + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function drawAppIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const radius = size * 0.22;
  function setPixel(x, y, r, g, b, a) {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const i = (y * size + x) * 4;
    rgba[i] = r;
    rgba[i + 1] = g;
    rgba[i + 2] = b;
    rgba[i + 3] = a;
  }
  function inRoundedRect(x, y) {
    const min = 0;
    const max = size - 1;
    const cx = Math.min(Math.max(x, min + radius), max - radius);
    const cy = Math.min(Math.max(y, min + radius), max - radius);
    const dx = x - cx;
    const dy = y - cy;
    return dx * dx + dy * dy <= radius * radius;
  }
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (inRoundedRect(x + 0.5, y + 0.5)) setPixel(x, y, 182, 130, 53, 255);
      else setPixel(x, y, 0, 0, 0, 0);
    }
  }
  const cream = [253, 248, 240];
  const noteX = Math.round(size * 0.38);
  const noteY = Math.round(size * 0.70);
  const noteR = Math.round(size * 0.12);
  for (let y = noteY - noteR; y <= noteY + noteR; y += 1) {
    for (let x = noteX - Math.round(noteR * 1.25); x <= noteX + Math.round(noteR * 1.25); x += 1) {
      const dx = (x - noteX) / 1.25;
      const dy = y - noteY;
      if (dx * dx + dy * dy <= noteR * noteR) setPixel(x, y, cream[0], cream[1], cream[2], 255);
    }
  }
  const stemX = Math.round(size * 0.50);
  const stemTop = Math.round(size * 0.22);
  const stemW = Math.max(2, Math.round(size * 0.06));
  for (let y = stemTop; y <= noteY; y += 1) {
    for (let x = stemX; x < stemX + stemW; x += 1) setPixel(x, y, cream[0], cream[1], cream[2], 255);
  }
  for (let y = stemTop; y < stemTop + Math.round(size * 0.18); y += 1) {
    const t = (y - stemTop) / Math.max(1, Math.round(size * 0.18));
    const flagW = Math.round(size * 0.18 * (1 - t * 0.35));
    for (let x = stemX; x < stemX + flagW; x += 1) setPixel(x, y, cream[0], cream[1], cream[2], 255);
  }
  return encodePng(size, size, rgba);
}

function pngSize(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 24) return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

function buildManifest() {
  return `${JSON.stringify({
    name: 'Lead Sheets',
    short_name: 'Lead Sheets',
    start_url: './',
    scope: './',
    display: 'standalone',
    theme_color: '#b68235',
    background_color: '#f3f2f2',
    icons: [
      { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
  }, null, 2)}\n`;
}

function listPrecacheUrls(songSlugs) {
  return [
    './',
    './index.html',
    './setlist.html',
    './style.css',
    './chord-diagram-runtime.js',
    './manifest.webmanifest',
    './icon-192.png',
    './icon-512.png',
    ...songSlugs.map((slug) => `./songs/${slug}.html`),
  ];
}

function contentHashForSite(filePaths) {
  const hash = crypto.createHash('sha256');
  filePaths.slice().sort().forEach((filePath) => {
    hash.update(path.relative(OUT_DIR, filePath));
    hash.update(fs.readFileSync(filePath));
  });
  return hash.digest('hex').slice(0, 12);
}

function buildServiceWorker(cacheVersion, precacheUrls) {
  return `/* Lead Sheets offline cache ${cacheVersion} */
const CACHE_NAME = 'lead-sheets-${cacheVersion}';
const PRECACHE_URLS = ${JSON.stringify(precacheUrls, null, 2)};
const BATCH_SIZE = 40;

function notifyClients(message) {
  return self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (clients) {
    clients.forEach(function (client) { client.postMessage(message); });
  });
}

function precacheInBatches(cache, urls) {
  var chain = Promise.resolve();
  for (var i = 0; i < urls.length; i += BATCH_SIZE) {
    (function (batch) {
      chain = chain.then(function () {
        return Promise.all(batch.map(function (url) {
          return fetch(url, { cache: 'reload' }).then(function (response) {
            if (!response.ok) throw new Error('precache failed for ' + url);
            return cache.put(url, response);
          });
        }));
      });
    })(urls.slice(i, i + BATCH_SIZE));
  }
  return chain;
}

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return precacheInBatches(cache, PRECACHE_URLS);
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (key) {
        return key !== CACHE_NAME;
      }).map(function (key) { return caches.delete(key); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (event) {
  var request = event.request;
  if (request.method !== 'GET') return;
  var url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith(
    caches.open(CACHE_NAME).then(function (cache) {
      return cache.match(request, { ignoreSearch: true }).then(function (cached) {
        var networked = fetch(request).then(function (response) {
          if (response && response.ok) cache.put(request, response.clone());
          return response;
        }).catch(function () { return cached; });
        if (cached) {
          if (request.mode === 'navigate') notifyClients({ type: 'from-cache' });
          return cached;
        }
        return networked;
      });
    })
  );
});
`;
}

function writePwaAssets(songSlugs) {
  fs.writeFileSync(path.join(OUT_DIR, 'icon-192.png'), drawAppIcon(192));
  fs.writeFileSync(path.join(OUT_DIR, 'icon-512.png'), drawAppIcon(512));
  fs.writeFileSync(path.join(OUT_DIR, 'manifest.webmanifest'), buildManifest());
  const hashedFiles = [
    path.join(OUT_DIR, 'index.html'),
    path.join(OUT_DIR, 'setlist.html'),
    path.join(OUT_DIR, 'style.css'),
    path.join(OUT_DIR, 'chord-diagram-runtime.js'),
    path.join(OUT_DIR, 'manifest.webmanifest'),
    path.join(OUT_DIR, 'icon-192.png'),
    path.join(OUT_DIR, 'icon-512.png'),
    ...songSlugs.map((slug) => path.join(SONGS_DIR, `${slug}.html`)),
  ];
  const cacheVersion = contentHashForSite(hashedFiles);
  const precacheUrls = listPrecacheUrls(songSlugs);
  fs.writeFileSync(path.join(OUT_DIR, 'sw.js'), buildServiceWorker(cacheVersion, precacheUrls));
  return { cacheVersion, precacheUrls };
}

function main() {
  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(SONGS_DIR, { recursive: true });

  const files = listSongFiles();
  const knownSlugs = new Set(files.map(slugFor));
  const spotifyLinks = loadSpotifyLinks();
  const entries = [];
  const catalogChordNames = new Set();

  files.forEach((filename) => {
    const rawContent = fs.readFileSync(path.join(SHEETS_DIR, filename), 'utf8');
    const { replaced: content, tabs } = extractTabs(separateSectionDirectives(rawContent));
    let song;
    try {
      song = new ChordProParser().parse(content);
    } catch (e) {
      console.error(`build-site: skipping ${filename}, failed to parse: ${e.message}`);
      return;
    }
    const slug = slugFor(filename);
    const title = song.title || filename;
    const artist = song.subtitle || '';
    const genre = song.metadata.getSingle('genre') || '';
    const key = songKey(song);
    const { tags, played } = readSheetMeta(rawContent);
    const tempo = readSongTempo(rawContent);
    const defaultBpm = tempo || BPM_DEFAULT;
    // HtmlDivFormatter's own output already includes <h1 class="title"> (and
    // <h2 class="subtitle"> when present) ahead of the chord sheet, so we
    // only need to splice in the divider rather than render our own heading
    // (which would duplicate the formatter's). The formatter also rewrites
    // suffixes (Cadd9 → C(9), Fmaj7 → Fma7), so diagrams are built for both
    // the source names and the names that actually appear in the HTML.
    const definitions = parseDefinesFromSheet(rawContent);
    const originalChords = song.getChords();
    let chordSheetHtml = injectTabs(new HtmlDivFormatter().format(song), tabs);
    const renderedNames = [...chordSheetHtml.matchAll(/<div class="chord">([^<]*)<\/div>/g)]
      .map((match) => match[1])
      .filter(Boolean);
    const chordNames = [...new Set([...originalChords, ...renderedNames])];
    chordNames.forEach((name) => catalogChordNames.add(name));
    const hasChords = chordNames.length > 0;
    const diagrams = buildChordDiagrams(chordNames, definitions);
    const diagramsStrip = buildChordDiagramsStrip(originalChords, diagrams);
    chordSheetHtml = markLongComments(linkChordproReferences(injectChordData(chordSheetHtml, diagrams), knownSlugs));
    const spotify = spotifyLinks[filename];
    const spotifyContentHtml = spotify
      ? `<a href="${escapeHtml(spotify.url)}" target="_blank" rel="noopener"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 0C5.4 0 0 5.4 0 12s5.4 12 12 12 12-5.4 12-12S18.66 0 12 0zm5.521 17.34c-.24.359-.66.48-1.021.24-2.82-1.74-6.36-2.101-10.561-1.141-.418.122-.779-.179-.899-.539-.12-.421.18-.78.54-.9 4.56-1.021 8.52-.6 11.64 1.32.42.18.479.659.301 1.02zm1.44-3.3c-.301.42-.841.6-1.262.3-3.239-1.98-8.159-2.58-11.939-1.38-.479.12-1.02-.12-1.14-.6-.12-.48.12-1.021.6-1.141C9.6 9.9 15 10.561 18.72 12.84c.361.181.54.78.241 1.2zm.12-3.36C15.24 8.4 8.82 8.16 5.16 9.301c-.6.179-1.2-.181-1.38-.721-.18-.601.18-1.2.72-1.381 4.26-1.26 11.28-1.02 15.721 1.621.539.3.719 1.02.42 1.56-.299.421-1.02.599-1.559.3z"/></svg>Listen on Spotify</a><button type="button" class="spotify-play-btn" data-track-id="${escapeHtml(spotify.id)}">&#9654; Play preview</button>`
      : '';
    const capoFretHtml = hasChords
      ? `<span id="capo-fret-pill" class="capo-fret-pill" hidden>Capo Fret <span id="capo-fret-value"></span></span>`
      : '';
    const spotifyLinkHtml = (spotifyContentHtml || capoFretHtml)
      ? `<p class="spotify-link">${spotifyContentHtml}${capoFretHtml}</p>${spotify ? '<div class="spotify-embed" hidden></div>' : ''}`
      : '';
    const badgeHtml = songBadgeHtml(genre, key, tags, played, tempo);
    const bodyHtml = chordSheetHtml.replace(
      '<div class="chord-sheet">',
      `${badgeHtml}${PRACTICE_PANEL_HTML}<hr class="song-divider">\n${spotifyLinkHtml}\n${diagramsStrip}\n<div class="chord-sheet">`
    );
    entries.push({ title, artist, genre, key, slug, tags, played, tempo, defaultBpm, bodyHtml, hasChords });
  });

  entries.sort((a, b) => a.title.localeCompare(b.title));

  // Written after sorting so each page can link to its alphabetical
  // neighbors (prev/next nav), letting you flip through songs in order
  // without returning to the index each time.
  entries.forEach((entry, i) => {
    const prev = i > 0 ? entries[i - 1] : null;
    const next = i < entries.length - 1 ? entries[i + 1] : null;
    const bodyHtml = entry.bodyHtml + songNavHtml(prev, next);
    const description = `Chords and lyrics for "${entry.title}"${entry.artist ? ` by ${entry.artist}` : ''}.`;
    fs.writeFileSync(
      path.join(SONGS_DIR, `${entry.slug}.html`),
      pageShell({
        title: entry.title,
        bodyHtml,
        isSongPage: true,
        description,
        hasChords: entry.hasChords,
        slug: entry.slug,
        defaultBpm: entry.defaultBpm,
        key: entry.key,
      })
    );
  });

  fs.writeFileSync(path.join(OUT_DIR, 'index.html'), buildIndexPage(entries));
  fs.writeFileSync(path.join(OUT_DIR, 'setlist.html'), buildSetlistPage(entries));
  const diagramCatalog = buildDiagramPositionCatalog(collectTransposedChordNames([...catalogChordNames]));
  fs.writeFileSync(path.join(OUT_DIR, 'chord-diagram-runtime.js'), buildClientDiagramRuntime(diagramCatalog));

  // formatterCss first, CHROME_CSS second: our selectors are equally specific
  // to the formatter's own defaults, so ours must come last in the cascade
  // to win (the original script had these reversed, which is why chord
  // color / spacing were relying on being first — kept correct here).
  const formatterCss = new HtmlDivFormatter().cssString('.chord-sheet');
  fs.writeFileSync(path.join(OUT_DIR, 'style.css'), `${formatterCss}\n${CHROME_CSS}`);
  fs.writeFileSync(path.join(OUT_DIR, '.nojekyll'), '');
  const pwa = writePwaAssets(entries.map((entry) => entry.slug));

  console.log(`build-site: wrote ${entries.length} song pages + index.html to ${path.relative(ROOT, OUT_DIR)}/`);
  console.log(`build-site: precached ${pwa.precacheUrls.length} files in lead-sheets-${pwa.cacheVersion}`);
}

if (require.main === module) main();

module.exports = {
  capoFretForOffset,
  linkChordproReferences,
  separateSectionDirectives,
  clampFontScale,
  clampBpm,
  bpmFromTapTimes,
  sortKeys,
  installChordTooltips,
  CHROME_CSS,
  CHORD_TOOLTIP_SCRIPT,
  songBadgeHtml,
  buildIndexPage,
  buildSetlistPage,
  parseSetlistParam,
  SETLIST_KEY,
  SETLIST_SCRIPT,
  buildTagFilterHtml,
  PRACTICE_KEY,
  PRACTICE_PANEL_HTML,
  PRACTICE_SCRIPT,
  compareChordDiagramNames,
  sortedDiagramChordNames,
  buildChordDiagramsStrip,
  TRANSPOSE_SCRIPT,
  NASHVILLE_SCRIPT,
  NASHVILLE_KEY,
  transposeDisplayChordName,
  parseSongKey,
  transposeSongKey,
  nashvilleNumberForChord,
  isLongCommentText,
  markLongComments,
  PERFORMANCE_KEY,
  COLUMNS_KEY,
  VIEW_SCRIPT,
  WAKE_SCRIPT,
  METRONOME_SCRIPT,
  BPM_MIN,
  BPM_MAX,
  BPM_DEFAULT,
  PWA_SCRIPT,
  buildManifest,
  drawAppIcon,
  pngSize,
  listPrecacheUrls,
  buildServiceWorker,
};
