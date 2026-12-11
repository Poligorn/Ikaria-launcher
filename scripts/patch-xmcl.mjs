#!/usr/bin/env node
/**
 * Some @xmcl packages were published with workspace `main` (`./index.ts`)
 * instead of `publishConfig.main` (`./dist/index.js`). Fix at install time.
 */
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

function walk(dir, hit, depth = 0) {
  if (depth > 8 || !existsSync(dir)) return
  let entries
  try {
    entries = readdirSync(dir)
  } catch {
    return
  }
  for (const name of entries) {
    if (name === '.git' || name === 'dist' || name === 'out') continue
    const full = join(dir, name)
    let st
    try {
      st = statSync(full)
    } catch {
      continue
    }
    if (!st.isDirectory()) continue
    if (name === '@xmcl') {
      const unzip = join(full, 'unzip', 'package.json')
      if (existsSync(unzip)) hit(unzip)
    }
    // pnpm store is deep; follow node_modules and .pnpm
    if (name === 'node_modules' || name === '.pnpm' || name.startsWith('@xmcl+')) {
      walk(full, hit, depth + 1)
    } else if (depth < 3) {
      walk(full, hit, depth + 1)
    }
  }
}

function patchPackageJson(pkgPath) {
  const dir = join(pkgPath, '..')
  const distMain = join(dir, 'dist', 'index.js')
  if (!existsSync(distMain)) return false
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
  if (pkg.main === './dist/index.js') return false
  pkg.main = './dist/index.js'
  if (existsSync(join(dir, 'dist', 'index.mjs'))) pkg.module = './dist/index.mjs'
  if (existsSync(join(dir, 'dist', 'index.d.ts'))) pkg.types = './dist/index.d.ts'
  writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n')
  return true
}

const root = process.cwd()
let fixed = 0
walk(join(root, 'node_modules'), (pkgPath) => {
  if (patchPackageJson(pkgPath)) {
    fixed++
    console.log(`[patch-xmcl] fixed ${pkgPath}`)
  }
})

if (fixed === 0) {
  console.warn('[patch-xmcl] no @xmcl/unzip copies needed patching (or not installed yet)')
} else {
  console.log(`[patch-xmcl] patched ${fixed} package.json file(s)`)
}
