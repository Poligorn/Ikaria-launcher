import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import {
  GITHUB_OWNER,
  GITHUB_REPO,
  RELEASES_LATEST_URL,
  createAutoUpdateService,
  describeUpdateError,
  manualDownloadUrl,
  resolveAutoUpdateMode,
  type UpdaterLike,
} from '../electron/services/auto-updater'
import { LAUNCHER_VERSION, type AutoUpdateState, type LauncherManifest } from '../shared/types'

class FakeUpdater extends EventEmitter {
  autoDownload = true // electron-updater default; the service must turn it off
  autoInstallOnAppQuit = true // same
  autoRunAppAfterInstall?: boolean
  allowPrerelease?: boolean
  allowDowngrade?: boolean
  verifyUpdateCodeSignature?: (names: string[], path: string) => Promise<string | null>
  setFeedURL = vi.fn()
  checkForUpdates = vi.fn(async () => {
    this.emit('checking-for-update')
    this.emit('update-available', { version: '0.3.0' })
    return {}
  })
  downloadUpdate = vi.fn(async () => {
    this.emit('download-progress', { percent: 42.4 })
    this.emit('download-progress', { percent: 100 })
    this.emit('update-downloaded', { version: '0.3.0' })
    return ['file']
  })
  quitAndInstall = vi.fn()
}

function setup(opts: {
  platform: NodeJS.Platform
  isPackaged?: boolean
  env?: Record<string, string | undefined>
  updater?: FakeUpdater
}) {
  const updater = opts.updater ?? new FakeUpdater()
  const states: AutoUpdateState[] = []
  const loadUpdater = vi.fn(async () => updater as unknown as UpdaterLike)
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
  const service = createAutoUpdateService({
    platform: opts.platform,
    isPackaged: opts.isPackaged ?? true,
    env: opts.env ?? {},
    loadUpdater,
    emit: (s) => states.push(s),
    log,
  })
  return { updater, states, loadUpdater, service, log }
}

describe('auto-update mode', () => {
  it('macOS never uses electron-updater, even when packaged', () => {
    expect(resolveAutoUpdateMode('darwin', true, {})).toBe('disabled')
    expect(resolveAutoUpdateMode('darwin', true, { APPIMAGE: '/x' })).toBe('disabled')
  })
  it('dev runs are disabled on every platform', () => {
    for (const p of ['win32', 'linux', 'darwin'] as const) expect(resolveAutoUpdateMode(p, false, {})).toBe('disabled')
  })
  it('Windows installer = auto, Windows portable = manual (notify only)', () => {
    expect(resolveAutoUpdateMode('win32', true, {})).toBe('auto')
    expect(resolveAutoUpdateMode('win32', true, { PORTABLE_EXECUTABLE_FILE: 'C:\\x\\Ikaria.exe' })).toBe('manual')
  })
  it('Linux: auto only for an AppImage', () => {
    expect(resolveAutoUpdateMode('linux', true, { APPIMAGE: '/home/u/Ikaria.AppImage' })).toBe('auto')
    expect(resolveAutoUpdateMode('linux', true, {})).toBe('disabled')
  })
})

describe('macOS keeps the manual banner flow', () => {
  it('does not load, configure or call electron-updater', async () => {
    const { service, loadUpdater, updater, states } = setup({ platform: 'darwin' })
    await service.init()
    await service.download()
    service.install()
    expect(loadUpdater).not.toHaveBeenCalled()
    expect(updater.checkForUpdates).not.toHaveBeenCalled()
    expect(updater.downloadUpdate).not.toHaveBeenCalled()
    expect(updater.quitAndInstall).not.toHaveBeenCalled()
    expect(updater.setFeedURL).not.toHaveBeenCalled()
    expect(states).toEqual([])
    expect(service.getState()).toEqual({ status: 'disabled', mode: 'disabled' })
  })

  it('the renderer falls back to the checkUpdateBanner flow (mode disabled → legacy banner)', () => {
    const app = readFileSync('src/App.tsx', 'utf8')
    expect(app).toMatch(/autoUpdate\.mode === 'disabled' && update\.available/)
    expect(app).toContain('openExternal(update.downloadUrl!)')
  })
})

