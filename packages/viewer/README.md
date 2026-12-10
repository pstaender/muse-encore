# muse-encore-viewer

Show MuseScore files (`.mscz`/`.mscx`) in a web page, like an inline PDF viewer: the pages as MuseScore Studio lays
them out, MuseScore's continuous views, zoom, printing (vector pages), full screen and playback. MusicXML
(`.musicxml`/`.xml`/`.mxl`), MIDI (`.mid`/`.midi`/`.kar`), Capella (`.cap`/`.capx`), Guitar Pro
(`.gtp`/`.gp3`/`.gp4`/`.gp5`/`.gpx`/`.gp`) and Power Tab (`.ptb`) files are imported like MuseScore Studio's File > Open.

It is based on [MuseEncore](https://github.com/pstaender/muse-encore), a TypeScript port of MuseScore Studio's
engraving engine (reference version 4.7.7). Everything runs in the browser; no server is needed.

> **MuseEncore is neither an official MuseScore project nor a fork of MuseScore.** It is an independent
> port of MuseScore Studio's open source code and is not affiliated with or endorsed by MuseScore Limited or the
> MuseScore project. "MuseScore" is used here only to name the original software this project is based on.
>
> **About the name:** "MuseEncore" combines two music terms, "muse" and "encore", which, to the author's understanding,
> are not protected as general terms. Should you nevertheless have (legal) concerns about the name, please first reach
> out to the author at [philipp.staender@gmail.com](mailto:philipp.staender@gmail.com), so that the project can be
> renamed.

## Usage

With a bundler:

```sh
npm install muse-encore-viewer
```

```js
import applyMuseEncoreViewer from 'muse-encore-viewer'

applyMuseEncoreViewer(document.getElementById('score'), 'scores/example.mscz')
```

From a CDN, without a build step:

```html
<div id="score" style="aspect-ratio: 3/4; width: 100%; height: auto;"></div>
<script type="module">
    import applyMuseEncoreViewer from 'https://cdn.jsdelivr.net/npm/muse-encore-viewer@latest/dist/muse-encore-viewer.js'

    applyMuseEncoreViewer('#score', 'scores/example.mscz', { toolbarGroups: { playback: true } })
</script>
```

The viewer fills the element, so give the element a height. Its controls live in a shadow root: the page's styles
do not change them and their styles do not leak into the page. Several viewers can be on one page.

The score is loaded with `fetch`, so a score on another host must allow cross-origin requests. Instead of a URL you can
pass the file's data (`ArrayBuffer`, `Uint8Array`) or a `File`/`Blob`.

## Options

All options with their defaults:

```js
const viewer = applyMuseEncoreViewer(targetElement, pathToMuseScoreFile, {
    centerAndResizeToPage: 1,     // fit this page (1-based) into the view and center it; false: start at the top
    zoom: 'whole-page',           // or 'page-width' or a percentage (100 with centerAndResizeToPage: false)
    continuousView: false,        // 'horizontal', 'vertical', 'window-fit'; false: the page view
    pageOrientation: 'horizontal',// the pages of the page view side by side, or 'vertical'
    twoPages: false,              // facing pages, odd page numbers on the right
    overscroll: undefined,        // how far zoomed-in pages can be moved beyond their edges: % of the view, true: until only a strip is visible (like MuseScore); default: not at all
    toolbarGroups: {
        pageNavigation: true,     // previous / next page, page indicator
        pageView: true,           // view mode (page / continuous views) and page layout
        zoom: true,               // zoom in / out, zoom levels, center measure
        instruments: false,       // the Instruments button: choose the instruments shown (checkboxes, Select all / Unselect all)
        playback: false,          // play / pause, rewind, play position, the mixer (volume, pan, mute, solo per track)
        speedAndMetronome: false, // with playback: the speed (tempo, 10-300 %), the metronome and the count-in
        compare: false,           // compare with another score (side by side with the differences marked, split screen, overlay)
        print: true,              // print button
        fullScreen: true,         // full screen button
        file: false,              // open / close a file, file name, dropping files
    },
    keyboardShortcuts: false,     // MuseScore's shortcuts while the viewer has the focus, and the "?" button
    disableToolbar: false,        // no toolbar at all
    showStatusBar: false,         // the status bar below the score
    metronome: false,             // the metronome during the playback (with speedAndMetronome: the one kept from the last visit)
    countIn: false,               // the count-in clicks before the playback (with speedAndMetronome: the one kept from the last visit)
    comments: true,               // the comments added in MuseEncore: subtle markers that show their text (with **bold**, *italic*, ~~strikethrough~~)
    pageTurnBarsAhead: 2,         // "Early page turns" in playback/playalong: the page is turned early, keeping this many bars ahead visible (1-4); false: follow the cursor like MuseScore Studio
    jumpPreviewInHorizontalView: true, // "Preview repeats and jumps" (continuous view, horizontal): the bar after a repeat or jump is previewed after the bar with the jump (up to 2 bars in advance)
    colorScheme: 'auto',          // 'light', 'dark'; auto: the browser's
    fontsUrl: undefined,          // the fonts directory; default: this package's fonts/ next to dist/
    soundFontUrl: undefined,      // MS Basic.sf3; default: MuseScore's repository (see Playback)
    onLoad: (info) => {},         // { fileName, title, pageCount }
    onError: (error) => {},
})
```

The continuous views are MuseScore's continuous view (horizontal: one long system; vertical: all systems on one long
page). `'window-fit'` (not in MuseScore) lays the score out as wide as the view, without system and page breaks, and
again when the view's size or the zoom changes.

