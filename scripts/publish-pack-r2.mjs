#!/usr/bin/env node
/**
 * Публикует сборку Packwiz в бакет Cloudflare R2, не меняя git-копию пака.
 *
 * Зеркало:
 *   {prefix}/pack.toml, index.toml, mods/*.pw.toml, config, kubejs, resourcepacks, …
 *   blobs/{sha256} — jar-ы, адрес в копии .pw.toml подменяется на {R2_PUBLIC_BASE}/blobs/{sha256}
 *
 * maven.ftb.dev (FTB, All Rights Reserved) не скачивается и не переписывается.
 * После подмены URL заново считаются sha256 изменённых .pw.toml и индекс в pack.toml.
 *
 * Cache-Control: дерево пака — 60 с, blobs — 1 год.
 *
 * Запуск из корня репозитория. Ключи читаются из окружения и из .env
 * (уже заданные переменные окружения важнее файла):
 *   node scripts/publish-pack-r2.mjs --pack /path/to/MC-Ikaria --prefix pack/dev
 *   node scripts/publish-pack-r2.mjs --pack /path/to/MC-Ikaria --dry-run
 *
 * Имена (первое есть — второе не нужно):
 *   CLOUDFLARE_R2_ACCESS_KEY_ID     или R2_ACCESS_KEY_ID
 *   CLOUDFLARE_R2_SECRET_ACCESS_KEY или R2_SECRET_ACCESS_KEY
 *   CLOUDFLARE_R2_ENDPOINT          или R2_ACCOUNT_ID
 *   CLOUDFLARE_R2_BUCKET            или R2_BUCKET (по умолчанию ikaria-dl)
 *   PACK_DIR, PACK_PREFIX, R2_PUBLIC_BASE, R2_SKIP_HOSTS
 */
import { createHash, createHmac } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { copyFile, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import https from 'node:https'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'

const DEFAULT_BUCKET = 'ikaria-dl'
const DEFAULT_PUBLIC_BASE = 'https://dl.mc-asi.online'
const DEFAULT_PREFIX = 'pack/dev'
const DEFAULT_SKIP_HOSTS = 'maven.ftb.dev'
const PACK_CACHE_CONTROL = 'public, max-age=60'
const BLOB_CACHE_CONTROL = 'public, max-age=31536000, immutable'
const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
const PUBLISHED_PREFIXES = ['mods/', 'config/', 'kubejs/', 'resourcepacks/', 'shaderpacks/', 'defaultconfigs/']
const ROOT_FILES = new Set(['options.txt', 'servers.dat', 'pack.toml', 'index.toml'])

export function cacheControlForKey(key) {
  if (key === 'launcher/news.json' || key.startsWith('pack/')) return PACK_CACHE_CONTROL
  if (
    key.startsWith('blobs/') ||
    key.startsWith('java/') ||
    key.startsWith('minecraft/') ||
    key.startsWith('launcher/')
  ) {
    return BLOB_CACHE_CONTROL
  }
  return PACK_CACHE_CONTROL
}

export function encodeS3Key(key) {
  return key
    .split('/')
    .map((segment) => {
      let encoded = ''
      for (const byte of Buffer.from(segment, 'utf8')) {
        const ch = String.fromCharCode(byte)
        if (/[A-Za-z0-9\-._~]/.test(ch)) encoded += ch
        else encoded += `%${byte.toString(16).toUpperCase().padStart(2, '0')}`
      }
      return encoded
    })
    .join('/')
}

export function isPublishedPackPath(rel) {
  const normalized = rel.replace(/\\/g, '/')
  if (!normalized || normalized.includes('\0') || normalized.split('/').includes('..')) return false
  if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) return false
  if (ROOT_FILES.has(normalized)) return true
  return PUBLISHED_PREFIXES.some((prefix) => normalized.startsWith(prefix))
}

export function isSkippedHost(url, skipHosts) {
  try {
    return skipHosts.has(new URL(url).host.toLowerCase())
  } catch {
    return false
  }
}

