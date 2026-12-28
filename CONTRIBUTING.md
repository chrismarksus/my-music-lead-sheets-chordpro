# Contributing

Personal ChordPro lead sheet collection (lyrics + inline `[Chord]` notation), one file per
song. This doc covers the repo conventions, how the CI lint check works, and what to do
when it fails.

## Conventions

- **Directives: short forms only.** Use `{t:}` `{st:}` `{c:}` `{soc}`/`{eoc}` `{gc:}`
  `{define:}` `{sot}`/`{eot}` — never the long forms (`{title:}`, `{subtitle:}`,
  `{comment:}`, `{start_of_chorus}`, etc.).
- **Every file needs a `{t:}` title.** Add `{st:}` for artist/subtitle when useful.
- **`{meta: tags ...}` and `{meta: played ...}` are optional.** Put them on their own
  lines right after `{meta: genre ...}`. `tags` is a comma-separated list of labels
  (`{meta: tags LBC}` or `{meta: tags LBC, Christmas}`). Use the same spelling and
  casing everywhere — `LBC` and `lbc` are one tag, and lint rejects the split so the
  site's filter pills stay together. `played` is a comma-separated list of real
  calendar dates in `YYYY-MM-DD` form (`{meta: played 2026-12-20}` or
  `{meta: played 2026-12-20, 2027-04-18}`). Sheets that omit either directive are fine.
- **`{tempo:}` is optional.** Use `{tempo: 114}` (or `{meta: tempo 114}`) to pre-fill
  the song page metronome. The value must be an integer BPM from 30 to 240. Sheets
  that omit it start the metronome at 100 BPM.
- **Directives must open and close on the same line.** A `{gc:...}` or `{c:...}` comment
  can't have a line break in the middle of it — the ChordPro parser reads directives
  line-by-line.
- **Filenames are snake_case**, optionally with hyphen-joined segments for disambiguation,
  e.g. `song_title.chordpro` or `song_title-artist_name.chordpro`.
- **Multiple arrangements cross-reference each other.** If you have
  `amazing_grace.chordpro` and `amazing_grace_ii.chordpro`, each should carry a
  `{c:Alternate arrangement — see also X.chordpro}` comment pointing at the other.
  A comment may name more than one file (`see also a.chordpro and b.chordpro`);
  every file in that set has to point back at the others.
- **Same normalized title is a duplicate unless the files cross-reference or name different artists.**
  `npm run check` lowercases each `{t:}` (or `{title:}`), strips accents, drops
  apostrophes, reads `&` as "and", and turns other punctuation into a space.
  `The Heart Of Worship` and `The Heart of Worship` are the same title, and CI
  fails unless every pair of files with that title mutually `{c:...see also ...}`
  each other. A trailing `II`, `2`, or `(EASY)` stays part of the title, so
  `Amazing Grace` and `Amazing Grace II` are not the same title — still
  cross-reference alternate arrangements, but the title check does not force it.
  Two different songs may share a title only when **both** files have a real
  artist in `{st:}` (or `{artist:}` / `{subtitle:}`) and those artists differ
  after the same normalization. A blank `{st:}` does not count. Neither does an
  arrangement note or scripture reference (`A Strangely Dominant Version`,
  `Psalm 51:10-12`, `Traditional`) — the same non-artist `{st:}` values
  `scripts/check-artist-plausibility.js` already ignores. Carl Tuttle's
  `Hosanna` and the other `Hosanna` in this repo are different songs, so each
  carries its own `{st:}`.
- **Never reflow or trim whitespace inside `{sot}`/`{eot}` blocks** — those are ASCII guitar
  tab diagrams; the spacing is the content.
- **`INDEX.md` is generated, not hand-edited.** Run `npm run generate-index` whenever you
  add, rename, or retitle a song (it rebuilds the table from each file's `{t:}`/`{st:}`
  directives). CI runs `npm run check-index` and fails if `INDEX.md` is out of date.
- **`NOTICE.md`** documents that song content is copyrighted material used for personal/
  church purposes, not licensed for redistribution — keep that in mind before adding songs.

## How the CI/CD pipeline works

