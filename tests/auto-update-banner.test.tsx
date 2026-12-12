import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { AutoUpdateBanner } from '../src/components/AutoUpdateBanner'
import type { AutoUpdateState } from '../shared/types'

const noop = () => {}
const render = (state: AutoUpdateState) =>
  renderToStaticMarkup(<AutoUpdateBanner state={state} onDownload={noop} onInstall={noop} onOpenUrl={noop} />)

describe('AutoUpdateBanner', () => {
  it('renders nothing while idle / checking / disabled', () => {
    for (const status of ['disabled', 'idle', 'checking'] as const) {
      expect(render({ status, mode: 'auto' })).toBe('')
    }
  })

  it('available: version + «Скачать обновление» (reuses .update-banner)', () => {
    const html = render({ status: 'available', mode: 'auto', version: '0.3.0' })
    expect(html).toContain('class="update-banner"')
    expect(html).toContain('0.3.0')
    expect(html).toContain('Скачать обновление')
  })

  it('downloading: shows percent', () => {
    const html = render({ status: 'downloading', mode: 'auto', version: '0.3.0', percent: 42 })
    expect(html).toContain('42%')
    expect(html).toContain('<progress')
  })

  it('downloaded: explicit «Установить и перезапустить»', () => {
    expect(render({ status: 'downloaded', mode: 'auto', version: '0.3.0', percent: 100 })).toContain(
      'Установить и перезапустить',
    )
  })

  it('error: message + manual download button', () => {
    const html = render({
      status: 'error',
      mode: 'auto',
      message: 'Не удалось проверить подпись обновления',
      fallbackUrl: 'https://github.com/Poligorn/ikaria-launcher/releases/tag/v0.3.0',
    })
    expect(html).toContain('update-banner-error')
    expect(html).toContain('Не удалось проверить подпись обновления')
    expect(html).toContain('Скачать вручную')
  })

  it('portable (manual mode): only a manual download button, no in-app download', () => {
    const html = render({
      status: 'available',
      mode: 'manual',
      version: '0.3.0',
      fallbackUrl: 'https://github.com/Poligorn/ikaria-launcher/releases/tag/v0.3.0',
    })
    expect(html).toContain('Скачать вручную')
    expect(html).not.toContain('Скачать обновление')
  })
})