export function parseModMeta(text, filename = 'mod.pw.toml') {
  const url = text.match(/^url = "([^"]+)"/m)
  const format = text.match(/^hash-format = "([^"]+)"/m)
  const hash = text.match(/^hash = "([0-9a-fA-F]+)"/m)
  if (!url || !format || !hash) {
    throw new Error(`${filename}: нет download url / hash-format / hash`)
  }
  const algo = format[1].toLowerCase()
  if (!['sha1', 'sha256', 'sha512'].includes(algo)) {
    throw new Error(`${filename}: неподдерживаемый hash-format ${algo}`)
  }
  return { url: url[1], hashFormat: algo, hash: hash[1].toLowerCase() }
}

export function rewriteDownloadUrl(toml, fromUrl, toUrl) {
  const needle = `url = "${fromUrl}"`
  if (!toml.includes(needle)) {
    throw new Error(`В .pw.toml нет строки ${needle}`)
  }
  return toml.replace(needle, `url = "${toUrl}"`)
}

export function listIndexFiles(indexText) {
  const files = []
  for (const line of indexText.split('\n')) {
    const match = line.match(/^file = "([^"]+)"\s*$/)
    if (match) files.push(match[1])
  }
  return files
}

export function replaceIndexHashes(indexText, hashByFile) {
  const lines = indexText.split('\n')
  let current = null
  const seen = new Set()
  for (let i = 0; i < lines.length; i++) {
    const fileMatch = lines[i].match(/^file = "([^"]+)"\s*$/)
    if (fileMatch) {
      current = fileMatch[1]
      continue
    }
    if (current && hashByFile.has(current) && /^hash = "[0-9a-fA-F]+"\s*$/.test(lines[i])) {
      lines[i] = `hash = "${hashByFile.get(current)}"`
      seen.add(current)
      current = null
    }
  }
  for (const file of hashByFile.keys()) {
    if (!seen.has(file)) throw new Error(`В index.toml нет записи ${file}`)
  }
  return lines.join('\n')
}

export function replacePackIndexHash(packText, hash) {
  const lines = packText.split('\n')
  let inIndex = false
  for (let i = 0; i < lines.length; i++) {
    if (/^\[index\]\s*$/.test(lines[i])) {
      inIndex = true
      continue
    }
    if (inIndex && /^\[[^\]]+\]\s*$/.test(lines[i])) break
    if (inIndex && /^hash = "[0-9a-fA-F]+"\s*$/.test(lines[i])) {
      lines[i] = `hash = "${hash}"`
      return lines.join('\n')
    }
  }
  throw new Error('pack.toml: не найден hash в секции [index]')
}

export function signV4({
  method,
  host,
  path,
  headers,
  payloadHash,
  accessKeyId,
  secretAccessKey,
  now = new Date(),
}) {
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '')
  const dateStamp = amzDate.slice(0, 8)
  const scope = `${dateStamp}/auto/s3/aws4_request`
  const signed = {
    ...headers,
    host,
    'x-amz-date': amzDate,
    'x-amz-content-sha256': payloadHash,
  }
  const entries = Object.entries(signed)
    .map(([key, value]) => [key.toLowerCase(), String(value).trim().replace(/\s+/g, ' ')])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
  const signedHeaders = entries.map(([key]) => key).join(';')
  const canonicalHeaders = entries.map(([key, value]) => `${key}:${value}\n`).join('')
  const canonicalRequest = [method, path, '', canonicalHeaders, signedHeaders, payloadHash].join('\n')
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    scope,
    createHash('sha256').update(canonicalRequest).digest('hex'),
  ].join('\n')
  const kDate = createHmac('sha256', `AWS4${secretAccessKey}`).update(dateStamp).digest()
  const kRegion = createHmac('sha256', kDate).update('auto').digest()
  const kService = createHmac('sha256', kRegion).update('s3').digest()
  const kSigning = createHmac('sha256', kService).update('aws4_request').digest()
  const signature = createHmac('sha256', kSigning).update(stringToSign).digest('hex')
  return {
    amzDate,
    payloadHash,
    authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  }
}

function sha256Text(text) {
  return createHash('sha256').update(text).digest('hex')
}

