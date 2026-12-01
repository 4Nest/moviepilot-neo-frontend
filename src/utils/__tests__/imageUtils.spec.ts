import { getDisplayImageUrl, isBangumiImageUrl } from '@/utils/imageUtils'
import { describe, expect, it } from 'vitest'

describe('image URL helpers', () => {
  it('keeps same-origin built asset URLs direct even when global caching is enabled', () => {
    const builtAsset = `${window.location.origin}/assets/avatar-1-CxOKCzdw.png`

    expect(getDisplayImageUrl(builtAsset, true)).toBe(builtAsset)
  })

  it('proxies remote images through cache endpoint when global caching is enabled', () => {
    const remoteUrl = 'https://images.example.com/poster.jpg'

    expect(getDisplayImageUrl(remoteUrl, true)).toContain(`system/cache/image?url=${encodeURIComponent(remoteUrl)}`)
    expect(getDisplayImageUrl(remoteUrl, false)).toBe(remoteUrl)
  })

  it('proxies Bangumi and Douban images appropriately', () => {
    const bangumiUrl = 'https://lain.bgm.tv/pic/cover/l/01/23/456.jpg'
    const doubanUrl = 'https://img1.doubanio.com/view/photo/s_ratio_poster/public/p123.jpg'

    expect(isBangumiImageUrl(bangumiUrl)).toBe(true)
    expect(getDisplayImageUrl(bangumiUrl, false)).toContain(`system/img/1?imgurl=${encodeURIComponent(bangumiUrl)}`)
    expect(getDisplayImageUrl(bangumiUrl, true)).toContain('&cache=true')
    expect(getDisplayImageUrl(doubanUrl, false)).toContain(`system/img/0?imgurl=${encodeURIComponent(doubanUrl)}`)
  })

  it('does not proxy local, data, or empty image sources', () => {
    expect(getDisplayImageUrl('', true)).toBe('')
    expect(getDisplayImageUrl('/images/local.png', true)).toBe('/images/local.png')
    expect(getDisplayImageUrl('data:image/png;base64,abc', true)).toBe('data:image/png;base64,abc')
  })
})
