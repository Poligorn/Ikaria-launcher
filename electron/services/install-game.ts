import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { MinecraftFolder, Version } from '@xmcl/core'
import type { InstallRuntime } from '@xmcl/installer'
import {
  createDefaultNodeInstallRuntime,
  createModernForgeInstallWorkflow,
  executeInstallManifest,
  executeInstallWorkflow,
  getVersionList,
  resolveAssetMetadataInstallManifest,
  resolveAssetObjectInstallFiles,
  resolveLibraryInstallFiles,
  resolveMinecraftJarInstallFile,
  resolveMinecraftVersionJsonInstallFile,
  resolveNeoForgedInstallerFile,
} from '@xmcl/installer'
import { getMinecraftFolder } from './paths'
import {
  MINECRAFT_VERSION_MANIFEST_MIRROR,
  mirrorUrlForMinecraft,
} from '../../shared/download-mirror'

function installRuntimeWithMirror(): InstallRuntime {
  const base = createDefaultNodeInstallRuntime()
  return {
    ...base,
    download: async (files) => {
      try {
        await base.download(files)
      } catch (err) {
        const mirrored = files.map((file) => {
          const urls = (Array.isArray(file.urls) ? file.urls : [file.urls])
            .map((url) => (typeof url === 'string' ? mirrorUrlForMinecraft(url) : null))
            .filter((url): url is string => Boolean(url))
          return urls.length ? { ...file, urls } : null
        })
        if (mirrored.some((file) => file == null)) throw err
        await base.download(mirrored as typeof files)
      }
    },
  }
}

async function loadVersionList() {
  try {
    return await getVersionList()
  } catch {
    return await getVersionList({ remote: MINECRAFT_VERSION_MANIFEST_MIRROR })
  }
}

export interface GameInstallProgress {
  label: string
  current: number
  total: number
  detail?: string
}

/**
 * Wraps the install runtime so callers learn when files are really being
 * downloaded or a Java installer step really runs. xmcl only calls
 * `download()` for files that are missing or invalid, so an already
 * installed Minecraft/NeoForge never triggers it.
 */
function trackRealInstalls(
  base: InstallRuntime,
  onRealInstall: () => void,
): InstallRuntime {
  return {
    ...base,
    download: async (files) => {
      if (files.length > 0) onRealInstall()
      return base.download(files)
    },
    java: async (command) => {
      onRealInstall()
      return base.java(command)
    },
  }
}

async function installVanilla(
  folder: MinecraftFolder,
  minecraftId: string,
  onProgress?: (p: GameInstallProgress) => void,
): Promise<void> {
  const list = await loadVersionList()
  const meta = list.versions.find((v) => v.id === minecraftId)
  if (!meta) {
    throw new Error(`Версия Minecraft ${minecraftId} не найдена в манифесте Mojang`)
  }

  let downloading = false
  const runtime = trackRealInstalls(installRuntimeWithMirror(), () => {
    if (downloading) return
    downloading = true
    onProgress?.({ label: 'Скачиваем Minecraft…', current: 1, total: 4, detail: minecraftId })
  })

  onProgress?.({ label: 'Проверяем Minecraft…', current: 1, total: 4, detail: minecraftId })

  const versionJsonFile = resolveMinecraftVersionJsonInstallFile(meta, folder)
  await executeInstallManifest(
    {
      schemaVersion: 1,
      tasks: [{ id: 'mc-json', type: 'files', files: [versionJsonFile] }],
    },
    runtime,
  )

  const resolved = await Version.parse(folder, minecraftId)
  const jar = resolveMinecraftJarInstallFile(resolved)
  const libraries = resolveLibraryInstallFiles(resolved.libraries, folder)

  if (downloading) {
    onProgress?.({
      label: 'Скачиваем библиотеки…',
      current: 2,
      total: 4,
      detail: `${libraries.length} libs`,
    })
  }

  await executeInstallManifest(
    {
      schemaVersion: 1,
      tasks: [
        {
          id: 'mc-jar-libs',
          type: 'files',
          files: [...(jar ? [jar] : []), ...libraries],
        },
      ],
    },
    runtime,
  )

  if (downloading) {
    onProgress?.({ label: 'Скачиваем ресурсы…', current: 2, total: 4 })
  }
  const assetMetaManifest = resolveAssetMetadataInstallManifest(resolved, folder)
  await executeInstallManifest(assetMetaManifest, runtime)
  const assetFiles = await resolveAssetObjectInstallFiles(resolved, folder)
  if (assetFiles.length) {
    await executeInstallManifest(
      {
        schemaVersion: 1,
        tasks: [{ id: 'mc-assets', type: 'files', files: assetFiles }],
      },
      runtime,
    )
  }
}