function contentTypeFor(path) {
  const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase()
  const types = {
    jar: 'application/java-archive',
    zip: 'application/zip',
    toml: 'text/plain; charset=utf-8',
    json: 'application/json',
    js: 'text/javascript; charset=utf-8',
    png: 'image/png',
    txt: 'text/plain; charset=utf-8',
    mcmeta: 'application/json',
    ogg: 'audio/ogg',
  }
  return types[ext] ?? 'application/octet-stream'
}

function argValue(name) {
  const index = process.argv.indexOf(name)
  if (index < 0) return undefined
  const value = process.argv[index + 1]
  if (!value || value.startsWith('--')) {
    throw new Error(`У флага ${name} нет значения`)
  }
  return value
}

function hasFlag(name) {
  return process.argv.includes(name)
}

export function parseEnvText(text) {
  const out = {}
  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const eq = line.indexOf('=')
    if (eq <= 0) continue
    const key = line.slice(0, eq).trim()
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue
    let value = line.slice(eq + 1).trim()
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1)
    }
    out[key] = value
  }
  return out
}

export function mergeEnv(env, fileEnv) {
  const next = { ...env }
  for (const [key, value] of Object.entries(fileEnv)) {
    if (!next[key]) next[key] = value
  }
  return next
}

export async function loadRepoEnv(env = process.env, root = join(dirname(fileURLToPath(import.meta.url)), '..')) {
  try {
    const text = await readFile(join(root, '.env'), 'utf8')
    return mergeEnv(env, parseEnvText(text))
  } catch (err) {
    if (err && err.code === 'ENOENT') return env
    throw new Error('Не удалось прочитать .env')
  }
}

