// SPDX-License-Identifier: GPL-3.0-only
// MuseEncore Viewer and MuseEncore Editor (started as a copy of the viewer) in headless Chrome: npm run test:e2e
// (needs Google Chrome; CHROME_PATH=<binary> to use another one).
import { existsSync, readFileSync } from 'node:fs'
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core'
import { createServer, type ViteDevServer } from 'vite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { presetNoMigration } from './e2ehelpers'
import { DEMOS, ROOT, TEST_FILES, VTEST, hasSubmodule } from '../helpers'

const CHROME = process.env.CHROME_PATH ?? [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
].find(p => existsSync(p))

// scores are served from a fake host (request interception), like a score on another web server
const SCORES: Record<string, string> = {
    'amazing.mscz': `${DEMOS}/Amazing_grace.mscz`,
    'goldberg.mscz': `${DEMOS}/goldberg.mscz`,
    'twosided.mscz': `${VTEST}/page-numbers-03.mscz`,
    'landscape.mscz': `${VTEST}/mmrest-measure-repeat-custom-staves.mscz`,
    'chopin.mscz': `${TEST_FILES}/Chopin_-_Nocturne_Op_9_No_2_E_Flat_Major.mscz`,
    'onesided.mscz': `${DEMOS}/All_Dudes.mscz`,
    'parts.mscz': `${VTEST}/instrument-names-2.mscz`,
    // import formats
    'hello.musicxml': `${ROOT}MuseScore/src/importexport/musicxml/tests/data/testHello.xml`,
    'lyrics.mid': `${ROOT}MuseScore/src/importexport/midi/tests/midiimport_data/lyrics_voice_1.mid`,
    'test1.cap': `${ROOT}MuseScore/src/importexport/capella/tests/data/test1.cap`,
    'bend.gpx': `${ROOT}MuseScore/src/importexport/guitarpro/tests/data/basic-bend.gpx`,
}
const SCORE_HOST = 'http://scores.test/'

// the viewer's elements are in the shadow root of its component; the editor's in the document
declare global {
    function $v(id: string): HTMLElement | null
    function $vq(selector: string): HTMLElement | null
    function $vqa(selector: string): HTMLElement[]
    function $vbody(): HTMLElement
}
function installHelpers(): void {
    const root = (): ShadowRoot | null | undefined => document.getElementById('app')?.firstElementChild?.shadowRoot
    const w = window as unknown as Record<string, unknown>
    w.$v = (id: string) => root()?.getElementById(id) ?? document.getElementById(id)
    w.$vq = (s: string) => root()?.querySelector(s) ?? document.querySelector(s)
    w.$vqa = (s: string) => [...(root()?.querySelectorAll(s) ?? document.querySelectorAll(s))]
    w.$vbody = () => root()?.querySelector('.viewer') ?? document.body
}

let server: ViteDevServer
let browser: Browser
let base = ''

async function newPage(opts: { colorScheme?: 'light' | 'dark'; delayMs?: number; hasTouch?: boolean } = {}): Promise<{ page: Page; context: BrowserContext }> {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: opts.colorScheme, hasTouch: opts.hasTouch })
    await presetNoMigration(context)
    await context.addInitScript(installHelpers)
    await context.route(`${SCORE_HOST}**`, async route => {
        const name = route.request().url().slice(SCORE_HOST.length)
        if (opts.delayMs) {
            await new Promise(r => setTimeout(r, opts.delayMs))
        }
        await route.fulfill({ body: readFileSync(SCORES[name]), headers: { 'access-control-allow-origin': '*' } })
    })
    const page = await context.newPage()
    page.on('pageerror', e => { throw e })
    return { page, context }
}

async function openScore(page: Page, name: string): Promise<void> {
    await page.goto(`${base}?url=${encodeURIComponent(SCORE_HOST + name)}`)
    await page.waitForFunction(() => /pages?$/.test($v('status')?.textContent ?? '')
        || /\d+ ms$/.test($v('status')?.textContent ?? ''), null, { timeout: 120000 })
    await page.waitForFunction(() => $v('busy')!.hidden)
}

const text = (page: Page, id: string): Promise<string> => page.evaluate(i => $v(i)!.textContent ?? '', id)

/** waits until the page indicator shows `info` (navigation scrolls smoothly) */
const pageInfoIs = (page: Page, info: string): Promise<unknown> =>
    page.waitForFunction(i => ($v('page-info') ?? $vq('.page-info'))!.textContent === i, info, { timeout: 10000 })

/** offset of the page's center from the view's center */
function pageCenterOffset(page: Page, idx = 0): Promise<[number, number]> {
    return page.evaluate((i) => {
        const v = $v('viewport')!.getBoundingClientRect()
        const p = $vqa('.page:not(.placeholder)')[i].getBoundingClientRect()
        // + 0: no -0
        return [Math.round(p.left + p.width / 2 - v.left - v.width / 2) + 0, Math.round(p.top + p.height / 2 - v.top - v.height / 2) + 0]
    }, idx)
}

/**
 * the hand tool: Space + drag (in the editor the default setting "Hold Space and drag to move the score"; in the viewer
 * a plain drag moves the view too), or the middle mouse button in the editor
 */
async function handDrag(page: Page, app: string, dx: number, dy: number, middleButton = false): Promise<void> {
    const space = app === 'viewer' || !middleButton
    await page.mouse.move(640, 400)
    if (space) {
        await page.keyboard.down(' ')
    }
    await page.mouse.down({ button: space ? 'left' : 'middle' })
    for (let i = 1; i <= 10; ++i) {
        await page.mouse.move(640 + dx * i / 10, 400 + dy * i / 10)
    }
    await page.mouse.up({ button: space ? 'left' : 'middle' })
    if (space) {
        await page.keyboard.up(' ')
    }
}

