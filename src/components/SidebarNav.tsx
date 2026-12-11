import { FolderIcon, HomeIcon, SettingsIcon } from '../icons'

export type SidebarTab = 'home' | 'settings' | 'install'

interface Props {
  tab: SidebarTab
  onHome: () => void
  onSettings: () => void
  /** Opens the folder where the launcher downloads and unpacks the modpack (instance dir). */
  onOpenGameFolder: () => void
}

/** Left sidebar navigation: Главная · Папка игры · Настройки. */
export function SidebarNav({ tab, onHome, onSettings, onOpenGameFolder }: Props) {
  return (
    <nav className="nav">
      <button
        type="button"
        className={`nav-btn ${tab === 'home' ? 'active' : ''}`}
        title="Главная"
        aria-label="Главная"
        onClick={onHome}
      >
        <HomeIcon />
        <span>Главная</span>
      </button>
      <button
        type="button"
        className="nav-btn"
        title="Папка игры"
        aria-label="Папка игры"
        onClick={onOpenGameFolder}
      >
        <FolderIcon />
        <span>Папка игры</span>
      </button>
      <button
        type="button"
        className={`nav-btn ${tab === 'settings' ? 'active' : ''}`}
        title="Настройки"
        aria-label="Настройки"
        onClick={onSettings}
      >
        <SettingsIcon />
        <span>Настройки</span>
      </button>
    </nav>
  )
}
