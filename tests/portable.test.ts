import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { PORTABLE_DATA_DIR, portableUserDataDir } from '../electron/main/portable'

describe('portable userData', () => {
  it('Windows portable .exe keeps data next to the .exe', () => {
    expect(portableUserDataDir({ PORTABLE_EXECUTABLE_DIR: 'D:\\Games\\Ikaria' }, 'win32')).toBe(
      join('D:\\Games\\Ikaria', PORTABLE_DATA_DIR),
    )
  })
  it('regular builds keep the default userData', () => {
    expect(portableUserDataDir({}, 'win32')).toBeNull()
    expect(portableUserDataDir({ PORTABLE_EXECUTABLE_DIR: '  ' }, 'win32')).toBeNull()
    expect(portableUserDataDir({ PORTABLE_EXECUTABLE_DIR: '/x' }, 'darwin')).toBeNull()
  })
})

describe('electron-builder config', () => {
  const yml = readFileSync('electron-builder.yml', 'utf8')
  const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { scripts: Record<string, string> }
  it('builds macOS, Windows (portable + NSIS) and Linux (AppImage)', () => {
    expect(yml).toMatch(/mac:[\s\S]*- target: dmg/)
    expect(yml).toMatch(/mac:[\s\S]*- target: zip/)
    // NSIS exists to produce the installer + latest.yml that electron-updater reads.
    expect(yml).toMatch(/win:[\s\S]*- target: portable/)
    expect(yml).toMatch(/win:[\s\S]*- target: nsis/)
    expect(yml).toMatch(/^linux:/m)
    expect(yml).toMatch(/linux:[\s\S]*- target: AppImage/)
    expect(yml).toMatch(/linux:[\s\S]*category: Game/)
    expect(yml).toMatch(/artifactName: IkariaLauncher-\$\{version\}-linux\.\$\{ext\}/)
    expect(yml).not.toMatch(/target: (deb|rpm)/)
    expect(pkg.scripts['dist:linux']).toContain('--linux AppImage')
  })
  it('CI release matrix builds all three platforms and publishes AppImage + yml', () => {
    const wf = readFileSync('.github/workflows/build.yml', 'utf8')
    expect(wf).toMatch(/os: ubuntu-latest\s+target: linux/)
    expect(wf).toContain('pnpm dist:linux')
    expect(wf.match(/dist\/\*\.AppImage/g)?.length).toBe(2)
  })
})
