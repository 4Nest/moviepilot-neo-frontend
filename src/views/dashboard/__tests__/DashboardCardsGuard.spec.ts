import AnalyticsProcesses from '@/views/dashboard/AnalyticsProcesses.vue'
import AnalyticsScheduler from '@/views/dashboard/AnalyticsScheduler.vue'
import AnalyticsWeeklyOverview from '@/views/dashboard/AnalyticsWeeklyOverview.vue'
import DashboardSystemInfo from '@/views/dashboard/DashboardSystemInfo.vue'
import MediaServerPlaying from '@/views/dashboard/MediaServerPlaying.vue'
import { screen, waitFor } from '@testing-library/vue'
import { renderWithProviders } from '@tests/support/render'
import { defineComponent, h } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  apiGet: vi.fn(),
  playingItemCount: undefined as unknown as { value: number },
}))

vi.mock('@/api', () => ({
  default: {
    get: (...args: unknown[]) => mocks.apiGet(...args),
  },
}))

vi.mock('@/composables/useBackground', () => ({
  useBackground: () => ({
    useDataRefresh: (_key: string, fn: () => void) => {
      void fn()
    },
  }),
}))

vi.mock('@/composables/useDashboardMediaGridCapacity', async () => {
  const { ref } = await import('vue')
  mocks.playingItemCount = ref(0)
  return {
    useDashboardMediaGridCapacity: () => ({
      containerRef: ref(null),
      itemCount: mocks.playingItemCount,
      refreshCapacity: vi.fn(),
    }),
  }
})

describe('Dashboard cards non-array and null response guards (P1-16)', () => {
  beforeEach(() => {
    mocks.apiGet.mockReset()
    mocks.playingItemCount.value = 0
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'log').mockImplementation(() => {})
  })

  it('guards AnalyticsScheduler when schedule or transfer queue endpoints return non-arrays', async () => {
    mocks.apiGet.mockResolvedValue({ message: 'unexpected object' })

    await renderWithProviders(AnalyticsScheduler)

    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledWith('dashboard/schedule'))
    expect(screen.getByText('没有后台服务')).toBeInTheDocument()
  })

  it('guards AnalyticsWeeklyOverview when dashboard/transfer returns null or non-array', async () => {
    mocks.apiGet.mockResolvedValue(null)
    const ApexChartStub = defineComponent({
      name: 'VApexChart',
      props: { series: { type: Array, default: () => [] } },
      setup: props => () => h('div', { 'data-testid': 'weekly-chart' }, JSON.stringify(props.series)),
    })

    await renderWithProviders(AnalyticsWeeklyOverview, {
      global: { stubs: { VApexChart: ApexChartStub } },
    })

    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledWith('dashboard/transfer'))
    expect(screen.getByTestId('weekly-chart')).toHaveTextContent('[0,0,0,0,0,0,0]')
  })

  it('guards AnalyticsProcesses when dashboard/processes returns non-array', async () => {
    mocks.apiGet.mockResolvedValue({ error: true })

    await renderWithProviders(AnalyticsProcesses)

    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledWith('dashboard/processes'))
    expect(screen.getByRole('table')).toBeInTheDocument()
  })

  it('guards DashboardSystemInfo when dashboard/system returns null or invalid runtime', async () => {
    mocks.apiGet.mockResolvedValueOnce({ hostname: 'nas', operating_system: 'Linux', runtime: 'bad', version: '2.0' })

    await renderWithProviders(DashboardSystemInfo)

    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledWith('dashboard/system'))
    expect(screen.getByText('nas')).toBeInTheDocument()
    expect(screen.getByText('0天 0小时 0分')).toBeInTheDocument()
  })

  it('guards MediaServerPlaying when MediaServers or playing API returns non-array', async () => {
    mocks.apiGet.mockImplementation((url: string) => {
      if (url === 'system/setting/MediaServers') {
        return Promise.resolve({ data: { value: [{ enabled: true, name: 'emby' }] } })
      }
      if (url === 'mediaserver/playing') {
        return Promise.resolve({ unexpected: true })
      }
      return Promise.resolve(null)
    })

    await renderWithProviders(MediaServerPlaying)
    mocks.playingItemCount.value = 4

    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledWith('mediaserver/playing', expect.any(Object)))
    expect(await screen.findByText('暂无继续观看记录')).toBeInTheDocument()
  })
})