Browsers without the Fullscreen API for elements (Safari on the iPhone) get a full screen button too: the viewer then
fills the browser window instead of the screen (the browser's own bars stay visible) and collapses its toolbar as in
full screen.

## The viewer object

```js
await viewer.ready                 // { fileName, title, pageCount } when the score is shown
await viewer.load('other.mscz')    // another score
await viewer.load(blob, 'song.musicxml') // the file name's suffix selects the format
viewer.pageCount()
viewer.currentPage()               // 1-based
viewer.goToPage(3)
viewer.centerAndResizeToPage(2)
viewer.setZoom(150)                // or 'whole-page', 'page-width'
viewer.setContinuousView('window-fit') // or 'horizontal', 'vertical', false
await viewer.play()                // call it from a user gesture (the browser's autoplay rules)
viewer.pause()
viewer.stop()                      // back to the start
viewer.isPlaying()
viewer.setPlaybackSpeed(0.75)      // 1: the score's tempo (0.1 to 3); another score starts at 1
viewer.playbackSpeed()
viewer.setMetronome(true)
viewer.setCountIn(true)
await viewer.print()
viewer.toggleFullScreen()
viewer.instruments()               // [{ index, name, visible }] of the score's instruments
await viewer.setShownInstruments([0, 2]) // shows only these instruments (null: all); the score is laid out again
await viewer.compareWith('other-version.mscz') // see "Comparing scores"
viewer.closeComparison()
viewer.destroy()
```

## Comparing scores

`viewer.compareWith(source)` (or the Compare button of `toolbarGroups: { compare: true }`) compares the open score (A)
with another one (B), read only, like a text diff: the measures are aligned by their contents (inserted and deleted
measures are found), and the elements only A has are light blue, those only B has a firmer blue, with a light background on the
measures that differ. Three modes:

* side by side: A on the left, B on the right (in the horizontal continuous view: A above B)
* split screen: B over A with a divider that can be moved; A left of it, B right of it (for almost identical scores)
* overlay: B over A with an adjustable opacity (to see differences of the layout)

A and B can be swapped (and so their colors), the arrows go to the previous / next difference, and the page view and
the continuous views work as in the viewer. If the scores have different instruments, a dialog asks which instrument
of B is compared with each instrument of A; the others are hidden. The button closes the comparison.

## Playback

The playback uses MuseScore's MIDI renderer and MuseScore's soundfont "MS Basic.sf3" (MIT license, 51 MB) with the
[SpessaSynth](https://github.com/spessasus/spessasynth_lib) synthesizer. The soundfont is downloaded on the first
playback and kept in the browser's Cache Storage. By default it is loaded from MuseScore's repository at the
reference version (raw.githubusercontent.com); set `soundFontUrl` to serve it yourself.

The Mixer button next to the playback controls (F10 with `keyboardShortcuts`) opens MuseScore's mixer below the
score: volume (fader and dB), pan, mute and solo per instrument and the master volume. It starts with the mixer
settings saved in the .mscz file (audiosettings.json); the changes last while the score is open.

With `toolbarGroups: { playback: true, speedAndMetronome: true }` the playback controls also show the tempo at the play
position (♩ = 120): its button opens the speed popup (10 % to 300 %, like MuseScore's), next to it are the Metronome
and the count-in buttons (MuseScore's "Enable count-in when playing"). The mixer then also has the metronome's strip.
The metronome and the count-in are kept between visits; the speed starts at 100 % with each score.

## Playalong and MIDI input

With `toolbarGroups: { playalong: true }` the toolbar has the Playalong button: it follows the score measure by measure
while the user plays, and highlights the measure. It starts at the paused play position. The notes come from a MIDI
device if the MIDI input is on (the MIDI settings button: "Enable MIDI input", the device; the browser asks for
permission, Safari has no Web MIDI) and otherwise from the microphone (Spotify's
[basic-pitch](https://github.com/spotify/basic-pitch), Apache-2.0, running in a Web Worker). The model and the
detection are loaded on the first start. The model is in `basic-pitch/` next to `dist/`; if you copy only the module,
copy it too and set `noteDetectionUrl`. The browser needs a secure context (HTTPS) for the microphone and for MIDI.

## Fonts

The engraving fonts (Leland, Bravura, Edwin, ... with their licenses) are in `fonts/` and loaded at runtime from the
same place as the module (`../fonts/` relative to `dist/muse-encore-viewer.js`), which works with CDNs that serve the
whole package (jsDelivr, unpkg). If you copy only the module, copy the fonts too and set `fontsUrl`.

## License

GPL-3.0-only, like MuseScore Studio. The fonts have their own licenses (see `fonts/`).

## Building

In the repository: `npm run build:viewer-package` builds this package into `packages/viewer` (the module, its
type declarations, the fonts and the license); then `npm publish` there. `packages/viewer/example/` shows a few
viewers on a page and a configurator of the options (`npm run example:viewer`, then open `/example/?url=<score>`); it is online at
[pstaender.github.io/muse-encore/viewer-package/example/](https://pstaender.github.io/muse-encore/viewer-package/example/).
A select switches the module the page uses: the released version, `@latest` or the build of the repository
(`?module=release`, `latest` or `current`).
