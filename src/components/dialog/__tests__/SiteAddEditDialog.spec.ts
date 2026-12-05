import SiteAddEditDialog from '@/components/dialog/SiteAddEditDialog.vue'
import DialogCloseBtn from '@/@core/components/DialogCloseBtn.vue'
import { getActiveRequestsCount } from '@/utils/requestOptimizer'
import { fireEvent, screen, waitFor } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { createSite, createSiteDownloader } from '@tests/support/factories/site'
import {
  addSiteToCookieCloudBlacklistHandler,
  addSiteHandler,
  siteDetailsHandler,
  siteDownloadersHandler,
  updateSiteHandler,
} from '@tests/support/msw/handlers/site'
import { server } from '@tests/support/msw/server'
import { renderWithProviders } from '@tests/support/render'
import { describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  done: vi.fn(),
  start: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}))

vi.mock('vue-toastification', () => ({
  useToast: () => ({ error: mocks.toastError, success: mocks.toastSuccess }),
}))

vi.mock('@/api/nprogress', () => ({
  configureNProgress: vi.fn(),
  doneNProgress: mocks.done,
  startNProgress: mocks.start,
}))

async function renderDialog(oper: 'add' | 'edit', siteid?: number, downloaders = [createSiteDownloader()]) {
  const events = { close: vi.fn(), save: vi.fn() }
  const downloaderRequested = vi.fn()
  server.use(siteDownloadersHandler(downloaders, 200, downloaderRequested))
  const result = await renderWithProviders(SiteAddEditDialog, {
    props: {
      modelValue: true,
      oper,
      siteid,
      onClose: events.close,
      onSave: events.save,
    },
    global: { components: { VDialogCloseBtn: DialogCloseBtn } },
  })
  await waitFor(() => expect(downloaderRequested).toHaveBeenCalledOnce())
  await waitFor(() => expect(getActiveRequestsCount()).toBe(0))
  return { ...result, events }
}