function envValue(env, names) {
  for (const name of names) {
    const value = env[name]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return ''
}

export function r2HostFromEnv(env) {
  const endpoint = envValue(env, ['CLOUDFLARE_R2_ENDPOINT'])
  if (endpoint) {
    return endpoint.replace(/^https?:\/\//i, '').replace(/\/.*$/, '').replace(/\.$/, '')
  }
  const accountId = envValue(env, ['R2_ACCOUNT_ID'])
  return accountId ? `${accountId}.r2.cloudflarestorage.com` : ''
}

export function readUploadConfig(env = process.env) {
  const publicBase = (env.R2_PUBLIC_BASE || DEFAULT_PUBLIC_BASE).replace(/\/+$/, '')
  const config = {
    publicBase,
    bucket: envValue(env, ['CLOUDFLARE_R2_BUCKET', 'R2_BUCKET']) || DEFAULT_BUCKET,
    host: r2HostFromEnv(env),
    accountId: envValue(env, ['R2_ACCOUNT_ID']),
    accessKeyId: envValue(env, ['CLOUDFLARE_R2_ACCESS_KEY_ID', 'R2_ACCESS_KEY_ID']),
    secretAccessKey: envValue(env, ['CLOUDFLARE_R2_SECRET_ACCESS_KEY', 'R2_SECRET_ACCESS_KEY']),
  }
  const missing = []
  if (!config.accessKeyId) missing.push('CLOUDFLARE_R2_ACCESS_KEY_ID')
  if (!config.secretAccessKey) missing.push('CLOUDFLARE_R2_SECRET_ACCESS_KEY')
  if (!config.host) missing.push('CLOUDFLARE_R2_ENDPOINT')
  if (missing.length) {
    throw new Error(`Нет ключей R2: ${missing.join(', ')}`)
  }
  return config
}

export function readConfig(env = process.env, argvHas = hasFlag, argvGet = argValue) {
  if (argvHas('--help') || argvHas('-h')) {
    return { help: true }
  }
  const packDir = argvGet('--pack') || env.PACK_DIR
  const prefix = (argvGet('--prefix') || env.PACK_PREFIX || DEFAULT_PREFIX).replace(/^\/+|\/+$/g, '')
  const skipHosts = new Set(
    (env.R2_SKIP_HOSTS || DEFAULT_SKIP_HOSTS)
      .split(',')
      .map((host) => host.trim().toLowerCase())
      .filter(Boolean),
  )
  const publicBase = (env.R2_PUBLIC_BASE || DEFAULT_PUBLIC_BASE).replace(/\/+$/, '')
  const host = r2HostFromEnv(env)
  const config = {
    help: false,
    dryRun: argvHas('--dry-run'),
    packDir,
    prefix,
    skipHosts,
    publicBase,
    bucket: envValue(env, ['CLOUDFLARE_R2_BUCKET', 'R2_BUCKET']) || DEFAULT_BUCKET,
    host,
    accountId: envValue(env, ['R2_ACCOUNT_ID']),
    accessKeyId: envValue(env, ['CLOUDFLARE_R2_ACCESS_KEY_ID', 'R2_ACCESS_KEY_ID']),
    secretAccessKey: envValue(env, ['CLOUDFLARE_R2_SECRET_ACCESS_KEY', 'R2_SECRET_ACCESS_KEY']),
  }
  if (!config.packDir) throw new Error('Не задан каталог сборки: PACK_DIR или --pack')
  if (!config.dryRun) {
    const missing = []
    if (!config.accessKeyId) missing.push('CLOUDFLARE_R2_ACCESS_KEY_ID')
    if (!config.secretAccessKey) missing.push('CLOUDFLARE_R2_SECRET_ACCESS_KEY')
    if (!config.host) missing.push('CLOUDFLARE_R2_ENDPOINT')
    if (missing.length) {
      throw new Error(`Нет ключей R2: ${missing.join(', ')}. Для плана без заливки есть флаг --dry-run`)
    }
  }
  return config
}

function helpText() {
  return `Публикация сборки Packwiz в R2.

  node scripts/publish-pack-r2.mjs --pack <каталог> [--prefix pack/dev] [--dry-run]

Ключи берутся из окружения или из .env в корне репозитория.
Предпочтительно: CLOUDFLARE_R2_ACCESS_KEY_ID, CLOUDFLARE_R2_SECRET_ACCESS_KEY,
CLOUDFLARE_R2_ENDPOINT (хост account-id.r2.cloudflarestorage.com),
CLOUDFLARE_R2_BUCKET (ikaria-dl).
Запасные имена: R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_ACCOUNT_ID, R2_BUCKET.`
}

async function mapPool(items, concurrency, worker) {
  const results = new Array(items.length)
  let next = 0
  const runners = Array.from({ length: Math.max(1, Math.min(concurrency, items.length || 1)) }, async () => {
    while (next < items.length) {
      const index = next++
      results[index] = await worker(items[index], index)
    }
  })
  await Promise.all(runners)
  return results
}

function httpsCall(method, host, path, headers, body) {
  return new Promise((resolve, reject) => {
    const req = https.request({ method, host, path, headers }, (res) => {
      const chunks = []
      res.on('data', (chunk) => chunks.push(chunk))
      res.on('end', () => {
        resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') })
      })
    })
    req.on('error', reject)
    req.setTimeout(600_000, () => req.destroy(new Error(`Таймаут ${method} ${path}`)))
    if (body) {
      body.on('error', reject)
      body.pipe(req)
    } else req.end()
  })
}

export async function hashFile(path, algos) {
  const hashes = algos.map((algo) => createHash(algo))
  await pipeline(
    createReadStream(path),
    new Transform({
      transform(chunk, _enc, cb) {
        for (const hash of hashes) hash.update(chunk)
        cb()
      },
    }),
  )
  return Object.fromEntries(algos.map((algo, i) => [algo, hashes[i].digest('hex')]))
}

export async function downloadToFile(url, dest) {
  let lastError
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(120_000) })
      if (!response.ok || !response.body) {
        throw new Error(`HTTP ${response.status}`)
      }
      await mkdir(dirname(dest), { recursive: true })
      const nodeStream = Readable.fromWeb(response.body)
      await pipeline(nodeStream, createWriteStream(dest))
      return
    } catch (err) {
      lastError = err
      if (attempt === 3) break
      await new Promise((resolve) => setTimeout(resolve, 400 * 2 ** (attempt - 1)))
    }
  }
  throw new Error(`Не скачался ${url}: ${lastError instanceof Error ? lastError.message : lastError}`)
}

