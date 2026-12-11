import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { MinecraftFolder, Version } from '@xmcl/core'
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

export interface GameInstallProgress {
  label: string
  current: number
  total: number
  detail?: string
}

async function installVanilla(
  folder: MinecraftFolder,
  minecraftId: string,
  onProgress?: (p: GameInstallProgress) => void,
): Promise<void> {
  const list = await getVersionList()
  const meta = list.versions.find((v) => v.id === minecraftId)
  if (!meta) {
    throw new Error(`Версия Minecraft ${minecraftId} не найдена в манифесте Mojang`)
  }

  onProgress?.({ label: 'Скачиваем Minecraft…', current: 1, total: 4, detail: minecraftId })

  const versionJsonFile = resolveMinecraftVersionJsonInstallFile(meta, folder)
  await executeInstallManifest(
    {
      schemaVersion: 1,
      tasks: [{ id: 'mc-json', type: 'files', files: [versionJsonFile] }],
    },
    createDefaultNodeInstallRuntime(),
  )

  const resolved = await Version.parse(folder, minecraftId)
  const jar = resolveMinecraftJarInstallFile(resolved)
  const libraries = resolveLibraryInstallFiles(resolved.libraries, folder)

  onProgress?.({
    label: 'Скачиваем библиотеки…',
    current: 2,
    total: 4,
    detail: `${libraries.length} libs`,
  })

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
    createDefaultNodeInstallRuntime(),
  )

  onProgress?.({ label: 'Скачиваем ресурсы…', current: 2, total: 4 })
  const assetMetaManifest = resolveAssetMetadataInstallManifest(resolved, folder)
  await executeInstallManifest(assetMetaManifest, createDefaultNodeInstallRuntime())
  const assetFiles = await resolveAssetObjectInstallFiles(resolved, folder)
  if (assetFiles.length) {
    await executeInstallManifest(
      {
        schemaVersion: 1,
        tasks: [{ id: 'mc-assets', type: 'files', files: assetFiles }],
      },
      createDefaultNodeInstallRuntime(),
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

  await executeInstallManifest(
    {
      schemaVersion: 1,
      tasks: [{ id: 'neoforge-installer', type: 'files', files: [installer] }],
    },
    createDefaultNodeInstallRuntime(),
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
    createDefaultNodeInstallRuntime(),
  )

  const versionId =
    result.version ||
    findNeoForgeVersionId(folder, options.minecraft, options.neoforge) ||
    idGuess

  options.onProgress?.({ label: 'Игра готова', current: 4, total: 4, detail: versionId })
  return { versionId, minecraftFolder: mcPath }
}
