import type { LauncherLogEntry, LogLevel } from '../../shared/launcher-log'
import { getLogsDir } from './paths'
import {
  LauncherLogSink,
  type LauncherLogListener,
  createTestLauncherLogSink,
} from './launcher-log-sink'

export type { LauncherLogListener }
export { LauncherLogSink, createTestLauncherLogSink }

const defaultSink = new LauncherLogSink(() => getLogsDir())

export function initLauncherLog(): void {
  defaultSink.init()
}

export function rotateLauncherLog(): void {
  defaultSink.rotate()
}

export function getLauncherLogPath(): string {
  return defaultSink.latestPath()
}

export function getRecentLauncherLogs(): LauncherLogEntry[] {
  return defaultSink.getRecent()
}

export function onLauncherLog(listener: LauncherLogListener): () => void {
  return defaultSink.subscribe(listener)
}

export function writeLauncherLog(
  level: LogLevel,
  message: string,
  meta?: Record<string, unknown>,
): LauncherLogEntry {
  return defaultSink.write(level, message, meta)
}

export const launcherLog = {
  debug: (message: string, meta?: Record<string, unknown>) => defaultSink.debug(message, meta),
  info: (message: string, meta?: Record<string, unknown>) => defaultSink.info(message, meta),
  warn: (message: string, meta?: Record<string, unknown>) => defaultSink.warn(message, meta),
  error: (message: string, meta?: Record<string, unknown>) => defaultSink.error(message, meta),
}
