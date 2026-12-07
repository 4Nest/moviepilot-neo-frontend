import { fireEvent, screen, waitFor } from '@testing-library/vue'
import { renderWithProviders } from '@tests/support/render'
import { defineComponent, onMounted } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import NotificationTemplateEditorDialog from '@/components/dialog/NotificationTemplateEditorDialog.vue'

const mocks = vi.hoisted(() => ({
  apiPost: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  toastInfo: vi.fn(),
  setPadding: vi.fn(),
  setScrollMargin: vi.fn(),
  setAnnotations: vi.fn(),
  gotoLine: vi.fn(),
  focus: vi.fn(),
}))

vi.mock('@/api', () => ({
  __esModule: true,
  default: {
    post: mocks.apiPost,
  },
  getApiErrorMessage: (err: unknown) => (err instanceof Error ? err.message : ''),
}))

vi.mock('vue-toastification', () => ({
  useToast: () => ({
    success: mocks.toastSuccess,
    error: mocks.toastError,
    info: mocks.toastInfo,
  }),
}))

function createAceEditorStub() {
  return defineComponent({
    name: 'VAceEditorStub',
    props: {
      value: { type: String, default: '' },
      lang: { type: String, default: '' },
    },
    emits: ['update:value', 'init'],
    setup(_props, { emit }) {
      onMounted(() => {
        emit('init', {
          renderer: {
            setPadding: mocks.setPadding,
            setScrollMargin: mocks.setScrollMargin,
          },
          getSession: () => ({
            setAnnotations: mocks.setAnnotations,
          }),
          gotoLine: mocks.gotoLine,
          focus: mocks.focus,
        })
      })
      return {}
    },
    template:
      '<textarea data-testid="ace-stub" :data-lang="lang" :value="value" @input="$emit(\'update:value\', $event.target.value)" />',
  })
}

const VALID_RESULT = {
  success: true,
  data: {
    valid: true,
    plain_errors: [],
    rich_errors: [],
    warnings: [],
    previews: {
      movie: {
        sample_label: '示例电影 (2024)',
        image: 'https://image.tmdb.org/t/p/original/cached_movie.jpg',
        plain_title: '示例电影 (2024) 开始下载',
        plain_text: '站点：示例站点\n大小：42.5G',
        rich_html:
          '<p><b>📥 示例电影 (2024)</b> · 开始下载</p><table bordered striped compact><tr><td>站点</td><td><b>示例站点</b></td></tr></table><script>alert(1)</script>',
      },
      tv: {
        sample_label: '示例剧集 (2024)',
        image: 'https://image.tmdb.org/t/p/original/cached_tv.jpg',
        plain_title: '示例剧集 (2024) S01E01-E12 开始下载',
        plain_text: '站点：示例站点\n大小：36.8G',
        rich_html: '<p><b>📥 示例剧集 (2024) S01E01-E12</b> · 开始下载</p>',
      },
    },
  },
}

