export type AuthProvider = 'offline' | 'elyby'

export interface PlayerProfile {
  id: string
  name: string
  provider: AuthProvider
  accessToken?: string
  clientToken?: string
  skinUrl?: string
}

export interface LauncherManifest {
  schemaVersion: number
  server: {
    host: string
    port: number
    name: string
    /** Manual switch: set true in launcher.json to show «Сервер на техническом обслуживании». */
    maintenance?: boolean
  }
  pack: {
    stable: string
    dev: string
    defaultChannel: 'stable' | 'dev'
  }
  newsUrl: string
  minLauncherVersion: string
  latestLauncherVersion: string
  downloads: {
    macArm64?: string
    macX64?: string
    windows?: string
    linuxAppImage?: string
  }
  packMirrors?: {
    stable?: string
    dev?: string
  }
  downloadMirrors?: {
    macArm64?: string
    macX64?: string
    windows?: string
    linuxAppImage?: string
  }
  discord?: {
    applicationId?: string
    buttons?: Array<{ label: string; url: string }>
  }
  links: {
    telegram?: string
    discord?: string
    wiki?: string
  }
}

export interface NewsItem {
  id: string
  title: string
  summary: string
  body?: string
  url?: string
  image?: string
  source: 'telegram' | 'discord' | 'manual'
  badge?: string
  publishedAt: string
  readingMinutes?: number
}

export interface NewsFeed {
  updatedAt: string
  items: NewsItem[]
}

export interface PackwizPack {
  name: string
  author?: string
  version: string
  packFormat: string
  index: {
    file: string
    hashFormat: string
    hash: string
  }
  versions: {
    minecraft: string
    neoforge?: string
    forge?: string
    fabric?: string
  }
}

export interface PackwizIndexEntry {
  file: string
  hash: string
  hashFormat?: string
  alias?: string
  metafile?: boolean
  preserve?: boolean
}

export interface PackwizIndex {
  hashFormat: string
  files: PackwizIndexEntry[]
}

export interface PackwizMetaDownload {
  url?: string
  hashFormat: string
  hash: string
  mode?: string
}

export interface PackwizMetaFile {
  name: string
  filename: string
  side?: 'client' | 'server' | 'both'
  download: PackwizMetaDownload
  update?: Record<string, unknown>
}

export type SyncPhase =
  | 'idle'
  | 'manifest'
  | 'java'
  | 'minecraft'
  | 'neoforge'
  | 'verify'
  | 'pack'
  | 'launch'
  | 'running'
  | 'error'

export interface SyncProgress {
  phase: SyncPhase
  label: string
  current: number
  total: number
  detail?: string
  /** 0–100 overall pipeline percent when available */
  percent?: number
  error?: string
}

export interface ServerStatus {
  online: boolean
  players?: { online: number; max: number }
  version?: string
  latencyMs?: number
  /** Plain-text MOTD (formatting codes / JSON components flattened). */
  motd?: string
  /** True when the server is in maintenance / whitelist mode (see detectMaintenance). */
  maintenance?: boolean
  maintenanceReason?: 'manifest' | 'motd' | 'max-players-zero'
  checkedAt: string
  error?: string
}

export interface LauncherSettings {
  nickname: string
  authProvider: AuthProvider
  elybyUsername?: string
  memoryGb: number
  quickPlay: boolean
  packChannel: 'stable' | 'dev'
  allowCustomMods: boolean
  /** «Режим для слабых ПК»: disables client mods (except Sodium & co.) and applies minimal Sodium options. */
  lowEndMode: boolean
  discordRpc: boolean
  language: 'ru' | 'en'
  javaPath?: string
  gameDir?: string
  /** @deprecated No longer editable in the UI and ignored: the ID comes from launcher.json. */
  discordApplicationId?: string
}

export interface DiagnosticsReport {
  launcherVersion: string
  os: string
  arch: string
  electron: string
  node: string
  javaPath?: string
  javaVersion?: string
  memoryGb: number
  packVersion?: string
  minecraft?: string
  neoforge?: string
  profile?: PlayerProfile
  recentLog: string
  createdAt: string
}

export interface UpdateBanner {
  available: boolean
  latestVersion?: string
  downloadUrl?: string
  /** Тот же файл на dl.mc-asi.online. Показывается рядом с основной ссылкой. */
  mirrorDownloadUrl?: string
  message?: string
}

/** Режим автообновления лаунчера (см. electron/services/auto-updater.ts). */
export type AutoUpdateMode = 'auto' | 'manual' | 'disabled'

export type AutoUpdateStatus =
  | 'disabled'
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'error'

export interface AutoUpdateState {
  status: AutoUpdateStatus
  /**
   * auto — скачать и установить из лаунчера (Windows-установщик, Linux AppImage);
   * manual — только уведомление + ручная загрузка (Windows portable);
   * disabled — не используется (macOS, dev): работает старый баннер UpdateBanner.
   */
  mode: AutoUpdateMode
  /** Версия найденного обновления. */
  version?: string
  /** 0–100 во время загрузки. */
  percent?: number
  /** Понятное сообщение об ошибке (по-русски). */
  message?: string
  /** Ссылка на ручную загрузку (страница релиза на GitHub). */
  fallbackUrl?: string
  /** Тот же релиз на dl.mc-asi.online, если GitHub не открывается. */
  mirrorFallbackUrl?: string
}

export const DEFAULT_SETTINGS: LauncherSettings = {
  nickname: '',
  authProvider: 'offline',
  memoryGb: 8,
  quickPlay: true,
  packChannel: 'stable',
  allowCustomMods: false,
  lowEndMode: false,
  discordRpc: true,
  language: 'ru',
}

export const NICKNAME_RE = /^[A-Za-z0-9_]{3,16}$/
export const MIN_MEMORY_GB = 6
export const DEFAULT_MEMORY_GB = 8
export const LAUNCHER_VERSION = '0.2.3'
