import { useEffect, useMemo, useState } from 'react'
import type {
  LauncherManifest,
  LauncherSettings,
  NewsFeed,
  NewsItem,
  PlayerProfile,
  ServerStatus,
  SyncProgress,
  UpdateBanner,
} from '@shared/types'
import { DEFAULT_SETTINGS, LAUNCHER_VERSION } from '@shared/types'
import { cleanIpcErrorMessage } from '@shared/http'
import { NEWS_REFRESH_INTERVAL_MS } from '@shared/news'
import type { PackUpdateInfo } from '@shared/packwiz'
import {
  DiscordIcon,
  HomeIcon,
  LogoutIcon,
  SettingsIcon,
  SwitchAccountIcon,
  TelegramIcon,
} from './icons'
import { AccountModal } from './components/AccountModal'
import { InstallPathModal } from './components/InstallPathModal'
import { playButtonState } from '@shared/play-button'
import { SkinHead } from './components/SkinHead'
import { SkyStage } from './components/SkyStage'
import { HomePage } from './pages/HomePage'
import { InstallPage } from './pages/InstallPage'
import { SettingsPage } from './pages/SettingsPage'

type Tab = 'home' | 'settings' | 'install'

interface AppState {
  settings: LauncherSettings
  profile: PlayerProfile | null
  manifest: LauncherManifest
  installed: {
    packVersion?: string
    minecraft?: string
    neoforge?: string
    files?: number
    syncedAt?: string
  } | null
  launcherVersion: string
  busy: boolean
  /** Game process is alive (also pushed via `game:state`). */
  gameRunning?: boolean
  gamePath?: string
  gameRoot?: string
}

const fallbackManifest: LauncherManifest = {
  schemaVersion: 1,
  server: { host: 'mc-asi.online', port: 25565, name: 'Ikaria Online RU' },
  pack: { stable: '', dev: '', defaultChannel: 'dev' },
  newsUrl: '',
  minLauncherVersion: '0.1.0',
  latestLauncherVersion: '0.1.0',
  downloads: {},
  links: {
    telegram: 'https://t.me/aeronautics_ikaria',
    discord: 'https://discord.gg/V3EeEhxYqg',
    wiki: 'https://poligorn.github.io/MC-Ikaria/',
  },
}

const INSTALL_PHASES = new Set([
  'java',
  'minecraft',
  'neoforge',
  'verify',
  'pack',
  'launch',
  'manifest',
])

