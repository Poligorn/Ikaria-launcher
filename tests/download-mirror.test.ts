import { describe, expect, it } from 'vitest'
import {
  mirrorUrlForLauncherDownload,
  mirrorUrlForMinecraft,
  mirrorUrlForNews,
  mirrorUrlForPackFile,
  javaMirrorUrl,
} from '../shared/download-mirror'

describe('download mirror urls', () => {
  it('maps GitHub pack files and leaves other hosts alone', () => {
    expect(mirrorUrlForPackFile('https://raw.githubusercontent.com/Poligorn/MC-Ikaria/dev/pack.toml')).toBe(
      'https://dl.mc-asi.online/pack/dev/pack.toml',
    )
    expect(
      mirrorUrlForPackFile('https://raw.githubusercontent.com/Poligorn/MC-Ikaria/main/mods/aero-couriers.pw.toml'),
    ).toBe('https://dl.mc-asi.online/pack/stable/mods/aero-couriers.pw.toml')
    expect(mirrorUrlForPackFile('https://mediafilez.forgecdn.net/files/1/2/a.jar')).toBeNull()
  })

  it('maps launcher, news, java and minecraft files', () => {
    expect(
      mirrorUrlForLauncherDownload(
        'https://github.com/Poligorn/ikaria-launcher/releases/latest/download/IkariaLauncher-0.2.2-win-portable.exe',
      ),
    ).toBe('https://dl.mc-asi.online/launcher/IkariaLauncher-0.2.2-win-portable.exe')
    expect(mirrorUrlForNews('https://raw.githubusercontent.com/Poligorn/ikaria-launcher/main/public/news.json')).toBe(
      'https://dl.mc-asi.online/launcher/news.json',
    )
    expect(javaMirrorUrl('windows', 'x64', 'zip')).toBe('https://dl.mc-asi.online/java/temurin-21-windows-x64.zip')
    expect(mirrorUrlForMinecraft('https://libraries.minecraft.net/com/example/lib.jar')).toBe(
      'https://dl.mc-asi.online/minecraft/libraries.minecraft.net/com/example/lib.jar',
    )
    expect(mirrorUrlForMinecraft('https://maven.ftb.dev/releases/x.jar')).toBeNull()
  })
})
