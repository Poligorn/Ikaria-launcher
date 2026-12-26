import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  cacheControlForKey,
  encodeS3Key,
  isPublishedPackPath,
  isSkippedHost,
  mergeEnv,
  parseEnvText,
  parseModMeta,
  readConfig,
  replaceIndexHashes,
  replacePackIndexHash,
  rewriteDownloadUrl,
  signV4,
} from '../scripts/publish-pack-r2.mjs'

const META = `name = "Example"
filename = "example.jar"
side = "both"

[download]
url = "https://cdn.modrinth.com/data/abc/example.jar"
hash-format = "sha512"
hash = "abcd"

[update]
`

describe('publish-pack-r2', () => {
  it('keeps pack files for a minute and blobs for a year', () => {
    expect(cacheControlForKey('pack/dev/pack.toml')).toBe('public, max-age=60')
    expect(cacheControlForKey('pack/dev/index.toml')).toBe('public, max-age=60')
    expect(cacheControlForKey('pack/dev/mods/example.pw.toml')).toBe('public, max-age=60')
    expect(cacheControlForKey('blobs/abc')).toBe('public, max-age=31536000, immutable')
    expect(cacheControlForKey('java/temurin-21-linux-x64.tar.gz')).toBe('public, max-age=31536000, immutable')
    expect(cacheControlForKey('minecraft/libraries.minecraft.net/com/example/lib.jar')).toBe(
      'public, max-age=31536000, immutable',
    )
    expect(cacheControlForKey('launcher/IkariaLauncher-0.2.3-win-portable.exe')).toBe(
      'public, max-age=31536000, immutable',
    )
    expect(cacheControlForKey('launcher/news.json')).toBe('public, max-age=60')
  })

  it('encodes spaces and plus signs, and keeps slashes', () => {
    expect(encodeS3Key('pack/dev/Create Style 1.21.zip')).toBe('pack/dev/Create%20Style%201.21.zip')
    expect(encodeS3Key('blobs/aa+bb')).toBe('blobs/aa%2Bbb')
  })

  it('publishes client pack paths and skips docs', () => {
    expect(isPublishedPackPath('mods/example.pw.toml')).toBe(true)
    expect(isPublishedPackPath('config/foo.toml')).toBe(true)
    expect(isPublishedPackPath('resourcepacks/Ikaria RU.zip')).toBe(true)
    expect(isPublishedPackPath('docs/index.md')).toBe(false)
    expect(isPublishedPackPath('../secret')).toBe(false)
  })

  it('leaves FTB maven off the mirror', () => {
    const skip = new Set(['maven.ftb.dev'])
    expect(isSkippedHost('https://maven.ftb.dev/releases/dev/ftb/mods/x.jar', skip)).toBe(true)
    expect(isSkippedHost('https://cdn.modrinth.com/data/x/y.jar', skip)).toBe(false)
  })

  it('rewrites the jar url and refreshes index and pack hashes', () => {
    const meta = parseModMeta(META, 'mods/example.pw.toml')
    expect(meta.hashFormat).toBe('sha512')
    const rewritten = rewriteDownloadUrl(META, meta.url, 'https://dl.mc-asi.online/blobs/ff')
    expect(rewritten).toContain('url = "https://dl.mc-asi.online/blobs/ff"')
    expect(rewritten).not.toContain('cdn.modrinth.com')

    const fileHash = createHash('sha256').update(rewritten).digest('hex')
    const index = replaceIndexHashes(
      'hash-format = "sha256"\n\n[[files]]\nfile = "mods/example.pw.toml"\nhash = "aa"\nmetafile = true\n',
      new Map([['mods/example.pw.toml', fileHash]]),
    )
    expect(index).toContain(`hash = "${fileHash}"`)
    const indexHash = createHash('sha256').update(index).digest('hex')
    const pack = replacePackIndexHash(
      '[index]\nfile = "index.toml"\nhash-format = "sha256"\nhash = "aa"\n\n[versions]\nminecraft = "1.21.1"\n',
      indexHash,
    )
    expect(pack).toContain(`hash = "${indexHash}"`)
    expect(pack).toContain('minecraft = "1.21.1"')
  })

  it('signs the same request the same way', () => {
    const now = new Date('2026-12-14T16:00:00.000Z')
    const first = signV4({
      method: 'PUT',
      host: 'account.r2.cloudflarestorage.com',
      path: '/ikaria-dl/blobs/ff',
      headers: { 'content-type': 'application/java-archive', 'cache-control': 'public, max-age=31536000, immutable' },
      payloadHash: 'ff',
      accessKeyId: 'key',
      secretAccessKey: 'secret',
      now,
    })
    const second = signV4({
      method: 'PUT',
      host: 'account.r2.cloudflarestorage.com',
      path: '/ikaria-dl/blobs/ff',
      headers: { 'cache-control': 'public, max-age=31536000, immutable', 'content-type': 'application/java-archive' },
      payloadHash: 'ff',
      accessKeyId: 'key',
      secretAccessKey: 'secret',
      now,
    })
    expect(first.authorization).toBe(second.authorization)
    expect(first.authorization).toContain('SignedHeaders=')
    expect(first.amzDate).toBe('20261214T160000Z')
  })

  it('prefers CLOUDFLARE_R2 names and falls back to R2 names', () => {
    const noFlags = () => false
    const preferred = readConfig(
      {
        PACK_DIR: '/pack',
        CLOUDFLARE_R2_ACCESS_KEY_ID: 'cf-key',
        CLOUDFLARE_R2_SECRET_ACCESS_KEY: 'cf-secret',
        CLOUDFLARE_R2_ENDPOINT: 'https://acct.r2.cloudflarestorage.com/unused',
        CLOUDFLARE_R2_BUCKET: 'ikaria-dl',
        R2_ACCESS_KEY_ID: 'old-key',
        R2_ACCOUNT_ID: 'other',
      },
      noFlags,
      () => undefined,
    )
    expect(preferred.accessKeyId).toBe('cf-key')
    expect(preferred.secretAccessKey).toBe('cf-secret')
    expect(preferred.host).toBe('acct.r2.cloudflarestorage.com')
    expect(preferred.bucket).toBe('ikaria-dl')

    const fallback = readConfig(
      {
        PACK_DIR: '/pack',
        R2_ACCESS_KEY_ID: 'old-key',
        R2_SECRET_ACCESS_KEY: 'old-secret',
        R2_ACCOUNT_ID: 'acct',
        R2_BUCKET: 'other-bucket',
      },
      noFlags,
      () => undefined,
    )
    expect(fallback.accessKeyId).toBe('old-key')
    expect(fallback.secretAccessKey).toBe('old-secret')
    expect(fallback.host).toBe('acct.r2.cloudflarestorage.com')
    expect(fallback.bucket).toBe('other-bucket')
  })

  it('reads .env text and does not override variables already set', () => {
    const parsed = parseEnvText('# comment\nCLOUDFLARE_R2_ACCESS_KEY_ID=from-file\nR2_BUCKET="ikaria-dl"\n')
    const merged = mergeEnv({ CLOUDFLARE_R2_ACCESS_KEY_ID: 'from-env' }, parsed)
    expect(merged.CLOUDFLARE_R2_ACCESS_KEY_ID).toBe('from-env')
    expect(merged.R2_BUCKET).toBe('ikaria-dl')
  })

  it('names missing keys without echoing their values', () => {
    expect(() =>
      readConfig({ PACK_DIR: '/pack', CLOUDFLARE_R2_SECRET_ACCESS_KEY: 'do-not-print' }, () => false, () => undefined),
    ).toThrowError(/^Нет ключей R2: CLOUDFLARE_R2_ACCESS_KEY_ID, CLOUDFLARE_R2_ENDPOINT/)
  })
})
