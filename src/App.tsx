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
import { GearBulbIcon, NewsIcon, PlayIcon, SettingsIcon } from './icons'
import { AccountModal } from './components/AccountModal'
import { PlayPage } from './pages/PlayPage'
import { NewsPage } from './pages/NewsPage'
import { SettingsPage } from './pages/SettingsPage'

type Tab = 'play' | 'news' | 'settings'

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
}

const fallbackManifest: LauncherManifest = {
  schemaVersion: 1,
  server: { host: 'mc-asi.online', port: 25565, name: 'Ikaria Online RU' },
  pack: {
    stable: '',
    dev: '',
    defaultChannel: 'dev',
  },
  newsUrl: '',
  minLauncherVersion: '0.1.0',
  latestLauncherVersion: '0.1.0',
  downloads: {},
  links: {
    discord: 'https://discord.gg/7zqnTUaDm2',
    wiki: 'https://poligorn.github.io/MC-Ikaria/',
  },
}

export default function App() {
  const [tab, setTab] = useState<Tab>('play')
  const [state, setState] = useState<AppState>({
    settings: DEFAULT_SETTINGS,
    profile: null,
    manifest: fallbackManifest,
    installed: null,
    launcherVersion: LAUNCHER_VERSION,
    busy: false,
  })
  const [server, setServer] = useState<ServerStatus>({ online: false, checkedAt: new Date().toISOString() })
  const [news, setNews] = useState<NewsFeed>({ updatedAt: '', items: [] })
  const [progress, setProgress] = useState<SyncProgress>({
    phase: 'idle',
    label: 'Сборка актуальна',
    current: 0,
    total: 0,
  })
  const [update, setUpdate] = useState<UpdateBanner>({ available: false })
  const [accountOpen, setAccountOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const api = window.ikaria
    if (!api) return

    void (async () => {
      const s = (await api.getState()) as AppState
      setState(s)
      setServer(await api.pingServer())
      setNews(await api.fetchNews())
      setUpdate(await api.checkUpdate())
    })()

    const off = api.onSyncProgress((p) => setProgress(p))
    const pingTimer = window.setInterval(() => {
      void api.pingServer().then(setServer)
    }, 30000)
    return () => {
      off()
      window.clearInterval(pingTimer)
    }
  }, [])

  const latestNews: NewsItem | undefined = news.items[0]

  const playLabel = useMemo(() => {
    switch (progress.phase) {
      case 'java':
      case 'minecraft':
      case 'neoforge':
      case 'pack':
      case 'manifest':
        return { title: 'ОБНОВЛЕНИЕ', sub: progress.label }
      case 'launch':
        return { title: 'ЗАПУСК…', sub: progress.label }
      case 'running':
        return { title: 'ИГРА ЗАПУЩЕНА', sub: 'Можно свернуть лаунчер' }
      case 'error':
        return { title: 'ПОВТОРИТЬ', sub: 'Нажмите, чтобы попробовать снова' }
      default:
        return { title: 'ИГРАТЬ', sub: 'Автообновление и вход на сервер' }
    }
  }, [progress])

  async function refreshState() {
    const s = (await window.ikaria.getState()) as AppState
    setState(s)
  }

  async function handlePlay() {
    setError(null)
    if (!state.profile) {
      setAccountOpen(true)
      return
    }
    try {
      await window.ikaria.play()
      await refreshState()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  async function saveOffline(nickname: string) {
    await window.ikaria.setOffline(nickname)
    await refreshState()
    setAccountOpen(false)
  }

  async function saveElyby(username: string, password: string) {
    await window.ikaria.loginElyby(username, password)
    await refreshState()
    setAccountOpen(false)
  }

  async function patchSettings(patch: Partial<LauncherSettings>) {
    const next = await window.ikaria.updateSettings(patch)
    setState((s) => ({ ...s, settings: next }))
  }

  const packVersion = state.installed?.packVersion ?? '—'
  const files = state.installed?.files

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">
            <GearBulbIcon />
          </div>
          <div>
            <h1>Aeronautics Ikaria</h1>
            <p>Лаунчер · Online</p>
          </div>
        </div>

        <nav className="nav">
          <button className={`nav-btn ${tab === 'play' ? 'active' : ''}`} onClick={() => setTab('play')}>
            <PlayIcon />
            <span>Играть</span>
          </button>
          <button className={`nav-btn ${tab === 'news' ? 'active' : ''}`} onClick={() => setTab('news')}>
            <NewsIcon />
            <span>Новости</span>
          </button>
          <button
            className={`nav-btn ${tab === 'settings' ? 'active' : ''}`}
            onClick={() => setTab('settings')}
          >
            <SettingsIcon />
            <span>Настройки</span>
          </button>
        </nav>

        <div className="section-label">Сообщество</div>
        <div className="community">
          {state.manifest.links.telegram && (
            <button type="button" onClick={() => void window.ikaria.openExternal(state.manifest.links.telegram!)}>
              <span>Telegram</span>
            </button>
          )}
          {state.manifest.links.discord && (
            <button type="button" onClick={() => void window.ikaria.openExternal(state.manifest.links.discord!)}>
              <span>Discord</span>
            </button>
          )}
          {state.manifest.links.wiki && (
            <button type="button" onClick={() => void window.ikaria.openExternal(state.manifest.links.wiki!)}>
              <span>Вики</span>
            </button>
          )}
        </div>

        <div className="sidebar-meta">
          <strong>Сборка: Aeronautics Ikaria</strong>
          NeoForge {state.installed?.minecraft ?? '1.21.1'} · Java 21
          <br />
          {files ? `${files} файлов` : '147 модов'} · ОЗУ {state.settings.memoryGb} ГБ
          <br />
          Лаунчер v{state.launcherVersion}
        </div>
      </aside>

      <main className="main">
        {update.available && (
          <div className="update-banner">
            <span>{update.message}</span>
            {update.downloadUrl && (
              <button className="ghost-btn" onClick={() => void window.ikaria.openExternal(update.downloadUrl!)}>
                Скачать .dmg / установщик
              </button>
            )}
          </div>
        )}

        <div className="topbar">
          <div className={`status-pill ${server.online ? 'online' : ''}`}>
            <span className="dot" />
            <span>
              {server.online && server.players
                ? `Онлайн: ${server.players.online}/${server.players.max}`
                : 'Сервер недоступен'}
            </span>
            <span>· сборка v{packVersion}</span>
          </div>

          <div className="profile-card">
            <div className="avatar" aria-hidden />
            <div className="profile-meta">
              <strong>{state.profile?.name ?? 'Гость'}</strong>
              <span className={`badge ${state.profile?.provider === 'elyby' ? '' : 'offline'}`}>
                {state.profile?.provider === 'elyby' ? 'ELY.BY' : 'OFFLINE'}
              </span>
            </div>
            <button className="ghost-btn" onClick={() => setAccountOpen(true)}>
              Сменить
            </button>
          </div>
        </div>

        {tab === 'play' && (
          <PlayPage
            progress={progress}
            playLabel={playLabel}
            busy={state.busy || ['java', 'minecraft', 'neoforge', 'pack', 'launch', 'manifest'].includes(progress.phase)}
            installed={state.installed}
            latestNews={latestNews}
            error={error}
            onPlay={() => void handlePlay()}
            onOpenNews={() => setTab('news')}
          />
        )}
        {tab === 'news' && <NewsPage news={news} />}
        {tab === 'settings' && (
          <SettingsPage
            settings={state.settings}
            onChange={(patch) => void patchSettings(patch)}
            onRepair={() => void window.ikaria.repairPack().then(refreshState)}
            onCopyDiagnostics={() => void window.ikaria.copyDiagnostics()}
          />
        )}

        <div className="footer-note">
          mc-asi.online · Offline / Ely.by · Не является официальным продуктом Mojang / Microsoft
        </div>
      </main>

      {accountOpen && (
        <AccountModal
          initialNickname={state.settings.nickname}
          onClose={() => setAccountOpen(false)}
          onOffline={saveOffline}
          onElyby={saveElyby}
        />
      )}
    </div>
  )
}
