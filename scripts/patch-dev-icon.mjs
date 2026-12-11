#!/usr/bin/env node
/**
 * macOS dev only: `electron-vite dev` runs node_modules/electron/dist/Electron.app, whose
 * bundle icon is the stock Electron logo and bundle name is "Electron" (shown in Dock /
 * Cmd-Tab / notifications). Replace its icon and CFBundleName / CFBundleDisplayName with ours.
 *
 * Safe: the stock Electron.app seals no resources ("Sealed Resources=none") and has
 * "Info.plist=not bound", so updating electron.icns and Info.plist does not break its
 * signature. Re-run is idempotent; never fails the command.
 * Packaged builds are unaffected (electron-builder uses build/icon.icns and productName).
 */
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, readFileSync, utimesSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

if (process.platform !== 'darwin') process.exit(0)

const PRODUCT_NAME = 'Ikaria Launcher'

function readPlistString(plistPath, key) {
  try {
    return execFileSync('plutil', ['-extract', key, 'raw', '-o', '-', plistPath], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  } catch {
    return undefined
  }
}

try {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
  const src = join(root, 'build', 'icon.icns')
  const electronBin = createRequire(join(root, 'package.json'))('electron') // path to the binary
  const appDir = String(electronBin).split('/Electron.app/')[0] + '/Electron.app'
  const dest = join(appDir, 'Contents', 'Resources', 'electron.icns')
  const infoPlist = join(appDir, 'Contents', 'Info.plist')

  let changed = false

  if (existsSync(src) && existsSync(dest) && !readFileSync(src).equals(readFileSync(dest))) {
    copyFileSync(src, dest)
    changed = true
    console.log('[patch-dev-icon] Electron.app icon replaced with build/icon.icns')
  }

  if (existsSync(infoPlist)) {
    for (const key of ['CFBundleName', 'CFBundleDisplayName']) {
      if (readPlistString(infoPlist, key) !== PRODUCT_NAME) {
        execFileSync('plutil', ['-replace', key, '-string', PRODUCT_NAME, infoPlist], {
          stdio: 'ignore',
        })
        changed = true
      }
    }
    if (changed) {
      console.log(`[patch-dev-icon] Electron.app bundle name set to "${PRODUCT_NAME}"`)
    }
  }

  if (changed) {
    const now = new Date()
    utimesSync(appDir, now, now) // nudge LaunchServices / Dock to re-read icon & name
  }
} catch (err) {
  console.warn('[patch-dev-icon] skipped:', err instanceof Error ? err.message : err)
}