Every push touching `sheets/**` on `master` also triggers the **Auto-format sheets**
workflow (`.github/workflows/format-sheets.yml`, running `scripts/format-sheets.js`):
it converts any raw `sheets/*.txt` chords-over-lyrics paste (see README's "Adding a song
via the GitHub web UI") into a proper `.chordpro` file, regenerates `INDEX.md`, and
commits the result back to `master` if anything changed. A `.txt` that fails to convert
(most commonly: no `{t:...}` title) is left untouched and this workflow's run goes red
with the reason.

Every push and pull request triggers the **CI** GitHub Actions workflow
(`.github/workflows/lint.yml`), which runs:

```
npm ci
npm run lint
npm run check
npm run check-index
```

A second CI job, `site`, builds the static site and runs the Chrome-backed UX checks:

```
npm ci
npm run build-site
node scripts/test-site-ux.js
```

`scripts/test-site-ux.js` launches headless Chrome/Chromium (`CHROME_PATH`, then
`/usr/bin/google-chrome`, `/usr/local/bin/google-chrome`, `/usr/bin/chromium`, or
`/usr/bin/chromium-browser`) with `--headless=new --no-sandbox --disable-dev-shm-usage`.
The `site` job uses Node 22 because that script talks to Chrome over the global
`WebSocket` API.

`npm run lint` runs [`scripts/lint.js`](scripts/lint.js), which checks every `.chordpro` file in
`sheets/` against the rules listed in that file's header comment (parse validity,
required title, banned long-form directives, balanced `{soc}`/`{eoc}` and `{sot}`/`{eot}`
blocks, balanced chord brackets, snake_case filename, labeled `{sot}` tab systems
that are missing any of the six standard strings, and — only when present —
`{meta: tags}` / `{meta: played}` values). Un-inlined stacked chord-over-lyric
lines are reported as warnings so the two remaining legacy sheets do not fail CI.
The rule list lives in one place —
`scripts/lint.js` — rather than being duplicated here, so it can't drift out of sync with
what the code actually checks.

`npm run check` runs [`scripts/check-consistency.js`](scripts/check-consistency.js), which
checks repo-wide consistency rather than individual files: `INDEX.md` matches the actual
files (no missing/stray rows, no title/artist drift), `{c:...see also X.chordpro}`
cross-references between alternate arrangements point at real filenames (every filename
in the comment, not just the first), there are no byte-identical duplicate `.chordpro`
files, files that share a normalized `{t:}`/`{title:}` either mutually cross-reference
or name different real `{st:}` artists, no unrecognized stray files/directories in the repo
root or in `sheets/`, and every `.chordpro` file is valid UTF-8 with no BOM. As with lint, the
rule list lives in the script's header comment.

`npm run check-index` runs [`scripts/generate-index.js`](scripts/generate-index.js)
`--check`, which regenerates `INDEX.md` in memory from `sheets/*.chordpro` and fails if
that doesn't byte-for-byte match the committed `INDEX.md` — catching not just
missing/stray/drifted rows (which `npm run check` already catches) but also wrong sort
order or hand-typed formatting that doesn't match the generator's output.

If every check passes, CI exits 0 (green). If anything fails, it exits 1 (red) and prints
every violation as `filename:line: message` (or `filename: message` for whole-file issues).

### Running lint and the consistency check locally before you push

```
npm install    # once, or whenever chordsheetjs version changes
npm run lint
npm run check
npm run generate-index
npm run check-index
npm run build-site
node scripts/test-site-ux.js
```

Fix anything they report, then commit.

### Auto-fix on push

`.github/workflows/lint-autofix.yml` runs on every push that touches `sheets/**`. It runs
`npm run lint:fix` (`scripts/lint.js --fix`), which mechanically rewrites long-form
directives to short-form — the only lint rule that's a pure find-and-replace with no
judgment call. If that changes any files, the workflow commits and pushes the fix back as
`github-actions[bot]`. This mainly covers edits made through the GitHub web editor, where
it's easy to type `{title:}` instead of `{t:}` without a local `npm run lint` to catch it.

Every other lint failure (missing title, bad/missing genre, unbalanced blocks or brackets,
non-snake_case filename, parse error) needs a human to supply or correct content, so
`--fix` leaves those alone and `lint.yml` still reports and fails on them normally.

### What to do when CI fails

Read the failing line from the Actions log or the PR check annotation — it's in
`filename:line: message` form. Fixes by category:

| Failure | Fix |
|---|---|
| `ChordPro parse error` | Usually a directive or `[chord]` bracket that isn't closed on the same line. Check the line number for a stray `[`, `]`, or `{`/`}`. |
| `missing required {t:...} title directive` | Add a `{t:Song Title}` line near the top of the file. |
| `long-form directive "{X:}" found` | Replace it with the short form named in the message (e.g. `{title:}` → `{t:}`). |
| `unbalanced {soc}/{eoc}` or `{sot}/{eot}` blocks | You opened a block without closing it (or vice versa) — add the missing tag. |
| `unbalanced [ ] chord brackets on this line` | A `[Chord]` is missing its `[` or `]` on that line. |
| `filename must be snake_case` | Rename the file to lowercase, underscore-separated words (hyphen-joined segments are OK for `song-artist` disambiguation). |
| `{meta: tags ...}` empty, duplicate, or inconsistent casing | List each tag once, non-empty after trimming. Use the casing the message names (for example `LBC`, not `lbc`) so every sheet shares one filter pill. |
| `invalid played date` or empty `{meta: played ...}` | Use real calendar dates as comma-separated `YYYY-MM-DD` values, such as `2026-12-20` or `2026-12-20, 2027-04-18`. `2026-02-30` is rejected. |
| `invalid tempo` or empty `{tempo:}` / `{meta: tempo}` | Use an integer BPM from 30 to 240, such as `{tempo: 114}`. Omit the directive if the song has no set tempo. |
| `{sot} tab system is missing string(s)` | Rewrite the labeled tab as a full 6-string staff (`e|`, `B|`, `G|`, `D|`, `A|`, `E|`). Unused strings stay as dashed lines. Legend lines and chord-label headers inside the block are fine. |
| `stacked chord-over-lyric lines` (warning) | Inline the chords as `[Chord]` in the lyric line. This currently warns on two legacy sheets and does not fail CI. |
| `INDEX.md: missing a row linking to X.chordpro` | Run `npm run generate-index` and commit the result. |
| `INDEX.md:N: links to X.chordpro, which does not exist` | Run `npm run generate-index` and commit the result — the file it points at is gone or renamed. |
| `INDEX.md:N: title/artist "..." doesn't match X.chordpro's {t:.../st:...}` | Run `npm run generate-index` and commit the result. |
| `INDEX.md is out of date with sheets/*.chordpro` | Run `npm run generate-index` and commit the result. |
| `cross-reference points at X.chordpro, which does not exist` | Fix the `{c:...see also X.chordpro}` comment — the referenced file was renamed or removed. Every filename in the comment is checked. |
| `X.chordpro: byte-identical to Y.chordpro` | Likely an accidental duplicate — remove one, or add a `{c:}` cross-reference if they're intentionally meant to be identical starting points. |
| `shares normalized title "..." with Y.chordpro` | Same song under two files: add `{c:Alternate arrangement — see also Y.chordpro}` in **both** (and in every other file in the group). Different songs that happen to share a title: give each a real, different `{st:}` artist. A blank `{st:}`, or one that is only an arrangement note or a scripture reference, does not separate them. |
| `stray file/directory in repo root` | Remove it, or add it to `KNOWN_ROOT_FILES`/`KNOWN_ROOT_DIRS` in `scripts/check-consistency.js` if it's meant to be there. |
| `not valid UTF-8` / `has a UTF-8 byte-order mark` | Re-save the file as plain UTF-8 without a BOM. |

## Adding a new song

1. Copy the structure of an existing file for conventions.
2. Name it `snake_case.chordpro`, adding a `-artist_name` segment only if needed to disambiguate.
3. Run `npm run lint` before committing.
4. Run `npm run generate-index`.

## Adding an alternate arrangement

Name it with an `_ii` or trailing number suffix (e.g. `bad_moon_rising2-...chordpro`), and add a
`{c:Alternate arrangement — see also X.chordpro}` comment in **both** files pointing at each
other. If the `{t:}` titles normalize to the same string, those mutual comments are what
let `npm run check` accept the pair. With three or more arrangements, every file's comment
must name the others.

## Site generation

