import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { arch, platform, release, totalmem } from 'node:os'
import { app } from 'electron'
import type { DiagnosticsReport, LauncherSettings, PlayerProfile } from '../../shared/types'
import { LAUNCHER_VERSION } from '../../shared/types'
import { getLogsDir } from './paths'
import { readInstalledMeta } from './packwiz-sync'

export function buildDiagnosticsReport(options: {
  settings: LauncherSettings
  profile?: PlayerProfile
  javaPath?: string
  javaVersion?: number
}): DiagnosticsReport {
  const logsDir = getLogsDir()
  let recentLog = ''
  if (existsSync(logsDir)) {
    const preferred = join(logsDir, 'launcher-latest.log')
    const files = existsSync(preferred)
      ? ['launcher-latest.log']
      : readdirSync(logsDir)
          .filter((f) => f.endsWith('.log'))
          .sort()
          .reverse()
    if (files[0]) {
      const text = readFileSync(join(logsDir, files[0]), 'utf8')
      recentLog = text.split(/\r?\n/).slice(-500).join('\n')
    }
  }

  const installed = readInstalledMeta(options.settings.gameDir)

  return {
    launcherVersion: LAUNCHER_VERSION,
    os: `${platform()} ${release()}`,
    arch: arch(),
    electron: process.versions.electron,
    node: process.versions.node,
    javaPath: options.javaPath,
    javaVersion: options.javaVersion ? String(options.javaVersion) : undefined,
    memoryGb: options.settings.memoryGb,
    packVersion: installed?.packVersion,
    minecraft: installed?.minecraft,
    neoforge: installed?.neoforge,
    profile: options.profile,
    recentLog,
    createdAt: new Date().toISOString(),
  }
}

export function formatDiagnostics(report: DiagnosticsReport): string {
  return [
    `Ikaria Launcher ${report.launcherVersion}`,
    `OS: ${report.os} (${report.arch})`,
    `Electron: ${report.electron} · Node: ${report.node}`,
    `Java: ${report.javaPath ?? '—'} (${report.javaVersion ?? '?'})`,
    `RAM setting: ${report.memoryGb} GB · host total ~${Math.round(totalmem() / (1024 ** 3))} GB`,
    `Pack: ${report.packVersion ?? '—'} · MC ${report.minecraft ?? '—'} · NeoForge ${report.neoforge ?? '—'}`,
    `Profile: ${report.profile?.name ?? '—'} (${report.profile?.provider ?? '—'})`,
    `App path: ${app.getAppPath()}`,
    `--- recent log ---`,
    report.recentLog || '(пусто)',
  ].join('\n')
}