export default function App() {
  const [tab, setTab] = useState<Tab>('home')
  const [state, setState] = useState<AppState>({
    settings: DEFAULT_SETTINGS,
    profile: null,
    manifest: fallbackManifest,
    installed: null,
    launcherVersion: LAUNCHER_VERSION,
    busy: false,
  })
  const [server, setServer] = useState<ServerStatus>({
    online: false,
    checkedAt: new Date().toISOString(),
  })
  const [news, setNews] = useState<NewsFeed>({ updatedAt: '', items: [] })
  const [progress, setProgress] = useState<SyncProgress>({
    phase: 'idle',
    label: 'Готово',
    current: 0,
    total: 5,
    percent: 0,
  })
  const [update, setUpdate] = useState<UpdateBanner>({ available: false })
  const [packUpdate, setPackUpdate] = useState<PackUpdateInfo | null>(null)
  const [accountOpen, setAccountOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [installPathOpen, setInstallPathOpen] = useState(false)
  /** Account modal was opened by Play/Download: start right after login. */
  const [playAfterLogin, setPlayAfterLogin] = useState(false)

  useEffect(() => {
    const api = window.ikaria
    if (!api) return

    void (async () => {
      const s = (await api.getState()) as AppState
      setState(s)
      setServer(await api.pingServer())
      setNews(await api.fetchNews())
      setUpdate(await api.checkUpdate())
      setPackUpdate(await api.checkPackUpdate())
    })()

    const offGameState = api.onGameState((running) => {
      setState((prev) => ({ ...prev, gameRunning: running }))
    })
    const off = api.onSyncProgress((p) => {
      setProgress(p)
      if (INSTALL_PHASES.has(p.phase) || p.phase === 'error') {
        setTab('install')
      }
      if (p.phase === 'running') {
        window.setTimeout(() => setTab('home'), 800)
      }
      if (p.phase === 'idle' && p.label === 'Отменено') {
        setTab('home')
      }
    })
    const pingTimer = window.setInterval(() => {
      void api.pingServer().then(setServer)
    }, 30_000)
    // Live Telegram news: refresh every minute (non-blocking). Skipped while the window is
    // hidden; refreshed immediately when it becomes visible again. The launcher log needs no
    // polling: it streams through the `launcher:log` IPC events.
    const refreshNews = () => {
      if (document.hidden) return
      api
        .fetchNews()
        .then(setNews)
        .catch(() => {
          /* keep the previous feed on transient errors */
        })
    }
    const newsTimer = window.setInterval(refreshNews, NEWS_REFRESH_INTERVAL_MS)
    document.addEventListener('visibilitychange', refreshNews)
    // New pack version notice: pack.toml is tiny, check every 5 minutes.
    const packTimer = window.setInterval(() => {
      if (!document.hidden) void api.checkPackUpdate().then((u) => u && setPackUpdate(u))
    }, 5 * 60_000)
    return () => {
      window.clearInterval(packTimer)
      off()
      offGameState()
      window.clearInterval(pingTimer)
      window.clearInterval(newsTimer)
      document.removeEventListener('visibilitychange', refreshNews)
    }
  }, [])

  // Re-check after a sync changed the installed version or the channel was switched.
  const installedPackVersion = state.installed?.packVersion
  const packChannel = state.settings.packChannel
  useEffect(() => {
    const api = window.ikaria
    if (!api) return
    void api.checkPackUpdate().then(setPackUpdate)
  }, [installedPackVersion, packChannel])

  const installing = useMemo(
    () => state.busy || INSTALL_PHASES.has(progress.phase),
    [state.busy, progress.phase],
  )

  const accountType =
    state.profile?.provider === 'elyby'
      ? 'Ely.by'
      : state.profile
        ? 'Оффлайн-ник'
        : 'Нет аккаунта'

  async function refreshState() {
    const s = (await window.ikaria.getState()) as AppState
    setState(s)
  }

  /** Home button: first install asks for the folder first, then starts like «Играть». */
  function handleMainButton() {
    setError(null)
    if (playButtonState(state.installed?.packVersion, packUpdate) === 'download') {
      setInstallPathOpen(true)
      return
    }
    void handlePlay()
  }

  async function handlePlay() {
    setError(null)
    if (!state.profile) {
      // continue automatically after the account is chosen (the chosen folder is already saved)
      setPlayAfterLogin(true)
      setAccountOpen(true)
      return
    }
    setPlayAfterLogin(false)
    await startPlay()
  }

  async function startPlay() {
    setTab('install')
    setProgress({
      phase: 'manifest',
      label: 'Готовим…',
      current: 1,
      total: 5,
      percent: 2,
      detail: '1 из 5 · Java 21',
    })
    try {
      await window.ikaria.play()
      await refreshState()
    } catch (err) {
      const message = cleanIpcErrorMessage(err)
      setError(message)
      setProgress((p) => ({ ...p, phase: 'error', error: message, label: 'Ошибка' }))
    }
  }

  async function afterLogin() {
    const s = (await window.ikaria.getState()) as AppState
    setState(s)
    setAccountOpen(false)
    if (playAfterLogin) {
      setPlayAfterLogin(false)
      if (s.profile) void startPlay()
    }
  }

  async function saveOffline(nickname: string) {
    await window.ikaria.setOffline(nickname)
    await afterLogin()
  }

  async function saveElyby(username: string, password: string) {
    await window.ikaria.loginElyby(username, password)
    await afterLogin()
  }

  async function patchSettings(patch: Partial<LauncherSettings>) {
    const next = await window.ikaria.updateSettings(patch)
    setState((s) => ({ ...s, settings: next }))
  }

  async function logout() {
    await window.ikaria.clearProfile()
    await refreshState()
  }

  function openNews(item: NewsItem) {
    if (item.url) void window.ikaria.openExternal(item.url)
  }

  const telegram = state.manifest.links.telegram || 'https://t.me/aeronautics_ikaria'
  const discord = state.manifest.links.discord || 'https://discord.gg/V3EeEhxYqg'
  const gamePath = state.gamePath || state.gameRoot || '—'

  if (tab === 'install') {
    return (
      <div className="app-shell install-shell">
        <SkyStage className="install-stage">
          <InstallPage
            progress={progress}
            installing={installing && progress.phase !== 'error'}
            onBack={() => {
              setTab('home')
              if (progress.phase === 'error') setError(progress.error ?? error)
            }}
            onCancel={() => {
              if (installing && progress.phase !== 'error') {
                void window.ikaria.cancelPlay()
              } else {
                setTab('home')
              }
            }}
          />
        </SkyStage>
        {accountOpen && (
          <AccountModal
            initialNickname={state.settings.nickname}
            onClose={() => {
            setAccountOpen(false)
            setPlayAfterLogin(false)
          }}
            onOffline={saveOffline}
            onElyby={saveElyby}
          />
        )}
      </div>
    )
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <nav className="nav">
          <button
            type="button"
            className={`nav-btn ${tab === 'home' ? 'active' : ''}`}
            onClick={() => setTab('home')}
          >
            <HomeIcon />
            <span>Главная</span>
          </button>
          <button
            type="button"
            className={`nav-btn ${tab === 'settings' ? 'active' : ''}`}
            onClick={() => setTab('settings')}
          >
            <SettingsIcon />
            <span>Настройки</span>
          </button>
        </nav>

        <div className="social-block">
          <button
            type="button"
            className="social-btn"
            title="Telegram"
            aria-label="Telegram"
            onClick={() => void window.ikaria.openExternal(telegram)}
          >
            <TelegramIcon />
            <span>Telegram</span>
          </button>
          <button
            type="button"
            className="social-btn"
            title="Discord"
            aria-label="Discord"
            onClick={() => void window.ikaria.openExternal(discord)}
          >
            <DiscordIcon />
            <span>Discord</span>
          </button>
        </div>

        <div className="sidebar-version" title={`Ikaria Launcher v${state.launcherVersion}`}>
          <span className="sidebar-version-full">Ikaria Launcher v{state.launcherVersion}</span>
          <span className="sidebar-version-short" aria-hidden>
            v{state.launcherVersion}
          </span>
        </div>

        <div className="account-card">
          <div
            className="account-row"
            title={state.profile ? `${state.profile.name} · ${accountType}` : 'Войти'}
          >
            <SkinHead name={state.profile?.name} provider={state.profile?.provider} />
            <div className="account-meta">
              <strong>{state.profile?.name ?? 'Гость'}</strong>
              <span>{accountType}</span>
            </div>
          </div>
          <div className="account-actions">
            <button
              type="button"
              className="ghost-btn"
              title={state.profile ? 'Выйти' : 'Сменить'}
              aria-label={state.profile ? 'Выйти' : 'Сменить аккаунт'}
              onClick={() => (state.profile ? void logout() : setAccountOpen(true))}
            >
              <span className="btn-icon" aria-hidden>
                {state.profile ? <LogoutIcon /> : <SwitchAccountIcon />}
              </span>
              <span className="label">{state.profile ? 'Выйти' : 'Сменить'}</span>
            </button>
            {state.profile && (
              <button
                type="button"
                className="ghost-btn"
                title="Сменить"
                aria-label="Сменить аккаунт"
                onClick={() => setAccountOpen(true)}
              >
                <span className="btn-icon" aria-hidden>
                  <SwitchAccountIcon />
                </span>
                <span className="label">Сменить</span>
              </button>
            )}
          </div>
        </div>
      </aside>

      <SkyStage>
        {update.available && (
          <div className="update-banner">
            <span>{update.message}</span>
            {update.downloadUrl && (
              <button
                type="button"
                className="ghost-btn inline"
                onClick={() => void window.ikaria.openExternal(update.downloadUrl!)}
              >
                Скачать
              </button>
            )}
          </div>
        )}

        {tab === 'home' && (
          <HomePage
            server={server}
            news={news.items}
            packVersion={state.installed?.packVersion}
            minecraft={state.installed?.minecraft}
            neoforge={state.installed?.neoforge}
            packUpdate={packUpdate}
            error={error}
            busy={installing}
            gameRunning={state.gameRunning === true}
            onPlay={handleMainButton}
            onOpenNews={openNews}
          />
        )}

        {tab === 'settings' && (
          <SettingsPage
            settings={state.settings}
            launcherVersion={state.launcherVersion}
            gamePath={gamePath}
            onChange={(patch) => void patchSettings(patch)}
            onChooseFolder={() =>
              void window.ikaria.chooseGameFolder().then(async (path) => {
                if (path) await refreshState()
              })
            }
            onRepair={() =>
              void window.ikaria.repairPack().then(() => {
                setTab('install')
                return refreshState()
              })
            }
            onCopyDiagnostics={() => void window.ikaria.copyDiagnostics()}
            onDone={() => setTab('home')}
          />
        )}
      </SkyStage>

      {accountOpen && (
        <AccountModal
          initialNickname={state.settings.nickname}
          onClose={() => {
            setAccountOpen(false)
            setPlayAfterLogin(false)
          }}
          onOffline={saveOffline}
          onElyby={saveElyby}
        />
      )}

      {installPathOpen && (
        <InstallPathModal
          onClose={() => setInstallPathOpen(false)}
          onFolderChanged={refreshState}
          onConfirm={() => {
            setInstallPathOpen(false)
            void handlePlay()
          }}
        />
      )}
    </div>
  )
}
