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
  it('builds only macOS and Windows portable (no Linux, no NSIS installer)', () => {
    expect(yml).not.toMatch(/^linux:/m)
    expect(yml).not.toMatch(/AppImage|target: (deb|rpm|nsis)/)
    expect(yml).toMatch(/win:[\s\S]*- target: portable/)
    expect(yml).toMatch(/mac:[\s\S]*- target: zip/)
    expect(Object.keys(pkg.scripts)).not.toContain('dist:linux')
  })
})