async function r2Request(config, method, key, payloadHash, extraHeaders, body) {
  const host = config.host || (config.accountId ? `${config.accountId}.r2.cloudflarestorage.com` : '')
  const path = `/${encodeS3Key(config.bucket)}/${encodeS3Key(key)}`
  const headers = { ...extraHeaders }
  const signed = signV4({
    method,
    host,
    path,
    headers,
    payloadHash,
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
  })
  const response = await httpsCall(
    method,
    host,
    path,
    {
      ...headers,
      Host: host,
      'x-amz-date': signed.amzDate,
      'x-amz-content-sha256': signed.payloadHash,
      Authorization: signed.authorization,
    },
    body,
  )
  return response
}

async function blobExists(config, sha256) {
  const response = await r2Request(config, 'HEAD', `blobs/${sha256}`, EMPTY_SHA256, {})
  if (response.status === 200) return true
  if (response.status === 404) return false
  throw new Error(`HEAD blobs/${sha256}: HTTP ${response.status} ${response.body.slice(0, 200)}`)
}

export async function putFile(config, key, filePath, sha256) {
  const size = (await stat(filePath)).size
  const cacheControl = cacheControlForKey(key)
  const headers = {
    'content-type': contentTypeFor(filePath),
    'cache-control': cacheControl,
    'content-length': String(size),
  }
  const response = await r2Request(
    config,
    'PUT',
    key,
    sha256,
    headers,
    createReadStream(filePath),
  )
  if (response.status !== 200 && response.status !== 201) {
    throw new Error(`PUT ${key}: HTTP ${response.status} ${response.body.slice(0, 300)}`)
  }
  return cacheControl
}

async function loadMods(packDir) {
  const modsDir = join(packDir, 'mods')
  const names = (await readdir(modsDir)).filter((name) => name.endsWith('.pw.toml')).sort()
  const mods = []
  for (const name of names) {
    const rel = `mods/${name}`
    const text = await readFile(join(packDir, rel), 'utf8')
    mods.push({ rel, text, meta: parseModMeta(text, rel) })
  }
  return mods
}

async function stagePack(config, workDir) {
  const packTomlRaw = await readFile(join(config.packDir, 'pack.toml'), 'utf8')
  const indexRaw = await readFile(join(config.packDir, 'index.toml'), 'utf8')
  const mods = await loadMods(config.packDir)
  const mirrored = []
  const skipped = []
  for (const mod of mods) {
    if (isSkippedHost(mod.meta.url, config.skipHosts) || mod.meta.url.startsWith(`${config.publicBase}/blobs/`)) {
      skipped.push(mod)
    } else {
      mirrored.push(mod)
    }
  }

  const jarDir = join(workDir, 'jars')
  await mkdir(jarDir, { recursive: true })
  const jars = await mapPool(mirrored, 6, async (mod) => {
    const dest = join(jarDir, mod.rel.replace(/[^\w.-]+/g, '_'))
    await downloadToFile(mod.meta.url, dest)
    const digests = await hashFile(dest, ['sha256', mod.meta.hashFormat])
    const actual = digests[mod.meta.hashFormat]
    if (actual !== mod.meta.hash) {
      throw new Error(`Хэш не совпал: ${mod.rel} (ожидали ${mod.meta.hashFormat} ${mod.meta.hash}, получили ${actual})`)
    }
    return { mod, dest, sha256: digests.sha256 }
  })

  const hashByFile = new Map()
  const rewritten = new Map()
  for (const jar of jars) {
    const blobUrl = `${config.publicBase}/blobs/${jar.sha256}`
    const next = rewriteDownloadUrl(jar.mod.text, jar.mod.meta.url, blobUrl)
    rewritten.set(jar.mod.rel, next)
    hashByFile.set(jar.mod.rel, sha256Text(next))
  }

  const indexText = replaceIndexHashes(indexRaw, hashByFile)
  const packText = replacePackIndexHash(packTomlRaw, sha256Text(indexText))

  const stageDir = join(workDir, 'stage')
  await mkdir(stageDir, { recursive: true })
  const published = []
  for (const rel of listIndexFiles(indexText)) {
    if (!isPublishedPackPath(rel)) continue
    const from = rewritten.has(rel) ? null : join(config.packDir, rel)
    const dest = join(stageDir, rel)
    await mkdir(dirname(dest), { recursive: true })
    if (rewritten.has(rel)) await writeFile(dest, rewritten.get(rel))
    else await copyFile(from, dest)
    published.push(rel)
  }
  await writeFile(join(stageDir, 'index.toml'), indexText)
  await writeFile(join(stageDir, 'pack.toml'), packText)
  if (!published.includes('index.toml')) published.push('index.toml')
  if (!published.includes('pack.toml')) published.push('pack.toml')

  return {
    mods: mods.length,
    mirrored: jars,
    skipped: skipped.map((mod) => ({ rel: mod.rel, url: mod.meta.url })),
    published,
    stageDir,
    indexHash: sha256Text(indexText),
  }
}