describe.skipIf(!CHROME || !hasSubmodule).each(['viewer', 'editor'])('%s', (app) => {
    // the viewer's toolbar has ids; the editor's toolbars are made of MuseScore's actions
    const editor = app === 'editor'
    const sel = editor ? {
        layoutV: '[data-action="view-pages-vertical"]', spread: '[data-action="view-two-pages"]', zoom: '.zoom-select',
        center: '[data-action="view-center-page"]', fullscreen: '[data-action="fullscreen"]', pageInfo: '.page-info',
    } : {
        layoutV: '#layout-v', spread: '#spread', zoom: '#zoom', center: '#center', fullscreen: '#fullscreen', pageInfo: '#page-info',
    }
    // MuseScore's full screen shortcut on macOS is Ctrl+Cmd+F
    const fullscreenKey = editor && process.platform === 'darwin' ? 'Control+Meta+f' : 'F11'
    beforeAll(async () => {
        server = await createServer({ configFile: `${ROOT}${app}/vite.config.ts`, root: `${ROOT}${app}`, server: { port: 0 }, logLevel: 'error' })
        await server.listen()
        base = server.resolvedUrls!.local[0]
        browser = await chromium.launch({ executablePath: CHROME, headless: true })
    }, 60000)

    afterAll(async () => {
        await browser?.close()
        await server?.close()
    })

    it.runIf(app === 'viewer')('shows the centered drop target without a file and nothing to scroll', async () => {
        const { page, context } = await newPage()
        await page.goto(base)
        await page.waitForFunction(() => $v('status')!.textContent === 'Ready')
        const r = await page.evaluate(() => {
            const v = $v('viewport')!
            const d = $vq('.drop-target')!.getBoundingClientRect()
            const vr = v.getBoundingClientRect()
            return {
                scrollable: [v.scrollWidth - v.clientWidth, v.scrollHeight - v.clientHeight],
                center: [Math.round(d.left + d.width / 2 - vr.left - vr.width / 2), Math.round(d.top + d.height / 2 - vr.top - vr.height / 2)],
            }
        })
        expect(r.scrollable).toEqual([0, 0])
        expect(r.center).toEqual([0, 0])
        await context.close()
    })

    it('shows a blocking loading window while a file is opened', async () => {
        const { page, context } = await newPage({ delayMs: 1500 })
        let chooser = false
        page.on('filechooser', () => { chooser = true })
        await page.goto(`${base}?url=${encodeURIComponent(SCORE_HOST + 'amazing.mscz')}`)
        await page.waitForFunction(() => !$v('busy')!.hidden)
        expect(await text(page, 'busy-title')).toBe('Opening amazing.mscz')
        expect(await text(page, 'busy-detail')).toBe('Downloading…')
        expect(await page.evaluate(() => $v('viewport')!.hasAttribute('inert'))).toBe(true)
        await page.keyboard.press('Control+O') // ignored while busy
        await page.waitForFunction(() => $v('busy')!.hidden, null, { timeout: 60000 })
        expect(chooser).toBe(false)
        expect(await text(page, 'status')).toMatch(/2 pages/)
        await context.close()
    })

    it('opens MusicXML, MIDI, Capella and Guitar Pro files', async () => {
        const { page, context } = await newPage()
        for (const name of ['hello.musicxml', 'lyrics.mid', 'test1.cap', 'bend.gpx']) {
            await openScore(page, name)
            expect(await text(page, 'status')).toMatch(new RegExp(`^${name.replace('.', '\\.')} · \\d+ pages?`))
            expect(await text(page, 'title')).toBe(name.replace(/\.[^.]+$/, ''))
            expect(await page.evaluate(() => $vqa('.page:not(.placeholder)').length)).toBeGreaterThan(0)
        }
        await context.close()
    })

    it('opens a score centered; the viewer remembers it and forgets it when closed, the editor starts with the home screen', async () => {
        const { page, context } = await newPage()
        // the viewer shows its drop target without a score, the editor its home screen
        const noScore = (): Promise<boolean> => page.evaluate((a) => a === 'viewer'
            ? !$v('empty')!.hidden
            : !!$vq('.home') && document.body.dataset.view === 'home', app)
        await openScore(page, 'amazing.mscz')
        expect(await text(page, 'title')).toBe('amazing')
        expect(await page.textContent(sel.pageInfo)).toBe('1 / 2')
        // the viewer (without the option overscroll) cannot move the pages: both pages together are centered
        const [openX, openY] = await pageCenterOffset(page)
        expect(openY).toBe(0)
        expect(openX).toBe(app === 'viewer' ? await page.evaluate(() => -Math.round(($vqa('.page')[0].getBoundingClientRect().width + 24) / 2)) : 0)

        if (app !== 'viewer') {
            // the editor does not open the last score again (a large score or one that crashes it would open every time)
            await page.goto(base)
            await page.waitForSelector('.home')
            await page.waitForTimeout(1500)
            expect(await noScore()).toBe(true)
            await context.close()
            return
        }
        await page.goto(base) // no ?url: the last file is opened again
        await page.waitForFunction(() => /2 pages/.test($v('status')?.textContent ?? ''), null, { timeout: 60000 })
        expect(await text(page, 'title')).toBe('amazing')

        await page.click('#clear')
        expect(await noScore()).toBe(true)
        await page.reload() // at once: the file must not come back
        await page.waitForTimeout(1500)
        expect(await noScore()).toBe(true)
        await context.close()
    }, 120000)

    it('shows pages side by side or vertically and two-page spreads', async () => {
        const { page, context } = await newPage()
        const rects = (): Promise<DOMRect[]> => page.evaluate(() =>
            [...$vqa('.page:not(.placeholder)')].map(p => p.getBoundingClientRect().toJSON() as DOMRect))
        await openScore(page, 'twosided.mscz')
        let r = await rects()
        expect(r[1].left).toBeGreaterThan(r[0].right) // side by side (default)
        await page.click(sel.layoutV)
        r = await rects()
        expect(r[1].top).toBeGreaterThan(r[0].bottom)
        expect(await page.isDisabled(sel.spread)).toBe(false)
        await page.click(sel.spread)
        // page 1 is a right-hand page: [placeholder, 1], [2, 3], [4]
        const spreads = await page.evaluate(() => [...$vqa('.spread')].map(s =>
            [...s.children].map(c => c.classList.contains('placeholder') ? '-' : Number((c as HTMLElement).dataset.page) + 1).join(',')))
        expect(spreads).toEqual(['-,1', '2,3', '4'])
        r = await rects()
        expect(Math.round(r[2].left)).toBe(Math.round(r[1].right)) // facing pages without gap
        expect(await page.textContent(sel.pageInfo)).toBe('1 / 4')
        await page.keyboard.press('ControlOrMeta+PageDown')
        await pageInfoIs(page, '2–3 / 4')

        await openScore(page, 'onesided.mscz')
        expect(await page.isDisabled(sel.spread)).toBe(false) // whatever the score's Two sided setting
        await context.close()
    }, 120000)

    it('navigates and zooms with MuseScore shortcuts and the mouse wheel', async () => {
        const { page, context } = await newPage()
        await openScore(page, 'goldberg.mscz')
        const zoom = (): Promise<string> => page.evaluate(z => ($vq(z) as HTMLSelectElement).selectedOptions[0].textContent ?? '', sel.zoom)
        await page.keyboard.press('ControlOrMeta+0')
        expect(await zoom()).toBe('100%')
        await page.keyboard.press('ControlOrMeta+=')
        expect(await zoom()).toBe('150%')
        await page.keyboard.press('ControlOrMeta+-')
        await page.keyboard.press('ControlOrMeta+-')
        expect(await zoom()).toBe('75%')

        await page.keyboard.press('End')
        await pageInfoIs(page, '119 / 119')
        await page.keyboard.press('Home')
        await pageInfoIs(page, '1 / 119')
        await page.keyboard.press('ControlOrMeta+PageDown')
        await pageInfoIs(page, '2 / 119')

        // mouse wheel zoom keeps the point under the pointer in place
        const before = await page.evaluate(() => $vqa('.page')[1].getBoundingClientRect().left)
        await page.mouse.move(700, 400)
        await page.keyboard.down('Control')
        await page.mouse.wheel(0, -100)
        await page.keyboard.up('Control')
        await page.waitForTimeout(300)
        expect(parseFloat(await zoom())).toBeGreaterThan(75)
        const after = await page.evaluate(() => $vqa('.page')[1].getBoundingClientRect().left)
        expect(after).toBeLessThan(before) // the page grew around the pointer
        await context.close()
    }, 120000)

    it('moves the view beyond the pages and centers the first measure again; its page if the page fits', async () => {
        const { page, context } = await newPage()
        await openScore(page, 'amazing.mscz')
        const start = await pageCenterOffset(page)
        await handDrag(page, app, 1500, 1200)
        if (editor) {
            const moved = await page.evaluate(() => {
                const v = $v('viewport')!.getBoundingClientRect()
                const p = $vq('.page')!.getBoundingClientRect()
                return [Math.round(v.right - p.left), Math.round(v.bottom - p.top)]
            })
            expect(moved).toEqual([48, 48]) // only a strip of the page stays visible
        } else {
            // the viewer (without the option overscroll): the pages fit into the view, they cannot be moved
            expect(await pageCenterOffset(page)).toEqual(start)
        }
        // the whole page fits into the view (the default zoom): the page is centered (the viewer cannot move the pages:
        // both pages together are centered)
        await page.click(sel.center)
        expect(await pageCenterOffset(page)).toEqual(editor ? [0, 0] : start)
        // zoomed in: without a selection the first measure, in the upper left part of the page
        await page.selectOption(sel.zoom, '200')
        await page.click(sel.center)
        const [firstX, firstY] = await pageCenterOffset(page)
        expect(firstX).toBeGreaterThan(50)
        expect(firstY).toBeGreaterThan(50)
        if (editor) {
            // the middle mouse button moves the view too
            await handDrag(page, app, 300, 200, true)
            expect(await pageCenterOffset(page)).toEqual([firstX + 300, firstY + 200])
            // with a selection the center button centers it, not the first measure (the music fills only the upper part of the page)
            await page.focus('#viewport')
            await page.keyboard.press('ControlOrMeta+a')
            await page.click(sel.center)
            const [x, y] = await pageCenterOffset(page)
            expect(Math.abs(x)).toBeLessThan(80)
            expect(Math.abs(y)).toBeGreaterThan(20)
        }
        await context.close()
    }, 120000)

    it.runIf(app === 'viewer')('chooses the instruments shown, with Select all / Unselect all; Enter is OK', async () => {
        const { page, context } = await newPage()
        await openScore(page, 'parts.mscz')
        const boxes = (): Promise<boolean[]> => page.evaluate(() =>
            $vqa('#instruments-list input[type="checkbox"]').map(b => (b as HTMLInputElement).checked))
        const marked = (): Promise<boolean> => page.evaluate(() => $v('instruments')!.classList.contains('on'))
        const shown = (k: number, n: number): Promise<unknown> =>
            page.waitForFunction(([k, n]) => $v('status')!.textContent!.includes(`${k} of ${n} instruments shown`), [k, n], { timeout: 60000 })
        const pagesBefore = await page.evaluate(() => $vqa('.page').length)
        expect(await marked()).toBe(false) // all shown: not marked
        await page.click('#instruments')
        expect(await page.evaluate(() => ($v('instruments-dialog') as HTMLDialogElement).open)).toBe(true)
        expect(await page.evaluate(() => ($v('instruments-dialog')!.getRootNode() as Document | ShadowRoot).activeElement?.id))
            .toBe('instruments-ok') // Enter: OK
        const all = await boxes()
        expect(all.length).toBeGreaterThan(1)
        expect(all.every(Boolean)).toBe(true)
        // all checked: Unselect all; with none checked, OK is disabled
        expect(await text(page, 'instruments-all')).toBe('Unselect all')
        await page.click('#instruments-all')
        expect((await boxes()).some(Boolean)).toBe(false)
        expect(await text(page, 'instruments-all')).toBe('Select all')
        expect(await page.isDisabled('#instruments-ok')).toBe(true) // at least one instrument
        await page.click('#instruments-all')
        expect((await boxes()).every(Boolean)).toBe(true)
        await page.click('#instruments-all')
        await page.click('#instruments-list li:first-child input')
        expect(await page.isDisabled('#instruments-ok')).toBe(false)
        expect(await text(page, 'instruments-all')).toBe('Select all')
        // Enter on a checkbox confirms like OK
        await page.focus('#instruments-list li:first-child input')
        await page.keyboard.press('Enter')
        await shown(1, all.length)
        await page.waitForFunction(() => $v('busy')!.hidden)
        expect(await page.evaluate(() => $vqa('.page').length)).toBeLessThanOrEqual(pagesBefore)
        expect(await marked()).toBe(true) // only some shown: marked like a pressed button
        // the dialog shows the instruments shown; Cancel changes nothing
        await page.click('#instruments')
        expect(await boxes()).toEqual(all.map((_, i) => i === 0))
        await page.click('#instruments-all')
        await page.click('#instruments-dialog button[value="cancel"]')
        await page.click('#instruments')
        expect(await boxes()).toEqual(all.map((_, i) => i === 0))
        // all again, confirmed with Enter (OK has the focus after Select all)
        await page.click('#instruments-all')
        await page.keyboard.press('Enter')
        await shown(all.length, all.length)
        expect(await marked()).toBe(false)
        await context.close()
    }, 120000)

    it.runIf(app === 'viewer').each([0, 25, true, undefined])('overscroll %s: zoomed-in pages can be moved beyond their edges by a part of the view', async (pct) => {
        const { page, context } = await newPage()
        const options = pct === undefined ? {} : { overscroll: pct }
        await page.goto(`${base}embed.html?url=${encodeURIComponent(SCORE_HOST + 'amazing.mscz')}&options=${encodeURIComponent(JSON.stringify(options))}`)
        const viewport = (): string => 'document.querySelector("#score1 .muse-encore-viewer").shadowRoot.getElementById("viewport")'
        await page.waitForFunction(`!!${viewport()} && document.querySelector("#score1 .muse-encore-viewer").shadowRoot.querySelectorAll(".page").length > 0`, null, { timeout: 60000 })
        await page.waitForTimeout(500)
        // scrolled as far as possible to the left and the top: the space between the view's edge and the first page
        const measure = async (): Promise<{ x: number; y: number; w: number; h: number; ph: number; scrollable: number }> => await page.evaluate(`(() => {
            const v = ${viewport()}
            v.scrollTo(0, 0)
            const vr = v.getBoundingClientRect()
            const p = v.querySelector('.page').getBoundingClientRect()
            return { x: Math.round(p.left - vr.left), y: Math.round(p.top - vr.top), w: v.clientWidth, h: v.clientHeight, ph: Math.round(p.height), scrollable: v.scrollHeight - v.clientHeight }
        })()`) as { x: number; y: number; w: number; h: number; ph: number; scrollable: number }
        const gap = 24
        // the whole page fits: it is centered, nothing to scroll
        let space = await measure()
        expect(Math.abs(space.y - (space.h - space.ph) / 2)).toBeLessThanOrEqual(1)
        expect(space.scrollable).toBe(0)
        // zoomed in: the pages are larger than the view
        for (let i = 0; i < 3; ++i) {
            await page.evaluate('document.querySelector("#score1 .muse-encore-viewer").shadowRoot.getElementById("zoom-in").click()')
            await page.waitForTimeout(300)
        }
        space = await measure()
        if (pct === true) {
            expect(space.x).toBe(space.w - 48)
            expect(space.y).toBe(space.h - 48)
        } else {
            const p = (pct as number | undefined) ?? 0 // default: not at all
            expect(space.y).toBe(gap + Math.round(space.h * p / 100))
            expect(space.x).toBe(gap + Math.round(space.w * p / 100))
        }
        await context.close()
    }, 120000)

    it('draws zoomed-in pages as sharp tiles of bounded size', async () => {
        const { page, context } = await newPage()
        await openScore(page, 'amazing.mscz')
        await page.selectOption(sel.zoom, '800')
        await page.waitForTimeout(1500)
        const c = await page.evaluate(() => {
            const canvas = $vq('.page canvas') as HTMLCanvasElement
            return { tile: canvas.dataset.tile, pixels: canvas.width * canvas.height, dpi: Number(canvas.dataset.dpi) }
        })
        expect(c.tile).toBe('1')
        expect(c.pixels).toBeLessThanOrEqual(16 * 1024 * 1024)
        expect(c.dpi).toBeCloseTo(96 * 8, 0) // full resolution, not scaled up
        await context.close()
    }, 120000)

    it('collapses the toolbar in full screen and shows it at the top edge', async () => {
        const { page, context } = await newPage()
        await openScore(page, 'amazing.mscz')
        const shown = (): Promise<boolean> => page.evaluate(() => $vbody().classList.contains('toolbar-shown'))
        await page.click(sel.fullscreen)
        await page.waitForTimeout(400)
        expect(await page.evaluate(() => $vbody().classList.contains('fullscreen'))).toBe(true)
        expect(await shown()).toBe(true) // the pointer is still on it
        await page.mouse.move(640, 500)
        await page.waitForTimeout(700)
        expect(await shown()).toBe(false)
        await page.mouse.move(640, 3)
        await page.waitForTimeout(300)
        expect(await shown()).toBe(true)
        await page.mouse.move(640, 400)
        await page.waitForTimeout(700)
        expect(await shown()).toBe(false)
        if (editor) {
            // the bottom toolbar dock with the status bar and the panels: the same at the bottom and left edge
            const has = (c: string): Promise<boolean> => page.evaluate(c => $vbody().classList.contains(c), c)
            const hidden = (sel: string): Promise<boolean> => page.evaluate(s => {
                const r = $vq(s)!.getBoundingClientRect()
                return r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth
            }, sel)
            expect(await has('bottom-shown')).toBe(false)
            expect(await hidden('.statusbar')).toBe(true)
            expect(await has('panels-shown')).toBe(false)
            expect(await hidden('.panel-dock')).toBe(true)
            await page.mouse.move(640, 797)
            await page.waitForTimeout(400)
            expect(await has('bottom-shown')).toBe(true)
            expect(await hidden('.statusbar')).toBe(false)
            await page.mouse.move(640, 400)
            await page.waitForTimeout(700)
            expect(await has('bottom-shown')).toBe(false)
            await page.mouse.move(2, 400)
            await page.waitForTimeout(400)
            expect(await has('panels-shown')).toBe(true)
            expect(await hidden('.panel-dock')).toBe(false)
            await page.mouse.move(150, 400) // on the panels: stays
            await page.waitForTimeout(700)
            expect(await has('panels-shown')).toBe(true)
            await page.mouse.move(900, 400)
            await page.waitForTimeout(700)
            expect(await has('panels-shown')).toBe(false)
        }
        await page.keyboard.press(fullscreenKey)
        await page.waitForTimeout(300)
        expect(await page.evaluate(() => $vbody().classList.contains('fullscreen'))).toBe(false)
        await context.close()
    }, 120000)

    it.runIf(app === 'viewer')('plays the score with the playback cursor (no sound in automated browsers)', async () => {
        const { page, context } = await newPage()
        await openScore(page, 'amazing.mscz')
        expect(await text(page, 'play-time')).toBe('0:00 / 0:41')
        await page.click('#play')
        await page.waitForFunction(() => /^0:0[2-9]/.test($v('play-time')!.textContent ?? ''), null, { timeout: 10000 })
        expect(await page.evaluate(() => !$vq('.playback-cursor')!.hidden)).toBe(true)
        expect(await page.getAttribute('#play', 'aria-label')).toBe('Pause')
        // Space pauses (MuseScore's shortcut), holding it and dragging moves the view
        await page.keyboard.press(' ')
        await page.waitForFunction(() => $vq('.playback-cursor')!.hidden)
        const paused = await text(page, 'play-time')
        await page.waitForTimeout(500)
        expect(await text(page, 'play-time')).toBe(paused)
        // the center button: zoomed in, the measure of the paused position, after the rewind the first measure (zoomed in
        // so far that both can be centered without moving the page beyond its edges: the option overscroll)
        await page.selectOption('#zoom', '400')
        await page.click('#center')
        const pausedOffset = await pageCenterOffset(page)
        await page.click('#rewind')
        await page.click('#center')
        const firstOffset = await pageCenterOffset(page)
        expect(pausedOffset).not.toEqual(firstOffset)
        expect(await text(page, 'play-time')).toBe('0:00 / 0:41')
        await context.close()
    }, 120000)

    it.runIf(app === 'viewer')('sets the speed of the playback, the metronome and the count-in', async () => {
        const { page, context } = await newPage()
        await openScore(page, 'amazing.mscz')
        expect(await text(page, 'play-time')).toBe('0:00 / 0:41')
        const tempo = await text(page, 'tempo-value')
        expect(tempo).toMatch(/^ = \d+$/)
        // the speed popup: 50 % doubles the play time and halves the tempo shown
        await page.click('#speed')
        expect(await page.getAttribute('#speed', 'aria-expanded')).toBe('true')
        await page.fill('#speed-percent', '50')
        // (the tail after the last note is not slower)
        await page.waitForFunction(() => /^0:00 \/ 1:1\d$/.test($v('play-time')!.textContent ?? ''))
        expect(await text(page, 'tempo-value')).toBe(` = ${Math.round(Number(tempo.slice(3)) / 2)}`)
        expect(await page.inputValue('#speed-slider')).toBe('0.5')
        // the play position stays at its place in the score
        await page.evaluate(() => {
            const s = $v('play-position') as HTMLInputElement
            s.value = '20'
            s.dispatchEvent(new Event('input'))
        })
        await page.click('#speed-reset')
        await page.waitForFunction(() => $v('play-time')!.textContent === '0:10 / 0:41')
        await page.keyboard.press('Escape')
        await page.waitForFunction(() => $v('speed')!.getAttribute('aria-expanded') === 'false')
        // metronome and count-in: toggles, kept between visits
        await page.click('#metronome')
        await page.click('#count-in')
        expect(await page.getAttribute('#metronome', 'aria-pressed')).toBe('true')
        expect(await page.getAttribute('#count-in', 'aria-pressed')).toBe('true')
        await page.reload()
        await page.waitForFunction(() => !!$v('metronome'))
        expect(await page.getAttribute('#metronome', 'aria-pressed')).toBe('true')
        expect(await page.getAttribute('#count-in', 'aria-pressed')).toBe('true')
        await context.close()
    }, 120000)

    it.runIf(app === 'viewer')('mixes the tracks in the mixer panel: volume, pan, mute and solo', async () => {
        const { page, context } = await newPage()
        await openScore(page, 'parts.mscz')
        expect(await page.evaluate(() => $v('mixer')!.hidden)).toBe(true)
        await page.click('#mixer-toggle')
        expect(await page.getAttribute('#mixer-toggle', 'aria-pressed')).toBe('true')
        const strips = (): Promise<{ title: string; mute: string | null; muteDisabled: boolean; solo: string | null }[]> => page.evaluate(() =>
            $vqa('.mixer-strip:not(.mixer-header)').map(s => ({
                title: s.querySelector('.mixer-name')!.textContent ?? '',
                mute: s.querySelector('.mixer-mute')?.getAttribute('aria-pressed') ?? null,
                muteDisabled: !!s.querySelector<HTMLButtonElement>('.mixer-mute')?.disabled,
                solo: s.querySelector('.mixer-solo')?.getAttribute('aria-pressed') ?? null,
            })))
        // the parts, the metronome (with the speed and metronome controls) and the master last (both without mute and solo)
        const initial = await strips()
        expect(initial.map(s => s.title)).toEqual(['Oboe', 'Clarinet in B♭', 'Bass Clarinet', 'Metronome', 'Master'])
        expect(initial[3].mute).toBe(null)
        expect(initial[4].mute).toBe(null)
        expect(initial.slice(0, 3).every(s => s.mute === 'false' && !s.muteDisabled)).toBe(true)
        // solo on the first strip mutes the others (their mute buttons are disabled)
        await page.click('.mixer-strip[data-key]:nth-child(2) .mixer-solo')
        const soloed = await strips()
        expect(soloed[0]).toMatchObject({ solo: 'true', mute: 'false', muteDisabled: false })
        expect(soloed.slice(1, 3).every(s => s.mute === 'true' && s.muteDisabled)).toBe(true)
        await page.click('.mixer-strip[data-key]:nth-child(2) .mixer-solo')
        expect((await strips()).slice(0, 3).every(s => s.mute === 'false' && !s.muteDisabled)).toBe(true)
        // the fader (keys: steps of 0.1 dB) updates the dB field and the other way round
        const fader = '.mixer-strip[data-key]:nth-child(3) .mixer-fader'
        const volume = '.mixer-strip[data-key]:nth-child(3) .mixer-volume'
        expect(await page.getAttribute(fader, 'aria-label')).toBe('Clarinet in B♭ Volume')
        const before = Number(await page.inputValue(volume))
        await page.focus(fader)
        for (let i = 0; i < 5; ++i) {
            await page.keyboard.press('ArrowDown')
        }
        expect(Number(await page.inputValue(volume))).toBeCloseTo(before - 0.5, 5)
        await page.fill(volume, '-12.5')
        await page.press(volume, 'Enter')
        expect(Number(await page.inputValue(fader))).toBe(-12.5)
        // the pan: double click centers it
        const pan = '.mixer-strip[data-key]:nth-child(3) .mixer-pan-slider'
        await page.fill('.mixer-strip[data-key]:nth-child(3) .mixer-pan-value', '-40')
        await page.press('.mixer-strip[data-key]:nth-child(3) .mixer-pan-value', 'Enter')
        expect(await page.inputValue(pan)).toBe('-40')
        await page.dblclick(pan)
        expect(await page.inputValue('.mixer-strip[data-key]:nth-child(3) .mixer-pan-value')).toBe('0')
        // the panel scrolls inside itself at phone width; closed with its button
        await page.setViewportSize({ width: 375, height: 700 })
        await page.waitForTimeout(200)
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
        await page.click('.mixer-close')
        expect(await page.evaluate(() => $v('mixer')!.hidden)).toBe(true)
        expect(await page.getAttribute('#mixer-toggle', 'aria-pressed')).toBe('false')
        await context.close()
    }, 120000)

    it.runIf(app === 'viewer')('follows the playback cursor without moving the view back and forth (iOS: stale client rectangles)', async () => {
        const { page, context } = await newPage()
        await page.setViewportSize({ width: 390, height: 664 })
        await openScore(page, 'amazing.mscz')
        await page.selectOption('#zoom', '200')
        // iOS Safari (as observed): the client rectangles of the pages can lag behind a scroll of the view; here for
        // 50 ms, while scrollLeft/scrollTop are new at once
        await page.evaluate(() => {
            const viewport = $v('viewport')!
            const original = Element.prototype.getBoundingClientRect
            ;(window as unknown as Record<string, unknown>).realRect = original
            let lag = { left: viewport.scrollLeft, top: viewport.scrollTop }
            viewport.addEventListener('scroll', () => {
                const now = { left: viewport.scrollLeft, top: viewport.scrollTop }
                setTimeout(() => { lag = now }, 50)
            })
            Element.prototype.getBoundingClientRect = function (this: Element): DOMRect {
                const r = original.call(this)
                if (this === viewport || !viewport.contains(this)) {
                    return r
                }
                return new DOMRect(r.x + viewport.scrollLeft - lag.left, r.y + viewport.scrollTop - lag.top, r.width, r.height)
            }
        })
        // the frames of 6 s of playback: the scroll position and whether the cursor is in the view
        const samples = (): Promise<{ left: number; top: number; inView: boolean }[]> => page.evaluate(() => new Promise((resolve) => {
            const viewport = $v('viewport')!
            const rect = (window as unknown as { realRect: () => DOMRect }).realRect
            const out: { left: number; top: number; inView: boolean }[] = []
            const end = performance.now() + 6000
            const frame = (): void => {
                const c = $vq('.playback-cursor')!
                const cr = rect.call(c)
                const vr = rect.call(viewport)
                // a system can be higher than the view (a phone at 200%)
                out.push({ left: viewport.scrollLeft, top: viewport.scrollTop,
                    inView: !c.hidden && cr.left >= vr.left - 1 && cr.right <= vr.left + viewport.clientWidth + 1
                        && cr.bottom > vr.top && cr.top < vr.top + viewport.clientHeight })
                if (performance.now() < end) {
                    requestAnimationFrame(frame)
                } else {
                    resolve(out)
                }
            }
            requestAnimationFrame(frame)
        }))
        await page.click('#play')
        await page.waitForFunction(() => !$vq('.playback-cursor')!.hidden, null, { timeout: 10000 })
        const s = await samples()
        // the view moves a few times (each time the cursor reaches the edge), not in every frame, and the cursor stays in it
        const moves = s.filter((x, i) => i > 0 && (x.left !== s[i - 1].left || x.top !== s[i - 1].top)).length
        expect(moves).toBeGreaterThan(0)
        expect(moves, JSON.stringify(s.slice(0, 60))).toBeLessThan(20)
        expect(s.filter(x => !x.inView).length).toBeLessThanOrEqual(2)
        await context.close()
    }, 120000)

    it.runIf(app === 'viewer')('lays out the continuous view (fit to window) as wide as the view', async () => {
        const { page, context } = await newPage()
        await openScore(page, 'amazing.mscz')
        await page.selectOption('#view-mode', 'fit-width')
        await page.waitForFunction(() => $vqa('.page').length === 1 && !$v('viewport')!.classList.contains('view-switching'))
        const widths = (): Promise<[number, number]> => page.evaluate(() =>
            [Math.round($vq('.page')!.getBoundingClientRect().width), $v('viewport')!.clientWidth])
        let [w, vw] = await widths()
        expect(w).toBe(vw - 2 * 24) // the page gap at both sides
        expect(await page.evaluate(() => ($v('zoom') as HTMLSelectElement).selectedOptions[0].textContent)).toBe('100%')
        await page.setViewportSize({ width: 900, height: 800 })
        await page.waitForTimeout(800) // the reflow is delayed
        ;[w, vw] = await widths()
        expect(w).toBe(vw - 2 * 24)
        await context.close()
    }, 120000)

    it.runIf(app === 'viewer')('embeds viewers with applyMuseEncoreViewer and its options', async () => {
        const { page, context } = await newPage()
        const options = { continuousView: 'vertical', toolbarGroups: { playback: true, print: false, pageNavigation: false }, showStatusBar: true }
        await page.goto(`${base}embed.html?url=${encodeURIComponent(SCORE_HOST + 'twosided.mscz')}&options=${encodeURIComponent(JSON.stringify(options))}`)
        const info = await page.evaluate(async () => {
            const viewers = (window as unknown as { viewers: { ready: Promise<{ pageCount: number }>; currentPage(): number }[] }).viewers
            const loaded = await Promise.all(viewers.map(v => v.ready))
            return loaded.map((l, i) => ({ pages: l.pageCount, current: viewers[i].currentPage() }))
        })
        expect(info).toEqual([{ pages: 4, current: 1 }, { pages: 4, current: 2 }])
        const shown = (score: string, id: string): Promise<boolean> => page.evaluate(([s, i]) => {
            const el = document.querySelector(`${s} .muse-encore-viewer`)!.shadowRoot!.getElementById(i)!
            return el.checkVisibility()
        }, [score, id])
        expect(await shown('#score1', 'play')).toBe(true)
        expect(await shown('#score1', 'zoom')).toBe(true)
        expect(await shown('#score1', 'print')).toBe(false)
        expect(await shown('#score1', 'page-info')).toBe(false)
        expect(await shown('#score1', 'open')).toBe(false)
        expect(await shown('#score1', 'status')).toBe(true)
        expect(await shown('#score2', 'toolbar')).toBe(false)
        expect(await shown('#score2', 'status')).toBe(false)
        // the continuous view (vertical): one long page
        expect(await page.evaluate(() => document.querySelector('#score1 .muse-encore-viewer')!.shadowRoot!.querySelectorAll('.page').length)).toBe(1)
        // the viewer does not take the focus of the page
        expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true)
        await context.close()
    }, 120000)

    it.runIf(app === 'viewer')('full screen without the Fullscreen API (iPhone): the embedded viewer fills the window, the toolbar collapses, also in the app', async () => {
        // tapped (iOS: the button keeps :hover after a tap)
        const { page, context } = await newPage({ hasTouch: true })
        await page.addInitScript(() => {
            Object.defineProperty(Document.prototype, 'fullscreenEnabled', { get: () => false })
        })
        await page.goto(`${base}embed.html?url=${encodeURIComponent(SCORE_HOST + 'amazing.mscz')}`)
        const state = (): Promise<{ label: string | null; width: number; height: number; toolbar: boolean; onTop: boolean }> => page.evaluate(() => {
            const host = document.querySelector<HTMLElement>('#score1 .muse-encore-viewer')!
            const button = host.shadowRoot!.getElementById('fullscreen')!
            const r = host.getBoundingClientRect()
            const b = button.getBoundingClientRect()
            return {
                label: button.getAttribute('aria-label'),
                width: r.width,
                height: r.height,
                toolbar: host.shadowRoot!.getElementById('toolbar')!.checkVisibility() && b.top >= 0 && b.bottom <= innerHeight,
                onTop: document.elementFromPoint(innerWidth / 2, innerHeight - 1) === host,
            }
        })
        const window = page.viewportSize()!
        const embedded = await state()
        expect(embedded.label).toBe('Full screen')
        expect(embedded.width).toBeLessThan(window.width)
        expect(embedded.height).toBeLessThan(window.height)
        const click = (): Promise<void> => page.tap('#score1 #fullscreen')
        await click()
        // the toolbar is shown briefly, then collapsed as in full screen
        const filled = await state()
        expect(filled).toEqual({ label: 'Exit full screen', width: window.width, height: window.height, toolbar: true, onTop: true })
        await page.waitForFunction(() => {
            const root = document.querySelector('#score1 .muse-encore-viewer')!.shadowRoot!.querySelector('.viewer')!
            return root.classList.contains('fullscreen') && !root.classList.contains('toolbar-shown')
        }, null, { timeout: 5000 })
        // a tap at the top edge shows the toolbar again, the button leaves full screen
        await page.waitForTimeout(300) // the toolbar's transition
        await page.touchscreen.tap(window.width / 2, 4)
        await page.waitForFunction(() => document.querySelector('#score1 .muse-encore-viewer')!.shadowRoot!.querySelector('.viewer')!
            .classList.contains('toolbar-shown'))
        await page.waitForTimeout(300) // the toolbar's transition
        await click()
        await page.waitForTimeout(300)
        const left = await state()
        expect({ ...left, onTop: embedded.onTop }).toEqual(embedded)
        expect(await page.evaluate(() => document.querySelector('#score1 .muse-encore-viewer')!.shadowRoot!.querySelector('.viewer')!.className))
            .not.toMatch(/fullscreen|toolbar-shown/)
        // the app has the button too (it fills the window already)
        await openScore(page, 'amazing.mscz')
        expect(await page.evaluate(() => $v('fullscreen')!.hidden)).toBe(false)
        await page.evaluate(() => $v('fullscreen')!.click())
        expect(await page.evaluate(() => $vbody().classList.contains('fullscreen'))).toBe(true)
        expect(await page.getAttribute('#fullscreen', 'aria-label')).toBe('Exit full screen')
        await context.close()
    }, 120000)

    it.runIf(app === 'viewer')('follows the score with the playalong on the notes of a MIDI device', async () => {
        const { page, context } = await newPage()
        await page.addInitScript(() => {
            const input = {
                id: 'fake', name: 'Fake Keyboard', state: 'connected', onmidimessage: null as ((e: unknown) => void) | null,
                open: async () => input, close: async () => input,
            }
            const w = window as unknown as { __midi: unknown }
            w.__midi = { requests: 0, send: (bytes: number[]) => input.onmidimessage?.({ data: new Uint8Array(bytes), timeStamp: performance.now() }) }
            navigator.requestMIDIAccess = async () => {
                (w.__midi as { requests: number }).requests++
                return { inputs: new Map([['fake', input]]), outputs: new Map(), onstatechange: null } as unknown as MIDIAccess
            }
            const query = navigator.permissions.query.bind(navigator.permissions)
            navigator.permissions.query = async d => d.name === 'midi'
                ? { state: 'prompt', addEventListener: () => {} } as unknown as PermissionStatus : query(d)
        })
        const options = { continuousView: 'vertical', toolbarGroups: { playalong: true }, showStatusBar: true }
        await page.goto(`${base}embed.html?url=${encodeURIComponent(SCORE_HOST + 'amazing.mscz')}&options=${encodeURIComponent(JSON.stringify(options))}`)
        await page.evaluate(() => (window as unknown as { viewers: { ready: Promise<unknown> }[] }).viewers[0].ready)
        const inViewer = <T>(fn: string): Promise<T> => page.evaluate(`(() => { const r = document.querySelector('#score1 .muse-encore-viewer').shadowRoot; return ${fn} })()`)
        const click = (id: string): Promise<void> => inViewer(`r.getElementById('${id}').click()`)
        const measure = (): Promise<string> => inViewer("r.getElementById('playalong-measure').textContent")
        const marker = (): Promise<boolean> => inViewer("!!r.querySelector('.playalong-marker')?.checkVisibility()")

        // the second viewer has no playalong; nothing asks for the MIDI access by itself
        expect(await page.evaluate(() => document.querySelector('#score2 .muse-encore-viewer')!.shadowRoot!.getElementById('playalong')!.checkVisibility())).toBe(false)
        expect(await page.evaluate(() => (window as unknown as { __midi: { requests: number } }).__midi.requests)).toBe(0)

        // Enable MIDI input: the device is connected
        await click('midi-settings')
        await click('midi-on')
        await page.waitForFunction(() => document.querySelector('#score1 .muse-encore-viewer')!.shadowRoot!.querySelector<HTMLInputElement>('#midi-on')!.checked)
        expect(await inViewer("r.getElementById('midi-device').selectedOptions[0].textContent")).toBe('Fake Keyboard')
        expect(await inViewer("r.getElementById('midi-settings').getAttribute('aria-pressed')")).toBe('true')
        await inViewer("r.getElementById('midi-dialog').close()")

        // Playalong on: no microphone is needed, the first measure is highlighted
        await click('playalong')
        expect(await inViewer("r.getElementById('playalong').getAttribute('aria-pressed')")).toBe('true')
        expect(await inViewer("r.getElementById('playalong-status').hidden")).toBe(true)
        expect(await measure()).toBe('1')
        expect(await marker()).toBe(true)

        // the measure buttons
        await click('playalong-next')
        expect(await measure()).toBe('2')
        await click('playalong-prev')
        expect(await measure()).toBe('1')

        // playing the score's notes moves on (the module of the dev server, the viewer's own)
        const chords = await page.evaluate(`(async () => {
            const m = await import('/@fs${ROOT}src/index.ts')
            const data = await (await fetch('${SCORE_HOST}amazing.mscz')).arrayBuffer()
            const s = await m.openScoreFile(data, 'amazing.mscz')
            m.layoutScore(s)
            return m.playalongMeasures(s, null).slice(0, 6).flatMap(x => x.events.map(e => e.pitches))
        })()`) as number[][]
        expect(chords.length).toBeGreaterThan(4)
        for (const chord of chords) {
            await page.evaluate((c) => {
                const midi = (window as unknown as { __midi: { send(b: number[]): void } }).__midi
                c.forEach(p => midi.send([0x90, p, 80]))
                c.forEach(p => midi.send([0x80, p, 0]))
            }, chord)
            await page.waitForTimeout(350)
        }
        expect(Number(await measure())).toBeGreaterThan(2)
        expect(await inViewer("r.getElementById('status').textContent")).toContain('Notes heard: ')

        // off: the highlight and the measure buttons are gone
        await click('playalong')
        expect(await marker()).toBe(false)
        expect(await inViewer("r.getElementById('playalong-follow').hidden")).toBe(true)
        await context.close()
    }, 180000)

    it.runIf(app === 'viewer').each([
        // browser, options, expected
        ['light', { colorScheme: 'dark' }, 'dark'],
        ['dark', { colorScheme: 'light' }, 'light'],
        ['dark', { colorScheme: 'auto' }, 'dark'],
        ['light', {}, 'light'],
        ['dark', { colorScheme: 'blue' }, 'dark'],
    ] as const)('color scheme: browser %s, options %j: %s', async (browserScheme, options, expected) => {
        const { page, context } = await newPage({ colorScheme: browserScheme })
        await page.goto(`${base}embed.html?url=${encodeURIComponent(SCORE_HOST + 'twosided.mscz')}&options=${encodeURIComponent(JSON.stringify(options))}`)
        const scheme = await page.evaluate(() => getComputedStyle(document.querySelector('#score1 .muse-encore-viewer')!).colorScheme)
        expect(scheme).toBe(expected)
        await context.close()
    }, 120000)

    it.each([
        ['goldberg.mscz', 119, '8.26x11.69'],
        ['landscape.mscz', 1, '11.69x5.51'],
    ])('prints %s as vector pages on sheets of the score page size', async (name, pages, size) => {
        const { page, context } = await newPage()
        await openScore(page, name)
        const pdf = (await page.pdf({ preferCSSPageSize: true, printBackground: true })).toString('latin1')
        const boxes = [...pdf.matchAll(/\/MediaBox\s*\[\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\]/g)]
            .map(m => `${(+m[3] / 72).toFixed(2)}x${(+m[4] / 72).toFixed(2)}`)
        expect((pdf.match(/\/Type\s*\/Page[^s]/g) ?? []).length).toBe(pages)
        expect(new Set(boxes)).toEqual(new Set([size]))
        expect(pdf).not.toMatch(/\/Subtype\s*\/Image/) // no bitmaps
        expect(await page.evaluate(() => $v('print-pages')!.childElementCount)).toBe(0)
        await context.close()
    }, 180000)
})
