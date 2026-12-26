import { describe, expect, it } from 'vitest'
import {
  collectHttpUrls,
  collectMavenCoords,
  javaAdoptiumUrl,
  javaMirrorKey,
  launcherArtifactNames,
  mavenUrl,
  minecraftMirrorKey,
  readPackVersions,
} from '../scripts/publish-mirror-r2.mjs'

describe('publish-mirror-r2', () => {
  it('names Java, Minecraft and launcher objects the way the launcher fallback expects', () => {
    expect(javaMirrorKey('windows', 'x64', 'zip')).toBe('java/temurin-21-windows-x64.zip')
    expect(javaAdoptiumUrl('linux', 'aarch64')).toContain('/linux/aarch64/jdk/')
    expect(minecraftMirrorKey('https://libraries.minecraft.net/com/example/lib.jar')).toBe(
      'minecraft/libraries.minecraft.net/com/example/lib.jar',
    )
    expect(minecraftMirrorKey('https://maven.ftb.dev/releases/x.jar')).toBeNull()
    expect(launcherArtifactNames('0.2.3')).toEqual([
      'IkariaLauncher-0.2.3-win-portable.exe',
      'IkariaLauncher-0.2.3-win-setup.exe',
      'IkariaLauncher-0.2.3-linux.AppImage',
      'IkariaLauncher-0.2.3-mac-arm64.dmg',
      'IkariaLauncher-0.2.3-mac-x64.dmg',
    ])
  })

  it('reads Minecraft and NeoForge versions from pack.toml', () => {
    expect(
      readPackVersions('[versions]\nminecraft = "1.21.1"\nneoforge = "21.1.250"\n'),
    ).toEqual({ minecraft: '1.21.1', neoforge: '21.1.250' })
  })

  it('collects download urls and NeoForge maven coordinates', () => {
    const profile = {
      libraries: [
        {
          name: 'net.neoforged:neoforge:21.1.250:universal',
          downloads: { artifact: { url: 'https://maven.neoforged.net/releases/net/neoforged/neoforge/21.1.250/neoforge-21.1.250-universal.jar' } },
        },
      ],
      processors: [{ jar: 'net.neoforged.installertools:installertools:2.1.2', classpath: ['org.ow2.asm:asm:9.3'] }],
      data: { MAPPINGS: { client: '[net.neoforged:neoform:1.21.1-20240808.144430:mappings@txt]' } },
    }
    expect([...collectHttpUrls(profile)]).toEqual([
      'https://maven.neoforged.net/releases/net/neoforged/neoforge/21.1.250/neoforge-21.1.250-universal.jar',
    ])
    expect([...collectMavenCoords(profile)].sort()).toEqual([
      'net.neoforged.installertools:installertools:2.1.2',
      'net.neoforged:neoforge:21.1.250:universal',
      'net.neoforged:neoform:1.21.1-20240808.144430:mappings@txt',
      'org.ow2.asm:asm:9.3',
    ].sort())
    expect(mavenUrl('net.neoforged:neoform:1.21.1-20240808.144430:mappings@txt')).toBe(
      'https://maven.neoforged.net/releases/net/neoforged/neoform/1.21.1-20240808.144430/neoform-1.21.1-20240808.144430-mappings.txt',
    )
    expect(mavenUrl('org.ow2.asm:asm:9.3')).toBe('https://maven.neoforged.net/releases/org/ow2/asm/asm/9.3/asm-9.3.jar')
  })
})
