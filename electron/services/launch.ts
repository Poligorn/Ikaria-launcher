import { launch } from '@xmcl/core'
import type { ChildProcess } from 'node:child_process'
import { createWriteStream } from 'node:fs'
import { join } from 'node:path'
import type { PlayerProfile } from '../../shared/types'
import { ELYBY_AUTHLIB_ROOT } from '../../shared/auth'
import { getInstanceDir, getLogsDir, getMinecraftFolder } from './paths'

export interface LaunchOptions {
  versionId: string
  javaPath: string
  memoryGb: number
  profile: PlayerProfile
  quickPlayHost?: string
  gameDir?: string
  extraJvmArgs?: string[]
}

export async function launchGame(options: LaunchOptions): Promise<ChildProcess> {
  const resourcePath = getMinecraftFolder(options.gameDir)
  const gamePath = getInstanceDir(options.gameDir)
  const maxMb = Math.round(options.memoryGb * 1024)
  const minMb = Math.min(maxMb, Math.max(2048, Math.round(maxMb * 0.5)))

  const jvmArgs = [...(options.extraJvmArgs ?? [])]

  if (options.profile.provider === 'elyby') {
    jvmArgs.push(`-javaagent:${''}`) // placeholder if authlib-injector jar is added later
    jvmArgs.push(`-Dminecraft.api.auth.host=${ELYBY_AUTHLIB_ROOT}`)
    jvmArgs.push('-Dminecraft.api.account.host=https://account.ely.by/api')
    jvmArgs.push('-Dminecraft.api.session.host=https://account.ely.by/api')
    jvmArgs.push('-Dminecraft.api.services.host=https://account.ely.by/api')
  }

  // Drop empty -javaagent if no jar path
  const cleanedJvm = jvmArgs.filter((a) => a !== '-javaagent:')

  const proc = await launch({
    gamePath,
    resourcePath,
    javaPath: options.javaPath,
    version: options.versionId,
    gameProfile: {
      id: options.profile.id,
      name: options.profile.name,
    },
    accessToken: options.profile.accessToken ?? '0',
    userType: 'mojang',
    launcherName: 'IkariaLauncher',
    launcherBrand: 'IkariaLauncher',
    minMemory: minMb,
    maxMemory: maxMb,
    extraJVMArgs: cleanedJvm.length ? cleanedJvm : undefined,
    quickPlayMultiplayer: options.quickPlayHost,
    extraExecOption: {
      detached: true,
      cwd: gamePath,
    },
  })

  const logPath = join(getLogsDir(), `game-${Date.now()}.log`)
  const log = createWriteStream(logPath, { flags: 'a' })
  proc.stdout?.pipe(log)
  proc.stderr?.pipe(log)
  proc.unref()

  return proc
}
