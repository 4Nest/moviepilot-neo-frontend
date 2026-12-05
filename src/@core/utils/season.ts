/**
 * 格式化用户可见的季标签。
 *
 * TMDB 使用季号 0 表示特别季；调用方传入当前语言的特别季名称，
 * 其余季号保持 MoviePilot 现有的 Sxx 展示口径。
 */
export function formatSeasonLabel(season: number | string | null | undefined, specialsLabel: string): string {
  if (season === null || season === undefined) return ''
  if (typeof season === 'string' && !season.trim()) return ''
  const numericSeason = Number(season)
  if (!Number.isFinite(numericSeason) || numericSeason < 0) return ''
  if (numericSeason === 0) return specialsLabel

  return `S${String(Math.trunc(numericSeason)).padStart(2, '0')}`
}