describe.each(['win32', 'linux'] as const)('%s initialisation', (platform) => {
  const env = platform === 'linux' ? { APPIMAGE: '/home/u/Ikaria.AppImage' } : {}

  it('turns off autoDownload and autoInstallOnAppQuit and uses the GitHub feed', async () => {
    const { service, updater, loadUpdater } = setup({ platform, env })
    await service.init()
    expect(loadUpdater).toHaveBeenCalledTimes(1)
    expect(updater.autoDownload).toBe(false)
    expect(updater.autoInstallOnAppQuit).toBe(false)
    expect(updater.allowPrerelease).toBe(false)
    expect(updater.setFeedURL).toHaveBeenCalledWith({
      provider: 'github',
      owner: GITHUB_OWNER,
      repo: GITHUB_REPO,
    })
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1)
  })

  it('does not run in an unpackaged dev build', async () => {
    const { service, loadUpdater } = setup({ platform, env, isPackaged: false })
    await service.init()
    expect(loadUpdater).not.toHaveBeenCalled()
  })

  it('never downloads or installs on its own after the check', async () => {
    const { service, updater } = setup({ platform, env })
    await service.init()
    expect(service.getState().status).toBe('available')
    expect(updater.downloadUpdate).not.toHaveBeenCalled()
    expect(updater.quitAndInstall).not.toHaveBeenCalled()
  })
})

describe('update lifecycle (Windows installer)', () => {
  it('checking → available → download → downloading → downloaded → quitAndInstall', async () => {
    const { service, updater, states } = setup({ platform: 'win32' })
    await service.init()

    expect(states.map((s) => s.status)).toEqual(['checking', 'available'])
    expect(service.getState()).toMatchObject({
      status: 'available',
      mode: 'auto',
      version: '0.3.0',
      fallbackUrl: 'https://github.com/Poligorn/ikaria-launcher/releases/tag/v0.3.0',
    })

    states.length = 0
    await service.download()
    expect(updater.downloadUpdate).toHaveBeenCalledTimes(1)
    expect(states.map((s) => [s.status, s.percent])).toEqual([
      ['downloading', 0],
      ['downloading', 42],
      ['downloading', 100],
      ['downloaded', 100],
    ])
    expect(service.getState()).toMatchObject({ status: 'downloaded', version: '0.3.0' })
    expect(updater.quitAndInstall).not.toHaveBeenCalled()

    service.install()
    expect(updater.quitAndInstall).toHaveBeenCalledTimes(1)
    expect(updater.quitAndInstall).toHaveBeenCalledWith(false, true)
  })

  it('install() is a no-op until the update is downloaded; download() needs an available update', async () => {
    const { service, updater } = setup({ platform: 'win32' })
    await service.init()
    service.install()
    expect(updater.quitAndInstall).not.toHaveBeenCalled()

    const none = setup({ platform: 'win32' })
    none.updater.checkForUpdates.mockImplementation(async () => {
      none.updater.emit('checking-for-update')
      none.updater.emit('update-not-available', { version: LAUNCHER_VERSION })
      return {}
    })
    await none.service.init()
    expect(none.service.getState().status).toBe('idle')
    await none.service.download()
    expect(none.updater.downloadUpdate).not.toHaveBeenCalled()
  })

  it('skips the Windows signature check for unsigned builds', async () => {
    const { service, updater } = setup({ platform: 'win32' })
    updater.verifyUpdateCodeSignature = async () => 'bad signature'
    await service.init()
    await expect(updater.verifyUpdateCodeSignature!(['Someone'], 'C:\\tmp\\setup.exe')).resolves.toBeNull()
  })
})

