/// <reference types="vite/client" />

import type { IkariaApi } from '../electron/preload/index'

declare global {
  interface Window {
    ikaria: IkariaApi
  }
}

export {}