async function publish(config) {
  const workDir = join(tmpdir(), `ikaria-pack-${Date.now()}`)
  await mkdir(workDir, { recursive: true })
  try {
    console.log(`Сборка: ${config.packDir}`)
    console.log(`Бакет: ${config.bucket}, префикс: ${config.prefix}, адрес: ${config.publicBase}`)
    const staged = await stagePack(config, workDir)
    console.log(
      `Моды: ${staged.mods}, в blobs: ${staged.mirrored.length}, без зеркала: ${staged.skipped.length}, файлов пака: ${staged.published.length}`,
    )
    for (const item of staged.skipped) {
      console.log(`  без зеркала ${item.rel} ← ${item.url}`)
    }
    if (config.dryRun) {
      console.log('Сухой прогон: скачивание и заливка пропущены.')
      console.log(`Cache-Control пака: ${PACK_CACHE_CONTROL}`)
      console.log(`Cache-Control blobs: ${BLOB_CACHE_CONTROL}`)
      return staged
    }

    let blobUploads = 0
    let blobSkips = 0
    await mapPool(staged.mirrored, 4, async (jar) => {
      const key = `blobs/${jar.sha256}`
      if (await blobExists(config, jar.sha256)) {
        blobSkips++
        return
      }
      const cacheControl = await putFile(config, key, jar.dest, jar.sha256)
      blobUploads++
      console.log(`blob ${jar.sha256.slice(0, 12)} ${cacheControl}`)
    })

    await mapPool(staged.published, 6, async (rel) => {
      const filePath = join(staged.stageDir, rel)
      const sha256 = (await hashFile(filePath, ['sha256'])).sha256
      const key = `${config.prefix}/${rel}`
      const cacheControl = await putFile(config, key, filePath, sha256)
      console.log(`${key} ${cacheControl}`)
    })

    console.log(`Готово. Новых blobs: ${blobUploads}, уже были: ${blobSkips}, файлов пака: ${staged.published.length}`)
    console.log(`pack.toml: ${config.publicBase}/${config.prefix}/pack.toml`)
    return { ...staged, blobUploads, blobSkips }
  } finally {
    await rm(workDir, { recursive: true, force: true })
  }
}

async function main() {
  if (hasFlag('--help') || hasFlag('-h')) {
    console.log(helpText())
    return
  }
  const config = readConfig(await loadRepoEnv())
  if (config.dryRun) {
    const mods = await loadMods(config.packDir)
    const indexText = await readFile(join(config.packDir, 'index.toml'), 'utf8')
    const mirrored = mods.filter((mod) => !isSkippedHost(mod.meta.url, config.skipHosts))
    const skipped = mods.filter((mod) => isSkippedHost(mod.meta.url, config.skipHosts))
    const published = listIndexFiles(indexText).filter(isPublishedPackPath)
    console.log(`Сборка: ${config.packDir}`)
    console.log(`Бакет: ${config.bucket}, префикс: ${config.prefix}, адрес: ${config.publicBase}`)
    console.log(`Моды: ${mods.length}, в blobs: ${mirrored.length}, без зеркала: ${skipped.length}, файлов пака: ${published.length + 2}`)
    for (const mod of skipped) console.log(`  без зеркала ${mod.rel} ← ${mod.meta.url}`)
    console.log('Сухой прогон: скачивание и заливка пропущены.')
    console.log(`Cache-Control пака: ${PACK_CACHE_CONTROL}`)
    console.log(`Cache-Control blobs: ${BLOB_CACHE_CONTROL}`)
    return
  }
  await publish(config)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err)
    process.exitCode = 1
  })
}