describe('Windows portable: notify only', () => {
  it('reports the new version with the manual link and never downloads', async () => {
    const { service, updater } = setup({ platform: 'win32', env: { PORTABLE_EXECUTABLE_FILE: 'C:\\Ikaria.exe' } })
    await service.init()
    expect(service.getState()).toMatchObject({
      status: 'available',
      mode: 'manual',
      version: '0.3.0',
      fallbackUrl: manualDownloadUrl('0.3.0'),
    })
    await service.download()
    service.install()
    expect(updater.downloadUpdate).not.toHaveBeenCalled()
    expect(updater.quitAndInstall).not.toHaveBeenCalled()
    expect(updater.autoDownload).toBe(false)
  })
})

describe('errors and unsigned builds', () => {
  it('a signature failure during download gives a clear Russian message and the manual link', async () => {
    const { service, updater, states, log } = setup({ platform: 'win32' })
    updater.downloadUpdate.mockImplementation(async () => {
      const err = new Error('New version 0.3.0 is not signed by the application owner: publisherNames: X')
      updater.emit('error', err)
      throw err
    })
    await service.init()
    await expect(service.download()).resolves.toBeUndefined()
    const s = service.getState()
    expect(s.status).toBe('error')
    expect(s.message).toMatch(/подпись/)
    expect(s.message).toMatch(/вручную/)
    expect(s.fallbackUrl).toBe('https://github.com/Poligorn/ikaria-launcher/releases/tag/v0.3.0')
    expect(states.filter((x) => x.status === 'error')).toHaveLength(1) // event + rejection → one state
    expect(log.error).toHaveBeenCalled()
    expect(s.message).not.toContain('publisherNames')
  })

  it('a network failure during download is reported without crashing', async () => {
    const { service, updater } = setup({ platform: 'linux', env: { APPIMAGE: '/a.AppImage' } })
    updater.downloadUpdate.mockRejectedValue(new Error('net::ERR_INTERNET_DISCONNECTED'))
    await service.init()
    await service.download()
    expect(service.getState()).toMatchObject({ status: 'error', fallbackUrl: manualDownloadUrl('0.3.0') })
    expect(service.getState().message).toMatch(/соединения/)
  })

  it('a failed quitAndInstall surfaces the error state', async () => {
    const { service, updater } = setup({ platform: 'win32' })
    await service.init()
    await service.download()
    updater.quitAndInstall.mockImplementation(() => {
      throw new Error('spawn EPERM')
    })
    expect(() => service.install()).not.toThrow()
    expect(service.getState()).toMatchObject({ status: 'error', version: '0.3.0' })
    expect(service.getState().fallbackUrl).toBe(manualDownloadUrl('0.3.0'))
  })

  it('an offline startup check stays silent (no error banner)', async () => {
    const { service, updater, log } = setup({ platform: 'win32' })
    updater.checkForUpdates.mockImplementation(async () => {
      updater.emit('checking-for-update')
      const err = new Error('net::ERR_INTERNET_DISCONNECTED')
      updater.emit('error', err)
      throw err
    })
    await expect(service.init()).resolves.toBeUndefined()
    expect(service.getState().status).toBe('idle')
    expect(log.warn).toHaveBeenCalled()
  })

  it('a failing electron-updater load disables the service instead of crashing', async () => {
    const service = createAutoUpdateService({
      platform: 'win32',
      isPackaged: true,
      env: {},
      loadUpdater: async () => {
        throw new Error('Cannot find module')
      },
      emit: () => {},
    })
    await expect(service.init()).resolves.toBeUndefined()
    expect(service.getState().status).toBe('disabled')
  })

  it('describeUpdateError never leaks raw technical text', () => {
    expect(describeUpdateError(new Error('ERR_UPDATER_INVALID_SIGNATURE'))).toMatch(/подпись/)
    expect(describeUpdateError(new Error('weird'))).toMatch(/вручную/)
    expect(describeUpdateError(undefined)).toMatch(/вручную/)
  })

  it('manual fallback URLs point to the GitHub Releases page', () => {
    expect(manualDownloadUrl()).toBe(RELEASES_LATEST_URL)
    expect(manualDownloadUrl('v1.2.3')).toBe('https://github.com/Poligorn/ikaria-launcher/releases/tag/v1.2.3')
  })
})

