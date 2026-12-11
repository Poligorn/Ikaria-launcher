# Architecture decision (M0)

## Choice: clean Electron app + `@xmcl/*` libraries (not a full XMCL fork)

**Approved base ecosystem:** XMCL (MIT).  
**Implementation path for Ikaria:** a new branded Electron + Vite + React app that depends on official modular packages, rather than vendoring/forking `Voxelum/x-minecraft-launcher`.

### Why not fork the XMCL monorepo?

| Factor | Full XMCL fork | `@xmcl/*` in a clean app |
|---|---|---|
| UI | Multi-instance Vue/Vuetify; “Ikaria mode” fights upstream UX | Mockup-accurate Russian UI from day one |
| Packwiz | Export only — sync still custom | Same: our `shared/packwiz.ts` + sync service |
| Auth | Microsoft + Ely.by built-in | Offline via `@xmcl/user.offline`, Ely.by via Yggdrasil HTTP; **no** Microsoft client ID |
| NeoForge / launch / Java | Present | `@xmcl/installer` workflows + `@xmcl/core.launch` + Adoptium Temurin 21 |
| Maintenance | Merge pain across ~1700 TS / 350 Vue files | Thin wrapper; upgrade libraries independently |
| License | MIT attribution | MIT attribution (“Основано на XMCL”) |

### Packages used

- `@xmcl/core` — version parse + launch (`quickPlayMultiplayer`)
- `@xmcl/installer` — Minecraft / libraries / assets / NeoForge installer workflows
- `@xmcl/user` — offline profiles

Server List Ping is implemented locally (TCP status protocol) because published `@xmcl/client` / `@xmcl/bytebuffer` currently ship broken npm `exports`/`main` metadata.

### npm packaging note

`@xmcl/unzip@2.2.0` is published with `main: ./index.ts`. `scripts/patch-xmcl.mjs` (postinstall) rewrites it to `./dist/index.js`. Newer `@xmcl/installer@6.4.x` / `@xmcl/core@2.17.x` currently declare non-existent `@xmcl/unzip@^2.2.1`, so M0 pins `installer@6.3.7` + `core@2.16.3`.