describe('NotificationTemplateEditorDialog', () => {
  beforeEach(() => {
    mocks.apiPost.mockReset()
    mocks.toastSuccess.mockReset()
    mocks.toastError.mockReset()
    mocks.toastInfo.mockReset()
    mocks.setPadding.mockReset()
    mocks.setScrollMargin.mockReset()
    mocks.setAnnotations.mockReset()
    mocks.gotoLine.mockReset()
    mocks.focus.mockReset()
  })

  it('preloads transpiled rich HTML, validates on open and retranspile, removes quick presets, and dispatches movie/tv tests', async () => {
    mocks.apiPost.mockImplementation((endpoint: string) => {
      if (endpoint === 'system/notification/template/validate') {
        return Promise.resolve(VALID_RESULT)
      }
      if (endpoint === 'system/notification/template/transpile') {
        return Promise.resolve({
          success: true,
          data: { rich_html: '<p><b>重新转译 {{ title_year | e }}</b></p>' },
        })
      }
      return Promise.resolve({ success: true, message: '已发送测试' })
    })

    const { emitted } = await renderWithProviders(NotificationTemplateEditorDialog, {
      props: {
        modelValue: true,
        templateType: 'downloadAdded',
        subtitle: '资源下载',
        content: "{'title': '{{ title_year }}', 'text': '站点：{{ site_name }}'}",
        richHtml: '<p><b>默认转译 {{ title_year | e }}</b></p>',
        richIsGenerated: true,
      },
      global: {
        stubs: {
          VAceEditor: createAceEditorStub(),
          VDialogCloseBtn: true,
        },
      },
    })

    // 打开弹窗立即触发语法检测并显示「语法检测通过」
    await waitFor(() =>
      expect(mocks.apiPost).toHaveBeenCalledWith('system/notification/template/validate', {
        template_type: 'downloadAdded',
        plain_template: "{'title': '{{ title_year }}', 'text': '站点：{{ site_name }}'}",
        rich_html: '<p><b>默认转译 {{ title_year | e }}</b></p>',
      }),
    )
    expect(await screen.findByText('语法检测通过')).toBeInTheDocument()
    expect(mocks.setPadding).toHaveBeenCalled()
    expect(mocks.setAnnotations).toHaveBeenLastCalledWith([])

    // 顶部不再出现「快速套用」预设按钮
    expect(screen.queryByText('快速套用')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'TG 极简清单' })).not.toBeInTheDocument()

    // 默认在「普通模板」模式，点击脱敏电影测试应以 mode=plain 发送
    const plainEditor = screen.getByTestId('ace-stub') as HTMLTextAreaElement
    expect(plainEditor.dataset.lang).toBe('jinja2_json')
    await fireEvent.click(screen.getByRole('button', { name: '测试 · 电影' }))
    await waitFor(() =>
      expect(mocks.apiPost).toHaveBeenCalledWith('system/notification/template/test', {
        template_type: 'downloadAdded',
        plain_template: "{'title': '{{ title_year }}', 'text': '站点：{{ site_name }}'}",
        rich_html: '<p><b>默认转译 {{ title_year | e }}</b></p>',
        media_kind: 'movie',
        mode: 'plain',
      }),
    )

    // 切到「Rich Message」模式，默认直接显示转译好的 Rich HTML（非空），支持一键重新转译并重新触发校验
    await fireEvent.click(screen.getByRole('tab', { name: 'Rich Message' }))
    const richEditor = screen.getByTestId('ace-stub') as HTMLTextAreaElement
    expect(richEditor.dataset.lang).toBe('html')
    expect(richEditor.value).toBe('<p><b>默认转译 {{ title_year | e }}</b></p>')

    mocks.apiPost.mockClear()
    await fireEvent.click(screen.getByRole('button', { name: '按普通模板重新转译' }))
    await waitFor(() => expect(richEditor.value).toBe('<p><b>重新转译 {{ title_year | e }}</b></p>'))
    await waitFor(() =>
      expect(mocks.apiPost).toHaveBeenCalledWith('system/notification/template/validate', {
        template_type: 'downloadAdded',
        plain_template: "{'title': '{{ title_year }}', 'text': '站点：{{ site_name }}'}",
        rich_html: '<p><b>重新转译 {{ title_year | e }}</b></p>',
      }),
    )

    // 手动修改 Rich HTML 后点击脱敏剧集测试，并以 mode=rich 发送草稿
    await fireEvent.update(richEditor, '<p><b>🎬 {{ title_year | e }}</b></p>')
    await fireEvent.click(screen.getByRole('button', { name: '测试 · 剧集' }))
    await waitFor(() =>
      expect(mocks.apiPost).toHaveBeenCalledWith('system/notification/template/test', {
        template_type: 'downloadAdded',
        plain_template: "{'title': '{{ title_year }}', 'text': '站点：{{ site_name }}'}",
        rich_html: '<p><b>🎬 {{ title_year | e }}</b></p>',
        media_kind: 'tv',
        mode: 'rich',
      }),
    )

    // 展开语法说明应展示 page_url 等变量
    await fireEvent.click(screen.getByRole('button', { name: '语法说明' }))
    expect(screen.getByText('{{ page_url | e }}')).toBeInTheDocument()

    // 手动改动过 Rich HTML 后，保存应持久化自定义 richHtml
    await fireEvent.click(screen.getByRole('button', { name: '保存' }))
    expect(emitted().save?.[0]).toEqual([
      {
        plainTemplate: "{'title': '{{ title_year }}', 'text': '站点：{{ site_name }}'}",
        richHtml: '<p><b>🎬 {{ title_year | e }}</b></p>',
      },
    ])
  })

  it('shows diagnostics, Ace annotations, tab badges, button gating, click-to-jump, and recovers when fixed', async () => {
    mocks.apiPost.mockImplementation((endpoint: string, payload?: Record<string, string>) => {
      if (endpoint !== 'system/notification/template/validate') {
        return Promise.resolve({ success: true })
      }
      if (payload?.plain_template?.includes('BROKEN_PLAIN')) {
        return Promise.resolve({
          success: true,
          data: {
            valid: false,
            plain_errors: [
              { line: 3, column: 6, message: '缺少闭合括号', severity: 'error' },
              { line: 4, column: 2, message: '存在未知字段', severity: 'error' },
            ],
            rich_errors: [],
            warnings: [],
          },
        })
      }
      if (payload?.rich_html?.includes('<div>')) {
        return Promise.resolve({
          success: true,
          data: {
            valid: false,
            plain_errors: [],
            rich_errors: [{ line: 5, column: 4, message: '不支持的 HTML 标签 <div>', severity: 'error' }],
            warnings: [],
          },
        })
      }
      return Promise.resolve(VALID_RESULT)
    })

    await renderWithProviders(NotificationTemplateEditorDialog, {
      props: {
        modelValue: true,
        templateType: 'downloadAdded',
        subtitle: '资源下载',
        content: "{'title': '{{ title_year }}'}",
        richHtml: '<p><b>{{ title_year | e }}</b></p>',
        richIsGenerated: true,
      },
      global: {
        stubs: {
          VAceEditor: createAceEditorStub(),
          VDialogCloseBtn: true,
        },
      },
    })

    expect(await screen.findByText('语法检测通过')).toBeInTheDocument()

    // 1. 输入非法普通模板，350ms 防抖后展示行号错误、角标、Ace 行号标注，并禁用保存与测试按钮
    const plainEditor = screen.getByTestId('ace-stub') as HTMLTextAreaElement
    await fireEvent.update(plainEditor, "{'title': BROKEN_PLAIN")

    const plainErrorButton = await screen.findByRole('button', { name: /普通模板 第 3 行：缺少闭合括号/ })
    expect(plainErrorButton).toHaveTextContent('等 2 处')
    expect(screen.getByRole('tab', { name: '普通模板' }).querySelector('.template-error-badge')).toHaveTextContent('2')
    expect(screen.getByRole('button', { name: '保存' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '测试 · 电影' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '测试 · 剧集' })).toBeDisabled()
    expect(mocks.setAnnotations).toHaveBeenLastCalledWith([
      { row: 2, column: 5, text: '缺少闭合括号', type: 'error' },
      { row: 3, column: 1, text: '存在未知字段', type: 'error' },
    ])

    // 点击当前 Tab 错误条直接定位光标到第 3 行第 5 列（0-based）
    await fireEvent.click(plainErrorButton)
    expect(mocks.gotoLine).toHaveBeenCalledWith(3, 5, true)

    // 2. 修复普通模板后恢复通过与按钮可用
    await fireEvent.update(plainEditor, "{'title': '{{ title_year }}'}")
    await waitFor(() => expect(screen.getByText('语法检测通过')).toBeInTheDocument())
    expect(screen.getByRole('button', { name: '保存' })).not.toBeDisabled()
    expect(screen.getByRole('button', { name: '测试 · 电影' })).not.toBeDisabled()
    expect(screen.getByRole('button', { name: '测试 · 剧集' })).not.toBeDisabled()
    expect(mocks.setAnnotations).toHaveBeenLastCalledWith([])

    // 3. 切到 Rich Message 并输入非法 HTML，禁用保存与 Rich 测试按钮并写入 Rich annotations
    await fireEvent.click(screen.getByRole('tab', { name: 'Rich Message' }))
    const richEditor = screen.getByTestId('ace-stub') as HTMLTextAreaElement
    await fireEvent.update(richEditor, '<div>非法容器</div>')

    await screen.findByRole('button', { name: /Rich Message 第 5 行：不支持的 HTML 标签 <div>/ })
    expect(screen.getByRole('tab', { name: 'Rich Message' }).querySelector('.template-error-badge')).toHaveTextContent(
      '1',
    )
    expect(screen.getByRole('button', { name: '保存' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '测试 · 电影' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '测试 · 剧集' })).toBeDisabled()
    expect(mocks.setAnnotations).toHaveBeenLastCalledWith([
      { row: 4, column: 3, text: '不支持的 HTML 标签 <div>', type: 'error' },
    ])

    // 4. 切回普通模板 Tab：普通模板无错故 plain 测试按钮可用，但保存仍禁用；点击诊断条自动切回 Rich 并定位光标
    await fireEvent.click(screen.getByRole('tab', { name: '普通模板' }))
    expect(screen.getByRole('button', { name: '测试 · 电影' })).not.toBeDisabled()
    expect(screen.getByRole('button', { name: '测试 · 剧集' })).not.toBeDisabled()
    expect(screen.getByRole('button', { name: '保存' })).toBeDisabled()

    mocks.gotoLine.mockClear()
    const jumpToRichBtn = screen.getByRole('button', { name: /Rich Message 第 5 行：不支持的 HTML 标签 <div>/ })
    await fireEvent.click(jumpToRichBtn)

    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'Rich Message' })).toHaveAttribute('aria-selected', 'true'),
    )
    await waitFor(() => expect(mocks.gotoLine).toHaveBeenCalledWith(5, 3, true))

    // 5. 修复 Rich HTML 后校验通过，恢复保存与测试按钮
    const fixedRichEditor = screen.getByTestId('ace-stub') as HTMLTextAreaElement
    await fireEvent.update(fixedRichEditor, '<p><b>{{ title_year | e }}</b></p>')
    await waitFor(() => expect(screen.getByText('语法检测通过')).toBeInTheDocument())
    expect(screen.getByRole('button', { name: '保存' })).not.toBeDisabled()
    expect(screen.getByRole('button', { name: '测试 · 电影' })).not.toBeDisabled()
    expect(screen.getByRole('button', { name: '测试 · 剧集' })).not.toBeDisabled()
  })

  it('shows warning gently without blocking save, and keeps editing unlocked when validation endpoint fails', async () => {
    mocks.apiPost.mockResolvedValueOnce({
      success: true,
      data: {
        valid: true,
        plain_errors: [],
        rich_errors: [],
        warnings: [
          {
            target: 'rich',
            line: 2,
            column: 1,
            message: '<h1> 在 macOS 客户端易显示为大号衬线字体',
            severity: 'warning',
          },
        ],
      },
    })

    await renderWithProviders(NotificationTemplateEditorDialog, {
      props: {
        modelValue: true,
        templateType: 'downloadAdded',
        subtitle: '资源下载',
        content: "{'title': '{{ title_year }}'}",
        richHtml: '<h1>{{ title_year | e }}</h1>',
        richIsGenerated: false,
      },
      global: {
        stubs: {
          VAceEditor: createAceEditorStub(),
          VDialogCloseBtn: true,
        },
      },
    })

    expect(await screen.findByText('语法检测通过')).toBeInTheDocument()
    expect(screen.getByText('Rich Message 第 2 行：<h1> 在 macOS 客户端易显示为大号衬线字体')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '保存' })).not.toBeDisabled()

    // 校验接口网络异常时显示中性提醒且不误锁保存与测试按钮
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    mocks.apiPost.mockRejectedValueOnce(new Error('Network Error'))
    const plainEditor = screen.getByTestId('ace-stub') as HTMLTextAreaElement
    await fireEvent.update(plainEditor, "{'title': '{{ title }}'}")

    expect(await screen.findByText('语法检测服务暂不可用，仍可继续编辑')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '保存' })).not.toBeDisabled()
    expect(screen.getByRole('button', { name: '测试 · 电影' })).not.toBeDisabled()
    consoleErrorSpy.mockRestore()
  })

  it('ignores stale out-of-order validation responses via monotonic requestId', async () => {
    let resolveFirst!: (value: unknown) => void
    const firstPromise = new Promise(resolve => {
      resolveFirst = resolve
    })

    let callIndex = 0
    mocks.apiPost.mockImplementation((endpoint: string) => {
      if (endpoint !== 'system/notification/template/validate') {
        return Promise.resolve({ success: true })
      }
      callIndex += 1
      if (callIndex === 1) {
        return firstPromise
      }
      return Promise.resolve(VALID_RESULT)
    })

    await renderWithProviders(NotificationTemplateEditorDialog, {
      props: {
        modelValue: true,
        templateType: 'downloadAdded',
        subtitle: '资源下载',
        content: "{'title': 'initial'}",
        richHtml: '<p>{{ title_year | e }}</p>',
        richIsGenerated: true,
      },
      global: {
        stubs: {
          VAceEditor: createAceEditorStub(),
          VDialogCloseBtn: true,
        },
      },
    })

    // 首次打开弹窗请求挂起，期间显示加载态
    expect(await screen.findByText('语法检测中…')).toBeInTheDocument()

    // 用户迅速修改并触发第二次校验，且第二次校验先返回「通过」
    const plainEditor = screen.getByTestId('ace-stub') as HTMLTextAreaElement
    await fireEvent.update(plainEditor, "{'title': '{{ title_year }}'}")
    expect(await screen.findByText('语法检测通过')).toBeInTheDocument()

    // 此时迟到的第一次旧请求返回错误，应被 requestId 拦截不覆盖最新通过态
    resolveFirst({
      success: true,
      data: {
        valid: false,
        plain_errors: [{ line: 1, column: 1, message: '过期的旧错误', severity: 'error' }],
        rich_errors: [],
        warnings: [],
      },
    })

    await waitFor(() => expect(screen.getByText('语法检测通过')).toBeInTheDocument())
    expect(screen.queryByText(/过期的旧错误/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '保存' })).not.toBeDisabled()
  })

  it('disables save/test while saving or transpiling, toasts on tab auto-transpile failure, and preserves generated flag across line-ending normalization', async () => {
    let resolveTranspile!: (value: unknown) => void
    let transpileAttempt = 0
    mocks.apiPost.mockImplementation((endpoint: string) => {
      if (endpoint === 'system/notification/template/validate') {
        return Promise.resolve(VALID_RESULT)
      }
      if (endpoint === 'system/notification/template/transpile') {
        transpileAttempt += 1
        if (transpileAttempt === 1) {
          return new Promise(resolve => {
            resolveTranspile = resolve
          })
        }
        return Promise.resolve({ success: false, message: '自动转译语法错误' })
      }
      return Promise.resolve({ success: true })
    })

    const { emitted, rerender } = await renderWithProviders(NotificationTemplateEditorDialog, {
      props: {
        modelValue: true,
        templateType: 'downloadAdded',
        subtitle: '资源下载',
        content: "{'title': '{{ title_year }}'}",
        richHtml: '<p><b>{{ title_year | e }}</b></p>\r\n<p>OK</p>',
        richIsGenerated: true,
        saving: true,
      },
      global: {
        stubs: {
          VAceEditor: createAceEditorStub(),
          VDialogCloseBtn: true,
        },
      },
    })

    expect(await screen.findByText('语法检测通过')).toBeInTheDocument()

    // saving=true 时保存与测试按钮全部禁用
    expect(screen.getByRole('button', { name: '保存' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '测试 · 电影' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '测试 · 剧集' })).toBeDisabled()

    await rerender({ saving: false })
    expect(screen.getByRole('button', { name: '保存' })).not.toBeDisabled()

    // 切到 Rich 后 Ace 仅将 CRLF 规范化为 LF，不应误清空 isGeneratedRich
    await fireEvent.click(screen.getByRole('tab', { name: 'Rich Message' }))
    const richEditor = screen.getByTestId('ace-stub') as HTMLTextAreaElement
    await fireEvent.update(richEditor, '<p><b>{{ title_year | e }}</b></p>\n<p>OK</p>')

    await fireEvent.click(screen.getByRole('button', { name: '保存' }))
    expect(emitted().save?.[0]).toEqual([
      {
        plainTemplate: "{'title': '{{ title_year }}'}",
        richHtml: '',
      },
    ])

    // 重新转译进行中期间应禁用保存与测试按钮
    await fireEvent.click(screen.getByRole('button', { name: '按普通模板重新转译' }))
    await waitFor(() => expect(screen.getByRole('button', { name: '保存' })).toBeDisabled())
    expect(screen.getByRole('button', { name: '测试 · 电影' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '测试 · 剧集' })).toBeDisabled()

    resolveTranspile({
      success: true,
      data: { rich_html: '<p><b>转译完成</b></p>' },
    })
    await waitFor(() => expect(screen.getByRole('button', { name: '保存' })).not.toBeDisabled())

    // 切回普通模板修改后再切到 Rich 触发自动转译失败时，应弹 toast 错误提示而非静默吞错
    await fireEvent.click(screen.getByRole('tab', { name: '普通模板' }))
    const plainEditor = screen.getByTestId('ace-stub') as HTMLTextAreaElement
    await fireEvent.update(plainEditor, "{'title': '{{ title }}'}")
    await fireEvent.click(screen.getByRole('tab', { name: 'Rich Message' }))

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('自动转译语法错误'))
  })

  it('filters syntax help by active tab and copies clicked help chips', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    })
    mocks.apiPost.mockResolvedValue(VALID_RESULT)

    await renderWithProviders(NotificationTemplateEditorDialog, {
      props: {
        modelValue: true,
        templateType: 'organizeSuccess',
        subtitle: '资源入库',
        content: "{'title': '{{ title_year }}'}",
        richHtml: '<p><b>{{ title_year | e }}</b></p>',
        richIsGenerated: true,
      },
      global: {
        stubs: {
          VAceEditor: createAceEditorStub(),
          VDialogCloseBtn: true,
        },
      },
    })

    expect(await screen.findByText('语法检测通过')).toBeInTheDocument()

    // 在「普通模板」页签展开语法说明：仅展示普通模板结构与不带 | e 的纯 Jinja2 变量，不展示 Rich HTML 标签
    await fireEvent.click(screen.getByRole('button', { name: '语法说明' }))
    expect(screen.getByRole('button', { name: "'title': ''" })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '{{ title_year }}' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '<b>粗体</b>' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '{{ title_year | e }}' })).not.toBeInTheDocument()

    // 点击普通模板变量芯片应写入剪贴板并弹 toast
    await fireEvent.click(screen.getByRole('button', { name: '{{ title_year }}' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('{{ title_year }}'))
    expect(mocks.toastSuccess).toHaveBeenCalledWith('已复制：{{ title_year }}')

    // 切到「Rich Message」页签后，语法说明切为 Telegram Rich HTML 标签与带 | e 的变量，不展示普通字典键
    await fireEvent.click(screen.getByRole('tab', { name: 'Rich Message' }))
    expect(screen.getByRole('button', { name: '<b>粗体</b>' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '{{ title_year | e }}' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: "'title': ''" })).not.toBeInTheDocument()

    await fireEvent.click(screen.getByRole('button', { name: '<b>粗体</b>' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('<b>粗体</b>'))
    expect(mocks.toastSuccess).toHaveBeenCalledWith('已复制：<b>粗体</b>')
  })

  it('supports markdown-style toolbar formatting, view mode switching, sanitized live preview, and TMDB cover shuffle', async () => {
    mocks.apiPost.mockResolvedValue(VALID_RESULT)

    await renderWithProviders(NotificationTemplateEditorDialog, {
      props: {
        modelValue: true,
        templateType: 'downloadAdded',
        subtitle: '资源下载',
        content: "{'title': '{{ title_year }}', 'text': '站点：{{ site_name }}'}",
        richHtml: '<p>站点</p>',
        richIsGenerated: false,
      },
      global: {
        stubs: {
          VAceEditor: createAceEditorStub(),
          VDialogCloseBtn: true,
        },
      },
    })

    expect(await screen.findByText('语法检测通过')).toBeInTheDocument()

    // 1) 切到「预览」视图：普通模板模式渲染脱敏电影预览，并支持切到剧集预览与手动随机换海报
    await fireEvent.click(screen.getByRole('button', { name: '预览' }))
    expect(screen.queryByTestId('ace-stub')).not.toBeInTheDocument()
    const plainPreview = screen.getByTestId('template-preview-plain')
    expect(plainPreview).toHaveTextContent('示例电影 (2024) 开始下载')
    expect(plainPreview).toHaveTextContent('站点：示例站点')

    // 封面图走代理缓存 URL
    const coverImg = screen.getByAltText('示例电影 (2024)') as HTMLImageElement
    expect(coverImg.getAttribute('src')).toContain('system/cache/image?url=')

    // 切换剧集预览样例
    await fireEvent.click(screen.getByRole('button', { name: '剧集' }))
    expect(screen.getByTestId('template-preview-plain')).toHaveTextContent('示例剧集 (2024) S01E01-E12 开始下载')

    // 点击「从 TMDB 缓存随机换一张海报」应带 randomize_image: true 请求校验接口
    mocks.apiPost.mockClear()
    await fireEvent.click(screen.getByRole('button', { name: '从 TMDB 缓存随机换一张海报' }))
    await waitFor(() =>
      expect(mocks.apiPost).toHaveBeenCalledWith('system/notification/template/validate', {
        template_type: 'downloadAdded',
        plain_template: "{'title': '{{ title_year }}', 'text': '站点：{{ site_name }}'}",
        rich_html: '<p>站点</p>',
        randomize_image: true,
      }),
    )

    // 2) 切到 Rich Message 模式：预览区安全渲染 Rich HTML 并剥离 <script>
    await fireEvent.click(screen.getByRole('tab', { name: 'Rich Message' }))
    await fireEvent.click(screen.getByRole('button', { name: '电影' }))
    const richPreview = screen.getByTestId('template-preview-rich')
    expect(richPreview).toHaveTextContent('示例电影 (2024)')
    expect(richPreview.querySelector('table[bordered][striped][compact]')).not.toBeNull()
    expect(richPreview.querySelector('script')).toBeNull()

    // 3) 切到源码视图并点击 MD 风格工具栏「粗体」「插入表格行」，应向源码插入对应 HTML 结构
    await fireEvent.click(screen.getByRole('button', { name: '源码' }))
    const richEditor = screen.getByTestId('ace-stub') as HTMLTextAreaElement
    await fireEvent.click(screen.getByRole('button', { name: '粗体' }))
    await waitFor(() => expect(richEditor.value).toContain('<b>粗体文本</b>'))

    await fireEvent.click(screen.getByRole('button', { name: '插入表格行' }))
    await waitFor(() => expect(richEditor.value).toContain('<td colspan="3">{{ torrent_title | e }}</td>'))
  })

  it('在资源下载与资源入库场景变量列表中暴露内容变体 variant', async () => {
    const { getNotificationTemplateVariables, getNotificationTemplateVariableLabel } =
      await import('@/utils/notificationTemplatePresets')
    expect(getNotificationTemplateVariables('downloadAdded')).toContain('variant')
    expect(getNotificationTemplateVariables('organizeSuccess')).toContain('variant')
    expect(getNotificationTemplateVariables('subscribeAdded')).not.toContain('variant')
    expect(getNotificationTemplateVariableLabel('variant')).toBe('内容变体')
  })
})
