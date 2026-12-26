# Ikaria Launcher

Брендированный кроссплатформенный лаунчер для русскоязычного сервера **Aeronautics Ikaria** (`mc-asi.online`, NeoForge 1.21.1, Packwiz-сборка [Poligorn/MC-Ikaria](https://github.com/Poligorn/MC-Ikaria)).

> Не является официальным продуктом Mojang / Microsoft.  
> Основано на MIT-библиотеках **X Minecraft Launcher** (`@xmcl/*`).

## Архитектура (M0 решение)

Вместо форка всего монорепо XMCL (~1700 TS / 350 Vue) используем **чистый Electron + Vite + React** и официальные модули:

| Пакет | Зачем |
|---|---|
| `@xmcl/core` | Парсинг version.json и запуск Minecraft (`quickPlayMultiplayer`) |
| `@xmcl/installer` | Minecraft / NeoForge / библиотеки / ассеты |
| `@xmcl/client` | Server List Ping статуса `mc-asi.online` |
| `@xmcl/user` | Offline-профиль + Yggdrasil (Ely.by) |

Packwiz-синхронизация, UI по макету, Discord RPC и новости — свои модули. Так проще держать «один сервер / одна кнопка» без мультиинстанс-UI апстрима.

## Требования

- Node.js ≥ 20
- pnpm 10 (`corepack enable && corepack prepare pnpm@10.11.0 --activate`)

## macOS (Apple Silicon) — команды для Егора

```bash
git clone <repo-url> ikaria-launcher
cd ikaria-launcher
pnpm install

# Dev (Electron окно)
pnpm dev

# Проверки
pnpm typecheck
pnpm lint
pnpm test

# Production-сборка рендерера/main
pnpm build

# Пакет .dmg + портативный .zip (unsigned)
pnpm dist:mac
```

Артефакты: `dist/IkariaLauncher-*-mac-arm64.dmg` (и x64 при сборке на CI).

### Gatekeeper (без Apple Developer)

При первом открытии неподписанного `.dmg`:

1. Правый клик по приложению → **Открыть** → подтвердить, **или**
2. `xattr -dr com.apple.quarantine "/Applications/Ikaria Launcher.app"`

Автообновление через `electron-updater` на неподписанном macOS не работает — лаунчер показывает баннер со ссылкой на свежий `.dmg` из `launcher.json`.

## Windows (portable)

```bash
pnpm dist:win    # dist/IkariaLauncher-<версия>-win-portable.exe — один .exe без установщика
```

Портативный режим: настройки, логи и папка игры по умолчанию лежат в `IkariaLauncher-data\` рядом с `.exe` (переносится вместе с ним). Linux-сборки не выпускаются.

CI: `.github/workflows/build.yml` собирает macOS и Windows по тегу `v*`.

## Ключевой UX

1. Ввести ник Offline (`[A-Za-z0-9_]{3,16}`) или опционально Ely.by  
2. **ИГРАТЬ** → Java 21 (Temurin) → Minecraft 1.21.1 → NeoForge из `pack.toml` → Packwiz sync → `--quickPlayMultiplayer mc-asi.online`  
3. Повторный запуск: только diff по sha256, `options.txt` / `servers.dat` / сейвы не затираются

## Конфиг

- `public/launcher.json` — хост сервера, URL `pack.toml` (stable/dev), новости, ссылки на сборки, Discord Application ID  
- `public/news.json` — статическая лента-фолбэк (генерируется `scripts/fetch-news.mjs` из `t.me/s/aeronautics_ikaria`)

### Новости (Home)

Лаунчер тянет живую ленту с публичного превью Telegram `https://t.me/s/aeronautics_ikaria` (без bot token) при старте и каждые **15 минут**. Цепочка фолбэка: live `t.me/s/` → remote/bundled `news.json` → `userData/news-cache.json` → пустое состояние (без placeholder-постов).

Ограничения: только публичные каналы; разметка `t.me/s/` может измениться; при блокировке `t.me` помогают кэш и `news.json`.

### News workflow (CI)

Секреты / variables в GitHub:

- `TELEGRAM_CHANNEL` (variable) — по умолчанию в скрипте `aeronautics_ikaria`
- `DISCORD_BOT_TOKEN` (secret) — read-only бот (опционально)
- `DISCORD_CHANNEL_ID` (variable) — канал анонсов (опционально)

## Скрипты

| Команда | Назначение |
|---|---|
| `pnpm dev` | Dev Electron |
| `pnpm build` | Production bundle |
| `pnpm test` | Vitest (Packwiz, auth, news, ping helpers) |
| `pnpm typecheck` | `tsc` main + renderer |
| `pnpm lint` | ESLint |
| `pnpm fetch-news` | Локальная генерация `news.json` |
| `pnpm dist:mac` / `pnpm dist:win` | electron-builder (macOS dmg+zip, Windows portable .exe) |
| `pnpm publish-pack` | Заливка Packwiz-сборки в R2 (`dl.mc-asi.online`) |
| `pnpm publish-mirror` | Заливка сборки, Java 21, Minecraft/NeoForge и лаунчера на `dl.mc-asi.online` |

## Зеркало dl.mc-asi.online

Основные адреса остаются GitHub, Adoptium, Mojang, Modrinth и CurseForge. Если они не открываются, лаунчер берёт копию с `https://dl.mc-asi.online`.

Ключи R2 лежат только в локальном `.env` (см. `.env.example`). В git их не коммитить.

```bash
# Сначала соберите лаунчер 0.2.3: Windows и Linux здесь, macOS .dmg на Mac.
pnpm dist:win
pnpm dist:linux
# на Mac: pnpm dist:mac

# План без заливки
pnpm publish-mirror -- --dry-run --pack-dev /path/to/MC-Ikaria-dev --pack-stable /path/to/MC-Ikaria-main

# Заливка сборки pack/dev и pack/stable, Java, Minecraft 1.21.1, NeoForge и файлов лаунчера из dist/
pnpm publish-mirror -- --pack-dev /path/to/MC-Ikaria-dev --pack-stable /path/to/MC-Ikaria-main
```

`maven.ftb.dev` на зеркало не копируется.

## Статус M0 / MVP foundation

См. отчёт в PR: что проверено на Linux VM и что нужно руками на MacBook Pro Егора (Metal/LWJGL, Gatekeeper, полный первый запуск Minecraft).
