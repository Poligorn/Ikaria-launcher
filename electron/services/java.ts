import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { platform, arch } from 'node:os'
import { createWriteStream } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { getJavaHome } from './paths'
import { javaMirrorUrl } from '../../shared/download-mirror'

const execFileAsync = promisify(execFile)

export interface JavaInstallProgress {
  phase: 'check' | 'download' | 'extract' | 'done'
  label: string
  current: number
  total: number
}

function adoptiumArch(): string {
  const a = arch()
  if (a === 'arm64') return 'aarch64'
  if (a === 'x64') return 'x64'
  return a
}

function adoptiumOs(): string {
  const p = platform()
  if (p === 'darwin') return 'mac'
  if (p === 'win32') return 'windows'
  return 'linux'
}

function javaBinary(javaHome: string): string {
  if (platform() === 'darwin') {
    const macPath = join(javaHome, 'Contents', 'Home', 'bin', 'java')
    if (existsSync(macPath)) return macPath
  }
  const bin = platform() === 'win32' ? 'java.exe' : 'java'
  return join(javaHome, 'bin', bin)
}

export async function detectJavaVersion(javaPath: string): Promise<number | null> {
  try {
    const { stderr, stdout } = await execFileAsync(javaPath, ['-version'], { timeout: 10000 })
    const text = `${stdout}\n${stderr}`
    const m = text.match(/version "(\d+)/)
    return m ? Number(m[1]) : null
  } catch {
    return null
  }
}

export async function resolveJavaPath(options: {
  customPath?: string
  gameDir?: string
}): Promise<{ path: string; managed: boolean; version?: number }> {
  if (options.customPath && existsSync(options.customPath)) {
    const version = await detectJavaVersion(options.customPath)
    if (version && version >= 21) {
      return { path: options.customPath, managed: false, version }
    }
  }

  const managedHome = getJavaHome(options.gameDir)
  const managedBin = javaBinary(managedHome)
  if (existsSync(managedBin)) {
    const version = await detectJavaVersion(managedBin)
    if (version && version >= 21) {
      return { path: managedBin, managed: true, version }
    }
  }

  // Try system java
  try {
    const { stdout } = await execFileAsync(platform() === 'win32' ? 'where' : 'which', ['java'])
    const systemJava = stdout.split(/\r?\n/).map((s) => s.trim()).find(Boolean)
    if (systemJava) {
      const version = await detectJavaVersion(systemJava)
      if (version && version >= 21) {
        return { path: systemJava, managed: false, version }
      }
    }
  } catch {
    /* no system java */
  }

  return { path: managedBin, managed: true }
}

async function extractArchive(archivePath: string, dest: string, kind: 'tar.gz' | 'zip'): Promise<void> {
  if (kind === 'tar.gz') {
    await execFileAsync('tar', ['-xzf', archivePath, '-C', dest, '--strip-components=1'])
    return
  }
  // zip (windows) — use PowerShell Expand-Archive or unzip
  if (platform() === 'win32') {
    await execFileAsync('powershell.exe', [
      '-NoProfile',
      '-Command',
      `Expand-Archive -Path '${archivePath.replace(/'/g, "''")}' -DestinationPath '${dest.replace(/'/g, "''")}' -Force`,
    ])
    return
  }
  await execFileAsync('unzip', ['-o', archivePath, '-d', dest])
}

export async function ensureJava21(
  options: {
    customPath?: string
    gameDir?: string
    onProgress?: (p: JavaInstallProgress) => void
  } = {},
): Promise<string> {
  const resolved = await resolveJavaPath(options)
  if (resolved.version && resolved.version >= 21 && existsSync(resolved.path)) {
    options.onProgress?.({ phase: 'done', label: 'Java 21 готова', current: 1, total: 1 })
    return resolved.path
  }

  const os = adoptiumOs()
  const cpu = adoptiumArch()
  const imageType = 'jdk'
  const archiveExt = os === 'windows' ? 'zip' : 'tar.gz'
  const api =
    `https://api.adoptium.net/v3/binary/latest/21/ga/${os}/${cpu}/${imageType}/hotspot/normal/eclipse?project=jdk`

  options.onProgress?.({ phase: 'download', label: 'Скачиваем Java 21…', current: 0, total: 1 })

  const javaHome = getJavaHome(options.gameDir)
  const archivePath = join(javaHome, `temurin-21.${archiveExt}`)

  const mirror = javaMirrorUrl(os, cpu, archiveExt)
  let res: Response
  try {
    res = await fetch(api, { redirect: 'follow' })
    if (!res.ok || !res.body) {
      throw new Error(`Не удалось скачать Java 21 (Adoptium HTTP ${res.status})`)
    }
  } catch (err) {
    res = await fetch(mirror, { redirect: 'follow' })
    if (!res.ok || !res.body) {
      const primary = err instanceof Error ? err.message : String(err)
      throw new Error(`Не удалось скачать Java 21 (${primary}; зеркало HTTP ${res.status})`)
    }
  }

  // Node fetch body → file
  const { Readable } = await import('node:stream')
  const nodeStream = Readable.fromWeb(res.body as import('node:stream/web').ReadableStream)
  await pipeline(nodeStream, createWriteStream(archivePath))

  options.onProgress?.({ phase: 'extract', label: 'Распаковываем Java 21…', current: 0, total: 1 })

  // Clear dest carefully: extract into javaHome
  await extractArchive(archivePath, javaHome, archiveExt === 'zip' ? 'zip' : 'tar.gz')

  // On mac, Adoptium layout may nest Contents/Home — javaBinary handles it
  // On Windows zip, may nest jdk-21.x.x+x — find java.exe
  let bin = javaBinary(javaHome)
  if (!existsSync(bin) && os === 'windows') {
    const { readdirSync, statSync } = await import('node:fs')
    for (const name of readdirSync(javaHome)) {
      const candidate = join(javaHome, name, 'bin', 'java.exe')
      if (existsSync(candidate)) {
        bin = candidate
        break
      }
      const st = statSync(join(javaHome, name))
      if (st.isDirectory()) {
        const nested = join(javaHome, name, 'bin', 'java.exe')
        if (existsSync(nested)) {
          bin = nested
          break
        }
      }
    }
  }

  if (!existsSync(bin)) {
    throw new Error('Java 21 установлена, но бинарник java не найден')
  }

  const version = await detectJavaVersion(bin)
  if (!version || version < 21) {
    throw new Error(`Ожидалась Java 21, получена ${version ?? 'unknown'}`)
  }

  options.onProgress?.({ phase: 'done', label: 'Java 21 готова', current: 1, total: 1 })
  return bin
}
