#!/usr/bin/env node
// Load the built renderer as the packaged app does (file://) in headless Chrome. Electron's
// Chromium loads <script type=module crossorigin> from file://, plain Chrome refuses it, so
// --allow-file-access-from-files makes plain Chrome behave like Electron here. and
// report broken images, failed resource loads and console errors.
// Usage: node scripts/check-file-assets.mjs   (CHROME_PATH overrides the browser binary)
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import puppeteer from 'puppeteer-core'

const candidates = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/local/bin/google-chrome',
  '/usr/bin/google-chrome',
].filter(Boolean)
const executablePath = candidates.find((p) => existsSync(p))
if (!executablePath) {
  console.error('Chrome not found; set CHROME_PATH')
  process.exit(2)
}

const index = resolve('out/renderer/index.html')
const browser = await puppeteer.launch({ executablePath, headless: true, args: ['--no-sandbox', '--disable-gpu', '--allow-file-access-from-files'] })
try {
  const page = await browser.newPage()
  await page.setViewport({ width: 1280, height: 720 })
  const failures = []
  page.on('requestfailed', (r) => failures.push(`requestfailed ${r.url()} ${r.failure()?.errorText ?? ''}`))
  page.on('response', (r) => {
    if (r.status() >= 400) failures.push(`HTTP ${r.status()} ${r.url()}`)
  })
  page.on('console', (m) => {
    if (m.type() === 'error') failures.push(`console.error: ${m.text()}`)
  })
  page.on('pageerror', (e) => failures.push(`pageerror: ${e.message}`))
  // No preload outside Electron: stub window.ikaria so the UI renders (installed → home logo,
  // and the install screen is checked separately via the sync-progress mock).
  await page.evaluateOnNewDocument((installed) => {
    const noop = () => () => {}
    window.ikaria = new Proxy(
      {
        getState: async () => ({
          settings: { nickname: 'Poligorn', authProvider: 'offline', memoryGb: 8, quickPlay: true, packChannel: 'stable', allowCustomMods: false, lowEndMode: false, discordRpc: true, language: 'ru' },
          profile: { id: '1', name: 'Poligorn', provider: 'offline' },
          manifest: { schemaVersion: 1, server: { host: 'mc-asi.online', port: 25565, name: 'Ikaria' }, pack: { stable: '', dev: '', defaultChannel: 'stable' }, newsUrl: '', minLauncherVersion: '0.1.0', latestLauncherVersion: '0.2.1', downloads: {}, links: {} },
          installed: installed ? { packVersion: '0.6.3', minecraft: '1.21.1', neoforge: '21.1.250', files: 147 } : null,
          launcherVersion: '0.2.1', busy: false, gameRunning: false, gamePath: '/tmp/game', gameRoot: '/tmp/game',
        }),
        pingServer: async () => ({ online: true, players: { online: 1, max: 2 }, latencyMs: 10, checkedAt: new Date().toISOString() }),
        fetchNews: async () => ({ updatedAt: new Date().toISOString(), items: [] }),
        checkUpdate: async () => ({ available: false }),
        getAutoUpdateState: async () => ({ status: 'disabled', mode: 'disabled' }), onAutoUpdateState: () => () => {},
        checkPackUpdate: async () => null,
        getSkin: async () => null,
        getRecentLogs: async () => [],
        getGameLog: async () => ({ running: false, epoch: 0, lines: [] }),
        getInstallInfo: async () => ({ gameRoot: '/tmp/game', freeBytes: null, installed: false }),
      },
      { get: (t, k) => (k in t ? t[k] : typeof k === 'string' && k.startsWith('on') ? noop : async () => undefined) },
    )
  }, process.argv[2] !== 'fresh')
  await page.goto(pathToFileURL(index).href, { waitUntil: 'networkidle0' })
  await new Promise((r) => setTimeout(r, 1200))

  const images = await page.evaluate(() =>
    [...document.images].map((img) => ({ src: img.getAttribute('src'), complete: img.complete, naturalWidth: img.naturalWidth })),
  )
  const backgrounds = await page.evaluate(async () => {
    const urls = new Set()
    for (const el of document.querySelectorAll('*')) {
      for (const pseudo of [null, '::before', '::after']) {
        const cs = getComputedStyle(el, pseudo)
        for (const bg of [cs.backgroundImage, cs.maskImage, cs.webkitMaskImage]) {
          for (const m of (bg || '').matchAll(/url\(["']?([^"')]+)["']?\)/g)) urls.add(m[1])
        }
      }
    }
    const out = []
    for (const url of urls) {
      const ok = await new Promise((done) => {
        const i = new Image()
        i.onload = () => done(i.naturalWidth > 0)
        i.onerror = () => done(false)
        i.src = url
      })
      out.push({ url, ok })
    }
    return out
  })
  const fonts = await page.evaluate(() => [...document.fonts].map((f) => ({ family: f.family, status: f.status })))

  console.log(JSON.stringify({ url: page.url(), images, backgrounds, fonts, failures }, null, 2))
  const bad =
    failures.length > 0 ||
    images.some((i) => !i.complete || i.naturalWidth === 0) ||
    backgrounds.some((b) => !b.ok)
  process.exitCode = bad ? 1 : 0
} finally {
  await browser.close()
}