describe('0.2.1 → 0.2.2 upgrade path', () => {
  /** Simulates an installed 0.2.1 build that discovers the published 0.2.2 release. */
  function setupFor022(opts: {
    platform: NodeJS.Platform
    env?: Record<string, string | undefined>
  }) {
    const updater = new FakeUpdater()
    updater.checkForUpdates.mockImplementation(async () => {
      updater.emit('checking-for-update')
      updater.emit('update-available', { version: '0.2.2' })
      return {}
    })
    updater.downloadUpdate.mockImplementation(async () => {
      updater.emit('download-progress', { percent: 55 })
      updater.emit('update-downloaded', { version: '0.2.2' })
      return ['file']
    })
    return setup({ platform: opts.platform, env: opts.env, updater })
  }

  it('Windows NSIS (latest.yml): detects 0.2.2 and can download + install', async () => {
    const { service, updater } = setupFor022({ platform: 'win32' })
    await service.init()
    expect(service.getState()).toMatchObject({
      status: 'available',
      mode: 'auto',
      version: '0.2.2',
      fallbackUrl: manualDownloadUrl('0.2.2'),
    })
    await service.download()
    expect(updater.downloadUpdate).toHaveBeenCalledTimes(1)
    expect(service.getState()).toMatchObject({ status: 'downloaded', version: '0.2.2' })
    service.install()
    expect(updater.quitAndInstall).toHaveBeenCalledWith(false, true)
  })

  it('Linux AppImage (latest-linux.yml): detects 0.2.2 and can download + install', async () => {
    const { service, updater } = setupFor022({
      platform: 'linux',
      env: { APPIMAGE: '/home/u/IkariaLauncher-0.2.1-linux.AppImage' },
    })
    await service.init()
    expect(service.getState()).toMatchObject({
      status: 'available',
      mode: 'auto',
      version: '0.2.2',
      fallbackUrl: 'https://github.com/Poligorn/ikaria-launcher/releases/tag/v0.2.2',
    })
    await service.download()
    service.install()
    expect(updater.quitAndInstall).toHaveBeenCalledTimes(1)
  })

  it('Windows portable: offers a manual banner for 0.2.2 (no in-app download)', async () => {
    const { service, updater } = setupFor022({
      platform: 'win32',
      env: { PORTABLE_EXECUTABLE_FILE: 'C:\\IkariaLauncher-0.2.1-win-portable.exe' },
    })
    await service.init()
    expect(service.getState()).toMatchObject({
      status: 'available',
      mode: 'manual',
      version: '0.2.2',
      fallbackUrl: manualDownloadUrl('0.2.2'),
    })
    await service.download()
    service.install()
    expect(updater.downloadUpdate).not.toHaveBeenCalled()
    expect(updater.quitAndInstall).not.toHaveBeenCalled()
  })

  it('macOS stays on the manual launcher.json banner (electron-updater disabled)', async () => {
    const { service, loadUpdater } = setupFor022({ platform: 'darwin' })
    await service.init()
    expect(loadUpdater).not.toHaveBeenCalled()
    expect(service.getState()).toEqual({ status: 'disabled', mode: 'disabled' })
    // Legacy checkUpdateBanner: remote latest 0.2.2 beats an installed 0.2.1.
    const orchestrator = readFileSync('electron/services/orchestrator.ts', 'utf8')
    expect(orchestrator).toMatch(/compareSemver\(latest, LAUNCHER_VERSION\)/)
    const manifest = JSON.parse(readFileSync('public/launcher.json', 'utf8')) as LauncherManifest
    expect(manifest.latestLauncherVersion).toBe('0.2.3')
    expect(manifest.downloads.macArm64).toContain('IkariaLauncher-0.2.3-mac-arm64.dmg')
    expect(manifest.downloads.macX64).toContain('IkariaLauncher-0.2.3-mac-x64.dmg')
  })
})