function findNeoForgeVersionId(
  folder: MinecraftFolder,
  minecraft: string,
  neoforge: string,
): string | undefined {
  const versionsDir = folder.versions
  if (!existsSync(versionsDir)) return undefined
  const names = readdirSync(versionsDir)
  return names.find(
    (n) =>
      n.toLowerCase().includes('neoforge') &&
      n.includes(neoforge) &&
      existsSync(join(versionsDir, n, `${n}.json`)),
  ) ?? names.find(
    (n) =>
      n.includes(neoforge) &&
      n.includes(minecraft) &&
      existsSync(join(versionsDir, n, `${n}.json`)),
  )
}

export async function ensureMinecraftAndNeoForge(options: {
  minecraft: string
  neoforge: string
  javaPath: string
  gameDir?: string
  onProgress?: (p: GameInstallProgress) => void
}): Promise<{ versionId: string; minecraftFolder: string }> {
  const mcPath = getMinecraftFolder(options.gameDir)
  const folder = MinecraftFolder.from(mcPath)

  options.onProgress?.({ label: 'Готовим Minecraft…', current: 0, total: 4 })
  await installVanilla(folder, options.minecraft, options.onProgress)

  // Already installed?
  const existing = findNeoForgeVersionId(folder, options.minecraft, options.neoforge)
  if (existing) {
    options.onProgress?.({ label: 'Игра готова', current: 4, total: 4, detail: existing })
    return { versionId: existing, minecraftFolder: mcPath }
  }

  options.onProgress?.({
    label: 'Готовим NeoForge…',
    current: 3,
    total: 4,
    detail: options.neoforge,
  })

  const installOptions = {
    java: options.javaPath,
    inheritsFrom: options.minecraft,
  }

  const { file: installer } = await resolveNeoForgedInstallerFile(
    'neoforge',
    options.neoforge,
    folder,
    installOptions,
  )

  let installing = false
  const runtime = trackRealInstalls(installRuntimeWithMirror(), () => {
    if (installing) return
    installing = true
    options.onProgress?.({
      label: 'Устанавливаем NeoForge…',
      current: 3,
      total: 4,
      detail: options.neoforge,
    })
  })

  await executeInstallManifest(
    {
      schemaVersion: 1,
      tasks: [{ id: 'neoforge-installer', type: 'files', files: [installer] }],
    },
    runtime,
  )

  const idGuess = `${options.minecraft}-neoforge-${options.neoforge}`
  const result = await executeInstallWorkflow(
    createModernForgeInstallWorkflow({
      id: idGuess,
      minecraft: folder,
      minecraftVersion: options.minecraft,
      installer,
      artifactVersion: options.neoforge,
      java: options.javaPath,
      installOptions,
      side: 'client',
    }),
    runtime,
  )

  const versionId =
    result.version ||
    findNeoForgeVersionId(folder, options.minecraft, options.neoforge) ||
    idGuess

  options.onProgress?.({ label: 'Игра готова', current: 4, total: 4, detail: versionId })
  return { versionId, minecraftFolder: mcPath }
}
