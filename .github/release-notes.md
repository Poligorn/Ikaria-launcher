## Что нового в 0.2.3

Лаунчер 0.2.3 собран из `main` после запасной загрузки через зеркало `https://dl.mc-asi.online`. Если GitHub, Adoptium или Mojang не открываются, лаунчер берёт те же файлы с зеркала. Основные адреса не меняются.

### Сборка
- Aeronautics Ikaria 0.6.3, Minecraft 1.21.1, NeoForge 21.1.250
- Канал по умолчанию: dev
- Зеркало: `https://dl.mc-asi.online/pack/dev/pack.toml` и `https://dl.mc-asi.online/pack/stable/pack.toml`

### Java 21
- Windows x64: `https://dl.mc-asi.online/java/temurin-21-windows-x64.zip`
- Linux x64: `https://dl.mc-asi.online/java/temurin-21-linux-x64.tar.gz`
- macOS Intel: `https://dl.mc-asi.online/java/temurin-21-mac-x64.tar.gz`
- macOS Apple Silicon: `https://dl.mc-asi.online/java/temurin-21-mac-aarch64.tar.gz`

### Minecraft
- Клиент 1.21.1, манифесты Mojang и библиотеки NeoForge лежат на зеркале в каталоге `minecraft/`

### Файлы лаунчера
- macOS: `IkariaLauncher-0.2.3-mac-arm64.dmg` / `.zip` (Apple Silicon), `IkariaLauncher-0.2.3-mac-x64.dmg` / `.zip` (Intel)
- Windows: `IkariaLauncher-0.2.3-win-setup.exe` (установщик, с автообновлением), `IkariaLauncher-0.2.3-win-portable.exe` (portable)
- Linux: `IkariaLauncher-0.2.3-linux.AppImage` (x64)
- Служебные файлы автообновления: `latest.yml`, `latest-linux.yml`, `latest-mac.yml` и `.blockmap`

Зеркало лаунчера: `https://dl.mc-asi.online/launcher/`

### macOS: если система пишет, что приложение «повреждено»
Сборка не подписана Apple, поэтому Gatekeeper может её заблокировать. Выполните в Терминале:
```
xattr -cr "/Applications/Ikaria Launcher.app"
```

**Полный список изменений**: https://github.com/Poligorn/Ikaria-launcher/compare/v0.2.2...v0.2.3