describe('release config', () => {
  const read = (p: string) => readFileSync(p, 'utf8')

  it('electron-builder builds NSIS next to portable (latest.yml) and keeps win-portable.exe', () => {
    const yml = read('electron-builder.yml')
    expect(yml).toMatch(/- target: portable/)
    expect(yml).toMatch(/- target: nsis/)
    expect(yml).toContain('IkariaLauncher-${version}-win-portable.${ext}')
    expect(yml).toMatch(/provider: github\s+owner: Poligorn\s+repo: ikaria-launcher/)
    expect(JSON.parse(read('package.json')).scripts['dist:win']).toContain('portable nsis')
  })

  it('the release workflow uploads latest*.yml (Windows + Linux), .exe and .blockmap files', () => {
    const wf = read('.github/workflows/build.yml')
    expect(wf).toContain('dist/latest*.yml')
    expect(wf).toContain('dist/*.exe')
    expect(wf).toContain('dist/*.blockmap')
    expect(wf).toContain('dist/*.AppImage')
    // electron-builder emits latest.yml (NSIS) and latest-linux.yml (AppImage).
    const yml = read('electron-builder.yml')
    expect(yml).toMatch(/nsis:[\s\S]*artifactName: IkariaLauncher-\$\{version\}-win-setup\.\$\{ext\}/)
    expect(yml).toMatch(/linux:[\s\S]*- target: AppImage/)
    expect(yml).toContain('IkariaLauncher-${version}-linux.${ext}')
  })

  it('0.2.3 artifact filenames stay consistent across electron-builder and launcher.json', () => {
    const pkg = JSON.parse(read('package.json')) as { version: string }
    const manifest = JSON.parse(read('public/launcher.json')) as LauncherManifest
    const yml = read('electron-builder.yml')
    expect(pkg.version).toBe('0.2.3')
    const expected = {
      macArm64: `IkariaLauncher-${pkg.version}-mac-arm64.dmg`,
      macX64: `IkariaLauncher-${pkg.version}-mac-x64.dmg`,
      windows: `IkariaLauncher-${pkg.version}-win-portable.exe`,
      linuxAppImage: `IkariaLauncher-${pkg.version}-linux.AppImage`,
      winSetup: `IkariaLauncher-${pkg.version}-win-setup.exe`,
    }
    expect(manifest.downloads.macArm64).toContain(expected.macArm64)
    expect(manifest.downloads.macX64).toContain(expected.macX64)
    expect(manifest.downloads.windows).toContain(expected.windows)
    expect(manifest.downloads.linuxAppImage).toContain(expected.linuxAppImage)
    // electron-builder templates resolve ${version} from package.json → same filenames.
    expect(yml).toContain('IkariaLauncher-${version}-mac-${arch}.${ext}')
    expect(yml).toContain('IkariaLauncher-${version}-win-portable.${ext}')
    expect(yml).toContain('IkariaLauncher-${version}-win-setup.${ext}')
    expect(yml).toContain('IkariaLauncher-${version}-linux.${ext}')
    expect(expected.winSetup).toBe(`IkariaLauncher-0.2.3-win-setup.exe`)
  })

  it('version is 0.2.3 everywhere (package.json, LAUNCHER_VERSION, launcher.json)', () => {
    const pkg = JSON.parse(read('package.json')) as { version: string }
    const manifest = JSON.parse(read('public/launcher.json')) as LauncherManifest
    expect(pkg.version).toBe('0.2.3')
    expect(LAUNCHER_VERSION).toBe('0.2.3')
    expect(manifest.latestLauncherVersion).toBe('0.2.3')
    expect(manifest.minLauncherVersion).toBe('0.1.0')
    for (const url of Object.values(manifest.downloads)) expect(url).toContain('IkariaLauncher-0.2.3-')
    for (const url of Object.values(manifest.downloadMirrors ?? {})) expect(url).toContain('IkariaLauncher-0.2.3-')
    expect(read('electron/services/manifest.ts')).toContain("latestLauncherVersion: '0.2.3'")
    expect(read('src/App.tsx')).toContain("latestLauncherVersion: '0.2.3'")
  })
})