[`scripts/build-site.js`](scripts/build-site.js) renders every song to HTML (via
`chordsheetjs`'s `HtmlDivFormatter`) into a `_site/` directory: one page per song plus an
`index.html` song list. `_site/` is gitignored — it's a build artifact, never committed.

`index.html` has a live search box (vanilla JS, no dependencies) that filters the song list
by title, artist, tag, play-date year (`2026`), or exact played date (`2026-12-20`) as you
type. Tag pills under the genre pills filter to songs carrying that `{meta: tags}` label.
Search and the tag pills rely on `data-title`/`data-artist`/`data-tags`/`data-played`
attributes written on each `<li>` at build time — if you add a new metadata field to search
on, extend both the `entries` extraction in `main()` and the `data-*` attributes in
`buildIndexPage()`. Tags and played dates also show on the song page next to the genre
and key. A `{tempo:}` value also shows as a BPM badge and pre-fills the metronome.

Song pages have a **Keep awake** toggle (Screen Wake Lock) and a compact metronome
in the bottom toolbar: start/stop, BPM `-`/`+` and direct input, tap tempo, and an
optional beat-1 accent. Keep-awake stays on across songs via `localStorage`. Per-song
BPM tweaks are remembered the same way. Both controls hide when printing.

**Perform** hides tab blocks, long `{c:}` notes, practice notes, diagrams, and other
chrome so the page is mostly chords and lyrics. **2 col** uses a two-column layout
on viewports 768px and wider, keeping each chord/lyric row together; phones stay
one column. Both view choices are stored per device in `localStorage`. Print stays
single-column.

Practice notes and a per-song status (`Needs work` / `Stage-ready`) are stored in
`localStorage` under `lead-sheets-practice`, keyed by song slug so they survive a site
rebuild. The index can filter by that status (and by songs that already have notes),
and Export / Import moves the JSON between devices. Those controls stay client-side;
nothing is written back into the ChordPro files.

The starred setlist lives in `localStorage` under `lead-sheets-setlist`. **Copy link**
encodes that order as `?setlist=slug1,slug2`. Opening a shared link shows the incoming
set without overwriting the device setlist until **Save to my setlist** or **Replace
my setlist**. **Print / PDF** opens `setlist.html`, which loads each song in order
with a page break between songs.

The built site is an installable PWA. `manifest.webmanifest`, `icon-192.png`,
`icon-512.png`, and `sw.js` are generated into `_site/` with relative paths so
GitHub Pages project URLs keep working. The service worker precaches every song
page plus the shared CSS/JS, and a content-hashed cache name drops the previous
cache after a redeploy. An Offline / Cached pill appears when the browser is
offline or a navigation is served from that cache.

### Chord diagrams

[`scripts/chord-diagrams.js`](scripts/chord-diagrams.js) resolves each chord name a song
uses (via `song.getChords()`) to a guitar fingering from
[`@tombatossals/chords-db`](https://www.npmjs.com/package/@tombatossals/chords-db) and
renders it as an inline SVG. `build-site.js` uses this to add, per song page:

- a "chords in this song" strip near the top of the page (one diagram per unique chord, sorted alphabetically)
- a hover/focus/tap tooltip on every chord occurrence in the lyrics, showing that chord's
  diagram

Transposing a song re-resolves both the strip and the inline tooltips for the displayed
chord names, still sorted alphabetically. Resetting transpose to `0` restores the original
diagrams, including any custom `{define:}` voicings from that sheet. A downward transpose
still shows the capo-fret pill; the diagrams follow the chord shapes named on the page.
If a transposed chord has no dictionary voicing, that card shows a short "No diagram"
placeholder instead of dimming the whole strip. The key badge follows the transposed key.

A **123** toggle beside the Transpose controls shows chords as Nashville numbers
(`1`, `2m`, `4`, `1/3`, `♭7`, `♯4`) derived from the song's `{key:}` and the current
transposed key. Diagrams and inline tooltips still resolve the sounding chord names.
The preference is stored in `localStorage` under `lead-sheets-nashville`. Songs with
no `{key:}` keep the toggle disabled and show a tooltip explaining why.

Chord names that don't resolve — exotic alterations, malformed annotations, anything outside
`chords-db`'s vocabulary — are silently skipped on the original-key page (no diagram, no
tooltip); this is intentional, not a bug to chase. `chords-db` is a devDependency used only
at build time, like `chordsheetjs`. The generated site ships a compact shared
`chord-diagram-runtime.js` catalog (generic voicings for names that can appear after
transpose) rather than the full database.

```
npm run build-site
```

`.github/workflows/pages.yml` runs this on every push to `master` and deploys `_site/` to
GitHub Pages via `actions/upload-pages-artifact` + `actions/deploy-pages`. This requires
the repo's **Settings → Pages → Source** to be set to "GitHub Actions" (a one-time manual
step, not something the workflow can do for itself).

## Roadmap

Phase 1 (CI lint), phase 2 (repo consistency scanning + HTML site generation on GitHub
Pages), and phase 3 (migration from `.txt` to the standard `.chordpro` extension for
better interop with ChordPro tooling/apps that key off file extension) are all
implemented.