describe('SiteAddEditDialog', () => {
  it('creates a site with the entered form values and loaded downloader', async () => {
    const saved = vi.fn()
    server.use(addSiteHandler({ success: true }, 200, saved))
    const user = userEvent.setup()
    const { events } = await renderDialog('add', undefined, [createSiteDownloader({ name: '下载器 A' })])

    await user.type(screen.getByLabelText('站点地址'), 'https://new.example.com/')
    await fireEvent.update(screen.getByLabelText('RSS地址'), 'https://new.example.com/rss')
    await fireEvent.update(screen.getByLabelText('超时时间（秒）'), '30')
    await fireEvent.update(screen.getByLabelText('站点Cookie'), 'session=test')
    await fireEvent.update(screen.getByLabelText('站点User-Agent'), 'Goal5C-UA')
    await user.click(screen.getByRole('tab', { name: 'API' }))
    await fireEvent.update(screen.getByLabelText('请求头（Authorization）'), 'Bearer goal5c')
    await fireEvent.update(screen.getByLabelText('令牌（API Key）'), 'goal5c-key')
    await user.click(screen.getByLabelText('下载器'))
    await user.click(await screen.findByText('下载器 A'))
    await user.click(screen.getByLabelText('限制站点访问频率'))
    await fireEvent.update(screen.getByLabelText('单位周期（秒）'), '60')
    await fireEvent.update(screen.getByLabelText('周期内访问次数'), '5')
    await fireEvent.update(screen.getByLabelText('访问间隔（秒）'), '2')
    await user.click(screen.getByLabelText('使用代理访问'))
    await user.click(screen.getByLabelText('浏览器仿真'))
    await user.click(screen.getByRole('button', { name: '新增站点' }))

    await waitFor(() => expect(saved).toHaveBeenCalledOnce())
    expect(saved.mock.calls[0][0]).toMatchObject({
      apikey: 'goal5c-key',
      cookie: 'session=test',
      downloader: '下载器 A',
      limit_count: '5',
      limit_interval: '60',
      limit_seconds: '2',
      proxy: true,
      render: true,
      rss: 'https://new.example.com/rss',
      timeout: '30',
      token: 'Bearer goal5c',
      ua: 'Goal5C-UA',
      url: 'https://new.example.com/',
    })
    expect(events.save).toHaveBeenCalledOnce()
    expect(mocks.toastSuccess).toHaveBeenCalledWith('新增站点成功')
    expect(mocks.start).toHaveBeenCalledOnce()
    expect(mocks.done).toHaveBeenCalledOnce()
  })

  it('does not submit an add request without a URL', async () => {
    const saved = vi.fn()
    server.use(addSiteHandler({ success: true }, 200, saved))
    const { events } = await renderDialog('add')

    await fireEvent.click(screen.getByRole('button', { name: '新增站点' }))

    expect(saved).not.toHaveBeenCalled()
    expect(events.save).not.toHaveBeenCalled()
    expect(mocks.start).not.toHaveBeenCalled()
  })

  it('shows a business failure when creation is rejected', async () => {
    server.use(addSiteHandler({ message: '站点已存在', success: false }))
    const user = userEvent.setup()
    const { events } = await renderDialog('add')

    await user.type(screen.getByLabelText('站点地址'), 'https://duplicate.example.com/')
    await user.click(screen.getByRole('button', { name: '新增站点' }))

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('新增站点失败：站点已存在'))
    expect(events.save).not.toHaveBeenCalled()
    expect(mocks.done).toHaveBeenCalledOnce()
  })

  it('restores progress and keeps the dialog open after an HTTP creation failure', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    server.use(addSiteHandler({ message: '服务异常', success: false }, 500))
    const user = userEvent.setup()
    const { events } = await renderDialog('add')

    await user.type(screen.getByLabelText('站点地址'), 'https://failed.example.com/')
    await user.click(screen.getByRole('button', { name: '新增站点' }))

    await waitFor(() => expect(mocks.done).toHaveBeenCalledOnce())
    expect(events.save).not.toHaveBeenCalled()
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
    expect(consoleError).toHaveBeenCalledOnce()
  })

  it('restores numeric flags and API mode when editing a rate-limited site', async () => {
    const site = createSite({
      apikey: 'api-key',
      downloader: '下载器 A',
      limit_count: 4,
      limit_interval: 60,
      limit_seconds: 2,
      proxy: 1,
      render: 0,
      token: 'token',
    })
    server.use(siteDetailsHandler(site.id, site))
    await renderDialog('edit', site.id, [createSiteDownloader({ name: '下载器 A' })])

    expect(await screen.findByText(site.name)).toBeInTheDocument()
    expect(screen.getByLabelText('使用代理访问')).toBeChecked()
    expect(screen.getByLabelText('浏览器仿真')).not.toBeChecked()
    expect(screen.getByLabelText('限制站点访问频率')).toBeChecked()
    expect(screen.getByDisplayValue('api-key')).toBeInTheDocument()
  })

  it('clears rate limits when disabled and emits save after an update', async () => {
    const site = createSite({ limit_count: 4, limit_interval: 60, limit_seconds: 2, name: '限流站点' })
    const saved = vi.fn()
    server.use(siteDetailsHandler(site.id, site), updateSiteHandler({ success: true }, 200, saved))
    const user = userEvent.setup()
    const { events } = await renderDialog('edit', site.id)

    await user.click(await screen.findByLabelText('限制站点访问频率'))
    await user.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(saved).toHaveBeenCalledOnce())
    expect(saved.mock.calls[0][0]).toMatchObject({ limit_count: 0, limit_interval: 0, limit_seconds: 0 })
    expect(events.save).toHaveBeenCalledOnce()
    expect(mocks.toastSuccess).toHaveBeenCalledWith('限流站点 更新成功')
  })

  it.each([
    ['business', 200, { message: '不允许更新', success: false }, '限流站点 更新失败：不允许更新'],
    ['HTTP', 500, { message: '服务异常', success: false }, '限流站点 更新失败！'],
  ])('keeps the dialog open on %s update failure', async (_case, status, response, message) => {
    const consoleError = status === 500 ? vi.spyOn(console, 'error').mockImplementation(() => {}) : undefined
    const site = createSite({ name: '限流站点' })
    server.use(siteDetailsHandler(site.id, site), updateSiteHandler(response, status))
    const { events } = await renderDialog('edit', site.id)

    await fireEvent.click(await screen.findByRole('button', { name: '保存' }))

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(message))
    expect(events.save).not.toHaveBeenCalled()
    expect(mocks.done).toHaveBeenCalledOnce()
    if (status === 500) expect(consoleError).toHaveBeenCalledOnce()
  })

  it('adds the edited site to the CookieCloud blacklist without saving the form', async () => {
    const site = createSite({ name: '黑名单站点' })
    const blacklisted = vi.fn()
    server.use(
      siteDetailsHandler(site.id, site),
      addSiteToCookieCloudBlacklistHandler(
        site.id,
        { message: `已将 ${site.domain} 加入 CookieCloud 同步域名黑名单`, success: true },
        200,
        blacklisted,
      ),
    )
    const user = userEvent.setup()
    const { events } = await renderDialog('edit', site.id)

    await user.click(await screen.findByRole('button', { name: '加入黑名单' }))

    await waitFor(() => expect(blacklisted).toHaveBeenCalledOnce())
    expect(mocks.toastSuccess).toHaveBeenCalledWith(`已将 ${site.domain} 加入 CookieCloud 同步域名黑名单`)
    expect(events.save).not.toHaveBeenCalled()
    expect(events.close).not.toHaveBeenCalled()
  })

  it('shows the backend reason when adding to the CookieCloud blacklist fails', async () => {
    const site = createSite({ name: '黑名单失败站点' })
    server.use(
      siteDetailsHandler(site.id, site),
      addSiteToCookieCloudBlacklistHandler(site.id, { detail: '登录已失效', success: false }, 401),
    )
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const user = userEvent.setup()
    await renderDialog('edit', site.id)

    await user.click(await screen.findByRole('button', { name: '加入黑名单' }))

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('登录已失效'))
    consoleError.mockRestore()
  })

  it('does not show the CookieCloud blacklist action when adding a site', async () => {
    await renderDialog('add')

    expect(screen.queryByRole('button', { name: '加入黑名单' })).not.toBeInTheDocument()
  })

  it('emits close from the dialog close button', async () => {
    const { events } = await renderDialog('add')

    await fireEvent.click(screen.getByRole('button', { name: '关闭' }))

    expect(events.close).toHaveBeenCalledOnce()
  })

  it('persists per-site sentinel alert mute flag when adding or editing a site', async () => {
    const added = vi.fn()
    server.use(addSiteHandler({ success: true }, 200, added))
    const user = userEvent.setup()
    await renderDialog('add')

    expect(screen.getByLabelText('健康预警通知')).toBeChecked()
    await user.type(screen.getByLabelText('站点地址'), 'https://maint.example.com/')
    await user.click(screen.getByLabelText('健康预警通知'))
    await user.click(screen.getByRole('button', { name: '新增站点' }))

    await waitFor(() => expect(added).toHaveBeenCalledOnce())
    expect(added.mock.calls[0][0]).toMatchObject({
      note: { sentinel_alert: false },
      url: 'https://maint.example.com/',
    })
  })

  it('restores muted sentinel alert from JSON/object note and clears it when re-enabled', async () => {
    const mutedSite = createSite({
      name: '维护站点',
      note: JSON.stringify({ custom: 1, sentinel_alert: false }),
    })
    const updated = vi.fn()
    server.use(siteDetailsHandler(mutedSite.id, mutedSite), updateSiteHandler({ success: true }, 200, updated))
    const user = userEvent.setup()
    await renderDialog('edit', mutedSite.id)

    const alertSwitch = await screen.findByLabelText('健康预警通知')
    expect(alertSwitch).not.toBeChecked()
    await user.click(alertSwitch)
    await user.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(updated).toHaveBeenCalledOnce())
    expect(updated.mock.calls[0][0].note).toEqual({ custom: 1 })
  })

  it('falls back to enabled sentinel alert when note is a plain non-JSON string', async () => {
    const legacySite = createSite({ name: '旧备注站点', note: 'plain-text-note' })
    const updated = vi.fn()
    server.use(siteDetailsHandler(legacySite.id, legacySite), updateSiteHandler({ success: true }, 200, updated))
    const user = userEvent.setup()
    await renderDialog('edit', legacySite.id)

    const alertSwitch = await screen.findByLabelText('健康预警通知')
    expect(alertSwitch).toBeChecked()
    await user.click(alertSwitch)
    await user.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(updated).toHaveBeenCalledOnce())
    expect(updated.mock.calls[0][0].note).toEqual({ sentinel_alert: false })
  })

  it.each([
    { label: 'plain string note', originalNote: 'plain-text-note' },
    { label: 'array note', originalNote: ['tag-a', 'tag-b'] },
    { label: 'JSON string without sentinel_alert', originalNote: '{"custom":"keep"}' },
    { label: 'null note', originalNote: null },
  ])('preserves $label without overwriting to {} when sentinelAlert stays enabled', async ({ originalNote }) => {
    const site = createSite({ name: '保留备注站点', note: originalNote as unknown as string })
    const updated = vi.fn()
    server.use(siteDetailsHandler(site.id, site), updateSiteHandler({ success: true }, 200, updated))
    const user = userEvent.setup()
    await renderDialog('edit', site.id)

    expect(await screen.findByLabelText('健康预警通知')).toBeChecked()
    await user.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(updated).toHaveBeenCalledOnce())
    expect(updated.mock.calls[0][0].note).toEqual(originalNote)
  })

  it('renders segmented auth tabs, grouped switch cards, and non-cramped field columns', async () => {
    await renderDialog('add')

    expect(document.querySelector('.mp-segmented-tabs')).not.toBeNull()
    expect(document.querySelectorAll('.mp-settings-card').length).toBeGreaterThanOrEqual(2)
    expect(document.querySelector('.v-col-md-3')).toBeNull()
  })

  it('blocks saving when fetching site details fails in edit mode to avoid overwriting with empty defaults', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const updated = vi.fn()
    server.use(
      siteDetailsHandler(77, { message: '站点不存在' } as unknown as ReturnType<typeof createSite>, 500),
      updateSiteHandler({ success: true }, 200, updated),
    )

    await renderDialog('edit', 77)

    expect(await screen.findByTestId('site-edit-load-error')).toBeInTheDocument()
    const saveBtn = screen.getByRole('button', { name: '保存' })
    expect(saveBtn).toBeDisabled()
    saveBtn.removeAttribute('disabled')
    await fireEvent.click(saveBtn)
    expect(updated).not.toHaveBeenCalled()

    // 点击重试恢复拉取后允许保存
    const recovered = createSite({ id: 77, name: '恢复站点', url: 'https://recovered.example.com/' })
    server.use(siteDetailsHandler(77, recovered, 200))
    await fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(await screen.findByText('恢复站点')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: '保存' })).not.toBeDisabled())
    consoleError.mockRestore()
  })

  it('rejects javascript: and non-http(s) URLs in site url validation', async () => {
    const saved = vi.fn()
    server.use(addSiteHandler({ success: true }, 200, saved))
    const user = userEvent.setup()
    await renderDialog('add')

    await user.type(screen.getByLabelText('站点地址'), 'javascript:alert(1)')
    await user.click(screen.getByRole('button', { name: '新增站点' }))

    expect(await screen.findByText('请输入有效的 http:// 或 https:// 站点地址')).toBeInTheDocument()
    expect(saved).not.toHaveBeenCalled()
    expect(mocks.start).not.toHaveBeenCalled()
  })
})
