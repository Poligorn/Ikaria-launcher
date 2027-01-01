#!/usr/bin/env node
import { createServer } from 'node:http'
import { readFileSync, existsSync, mkdirSync } from 'node:fs'
import { extname, join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import puppeteer from 'puppeteer-core'

const root = resolve('out/renderer')
const outDir = resolve(process.env.SHOT_DIR || 'artifacts/ui-screens')
mkdirSync(outDir, { recursive: true })

const mime = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
}

const server = createServer((req, res) => {
  const url = new URL(req.url || '/', 'http://127.0.0.1')
  let path = decodeURIComponent(url.pathname)
  if (path === '/') path = '/index.html'
  const file = join(root, path)
  if (!file.startsWith(root) || !existsSync(file)) {
    res.writeHead(404)
    res.end('missing')
    return
  }
  let body = readFileSync(file)
  if (path === '/index.html') {
    const mock = `<script>
window.ikaria = {
  async getState() {
    return {
      settings: { nickname: 'Poligorn', authProvider: 'offline', memoryGb: 8, quickPlay: true, packChannel: 'dev', allowCustomMods: false, lowEndMode: false, discordRpc: true, language: 'ru' },
      profile: { id: '1', name: 'Poligorn', provider: 'offline' },
      manifest: { schemaVersion: 1, server: { host: 'mc-asi.online', port: 25565, name: 'Ikaria' }, pack: { stable: '', dev: '', defaultChannel: 'dev' }, newsUrl: '', minLauncherVersion: '0.1.0', latestLauncherVersion: '0.2.3', downloads: {}, links: { telegram: 'https://t.me/aeronautics_ikaria', discord: 'https://discord.gg/V3EeEhxYqg' } },
      installed: location.search.includes('fresh') ? null : { packVersion: '0.6.3', minecraft: '1.21.1', neoforge: '21.1.250', files: 147 },
      launcherVersion: '0.2.3', busy: false,
      gamePath: '/Users/egor/Library/Application Support/ikaria-launcher/game/instances/ikaria',
      gameRoot: '/Users/egor/Library/Application Support/ikaria-launcher/game'
    }
  },
  async updateSettings(p){ return { ...(await this.getState()).settings, ...p } },
  async setOffline(){ return { id:'1', name:'Poligorn', provider:'offline' } },
  async loginElyby(){ return { id:'1', name:'Poligorn', provider:'elyby' } },
  async clearProfile(){ return (await this.getState()).settings },
  async pingServer(){ return { online:true, players:{ online:128, max:200 }, latencyMs:42, checkedAt:new Date().toISOString() } },
  async fetchNews(){ return { updatedAt:new Date().toISOString(), items:[
    { id:'tg-100', title:'Сервер с успехом перешел на 0.6.2', summary:'Небольшие фиксы на сервере, но играть можно уже сейчас.', url:'https://t.me/aeronautics_ikaria/79', source:'telegram', publishedAt:'2026-10-12T12:43:49.000Z', badge:'TELEGRAM' },
    { id:'tg-99', title:'Та самая долгожданная версия — 0.6.2', summary:'Оптимизация и комфорт: отказались от части модов в пользу стабильности.', url:'https://t.me/aeronautics_ikaria/76', source:'telegram', publishedAt:'2026-10-11T15:30:52.000Z', badge:'TELEGRAM' }
  ] } },
  async checkUpdate(){ return { available:false } },
  async getAutoUpdateState(){ return { status:'disabled', mode:'disabled' } }, onAutoUpdateState(){ return () => {} },
  async play(){}, async cancelPlay(){ return true }, async repairPack(){}, async chooseGameFolder(){ return null },
  async copyDiagnostics(){ return 'ok' }, async openExternal(){}, async refreshManifest(){},
  async getSkin(){ return null }, async getRecentLogs(){ return [] }, onLauncherLog(){ return () => {} },
  async checkPackUpdate(){ return { available:false } }, async getGameLog(){ return [] }, onGameLog(){ return () => {} },
  onGameState(){ return () => {} }, async getInstallInfo(){ return { gameRoot:'/Users/egor/game', freeBytes: 50e9, installed:false } },
  async openGameFolder(){ return '' },
  onSyncProgress(cb){ window.__sync = cb; return () => {} }
}
</script>`
    body = Buffer.from(body.toString('utf8').replace('<head>', `<head>${mock}`))
  }
  res.writeHead(200, { 'Content-Type': mime[extname(file)] || 'application/octet-stream' })
  res.end(body)
})

await new Promise((r) => server.listen(4177, '127.0.0.1', r))

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH || '/usr/local/bin/google-chrome',
  headless: true,
  args: ['--no-sandbox', '--disable-gpu', '--window-size=1280,720'],
  defaultViewport: { width: 1280, height: 720 },
})
const page = await browser.newPage()
await page.goto('http://127.0.0.1:4177/', { waitUntil: 'networkidle0' })
await sleep(900)

async function shot(name) {
  await page.screenshot({ path: join(outDir, name) })
  console.log('wrote', name)
}

await shot('home.png')

await page.evaluate(() => {
  const btns = [...document.querySelectorAll('button')]
  btns.find((b) => b.textContent?.includes('Настройки'))?.click()
})
await sleep(500)
await shot('settings.png')

await page.evaluate(() => {
  const btns = [...document.querySelectorAll('button')]
  btns.find((b) => b.textContent?.includes('Главная'))?.click()
})
await sleep(300)
// Inline progress under the main button (no separate install screen).
await page.evaluate(() => {
  window.__sync?.({
    phase: 'pack',
    label: 'Скачиваем моды…',
    current: 4,
    total: 5,
    percent: 64,
    detail: '4 из 5 · Моды сборки · 48 / 74',
  })
})
await sleep(700)
await shot('install-inline.png')

await page.evaluate(() => {
  window.__sync?.({ phase: 'error', label: 'Ошибка', current: 4, total: 5, error: 'Не удалось скачать файл: нет сети' })
})
await sleep(500)
await shot('install-error.png')

// Layered sky at different times of day (dev flag ?hour=). Home view, no progress.
for (const h of ['12', '17.5', '19.5', '22', '5.5']) {
  await page.goto(`http://127.0.0.1:4177/?hour=${h}`, { waitUntil: 'networkidle0' })
  await sleep(900)
  await shot(`sky-${h.replace('.', '_')}.png`)
}

await browser.close()
server.close()
console.log('done', outDir)
