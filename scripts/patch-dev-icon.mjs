#!/usr/bin/env node
/**
 * macOS dev only: `electron-vite dev` runs node_modules/electron/dist/Electron.app, whose
 * bundle icon is the stock Electron logo (shown in Dock / Cmd-Tab / notifications before
 * and independently of any runtime `app.dock.setIcon`). Replace its icon with ours.
 *
 * Safe: the stock Electron.app seals no resources ("Sealed Resources=none"), so swapping
 * electron.icns does not break its signature. Re-run is idempotent; never fails the command.
 * Packaged builds are unaffected (electron-builder uses build/icon.icns).
 */
import { copyFileSync, existsSync, readFileSync, utimesSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

if (process.platform !== 'darwin') process.exit(0)

try {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
  const src = join(root, 'build', 'icon.icns')
  const electronBin = createRequire(join(root, 'package.json'))('electron') // path to the binary
  const appDir = String(electronBin).split('/Electron.app/')[0] + '/Electron.app'
  const dest = join(appDir, 'Contents', 'Resources', 'electron.icns')
  if (!existsSync(src) || !existsSync(dest)) process.exit(0)
  if (readFileSync(src).equals(readFileSync(dest))) process.exit(0)
  copyFileSync(src, dest)
  const now = new Date()
  utimesSync(appDir, now, now) // nudge LaunchServices / Dock to re-read the icon
  console.log('[patch-dev-icon] Electron.app icon replaced with build/icon.icns')
} catch (err) {
  console.warn('[patch-dev-icon] skipped:', err instanceof Error ? err.message : err)
}
