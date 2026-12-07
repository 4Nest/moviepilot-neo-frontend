import WordsView from '@/views/system/WordsView.vue'
import { screen, waitFor } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { renderWithProviders } from '@tests/support/render'
import { defineComponent } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  confirm: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  aceSetMode: vi.fn(),
  aceSetPadding: vi.fn(),
  aceSetScrollMargin: vi.fn(),
}))

vi.mock('@/api', () => ({
  default: {
    get: mocks.apiGet,
    post: mocks.apiPost,
  },
}))

vi.mock('@/composables/useConfirm', () => ({
  useConfirm: () => mocks.confirm,
}))

vi.mock('vue-toastification', () => ({
  useToast: () => ({
    error: mocks.toastError,
    success: mocks.toastSuccess,
  }),
}))

const AceEditorStub = defineComponent({
  name: 'VAceEditor',
  props: {
    lang: { type: String, default: 'text' },
    options: { type: Object, default: () => ({}) },
    value: { type: String, default: '' },
  },
  emits: ['init', 'update:value'],
  mounted() {
    this.$emit('init', {
      session: { setMode: mocks.aceSetMode },
      renderer: { setPadding: mocks.aceSetPadding, setScrollMargin: mocks.aceSetScrollMargin },
    })
  },
  template: `
    <div
      data-testid="words-ace-editor"
      :data-lang="lang"
      :data-show-gutter="String(Boolean(options.showGutter))"
      :data-show-line-numbers="String(Boolean(options.showLineNumbers))"
      :data-value="value"
    />
  `,
})

async function renderWordsView() {
  return renderWithProviders(WordsView, {
    global: {
      stubs: {
        VAceEditor: AceEditorStub,
      },
    },
  })
}

describe('WordsView editor preferences', () => {
  beforeEach(() => {
    mocks.apiGet.mockResolvedValue({ data: { value: ['alpha', 'beta'] } })
    mocks.apiPost.mockResolvedValue({ success: true })
    mocks.aceSetMode.mockClear()
    mocks.aceSetPadding.mockClear()
    mocks.aceSetScrollMargin.mockClear()
  })

  it('keeps line numbers disabled when no preference is stored', async () => {
    await renderWordsView()

    const editor = await screen.findByTestId('words-ace-editor')
    const switchControl = screen.getByRole('checkbox', { name: '行号' })

    expect(switchControl).not.toBeChecked()
    expect(editor).toHaveAttribute('data-show-gutter', 'false')
    expect(editor).toHaveAttribute('data-show-line-numbers', 'false')
    expect(editor).toHaveAttribute('data-lang', 'word_list')
    expect(screen.getByRole('checkbox', { name: '语法高亮' })).not.toBeChecked()
    expect(mocks.aceSetMode).toHaveBeenCalledWith({ path: 'ace/mode/word_list', syntax: false })
    expect(localStorage.getItem('MP_WORDS_SHOW_LINE_NUMBERS')).toBeNull()
    expect(localStorage.getItem('MP_WORDS_SYNTAX_HIGHLIGHTING')).toBeNull()
  })

  it('restores the enabled preference from local storage', async () => {
    localStorage.setItem('MP_WORDS_SHOW_LINE_NUMBERS', 'true')

    await renderWordsView()

    const editor = await screen.findByTestId('words-ace-editor')

    expect(screen.getByRole('checkbox', { name: '行号' })).toBeChecked()
    expect(editor).toHaveAttribute('data-show-gutter', 'true')
    expect(editor).toHaveAttribute('data-show-line-numbers', 'true')
  })

  it('treats an unrecognized stored preference as disabled', async () => {
    localStorage.setItem('MP_WORDS_SHOW_LINE_NUMBERS', 'enabled')

    await renderWordsView()

    const editor = await screen.findByTestId('words-ace-editor')

    expect(screen.getByRole('checkbox', { name: '行号' })).not.toBeChecked()
    expect(editor).toHaveAttribute('data-show-gutter', 'false')
    expect(editor).toHaveAttribute('data-show-line-numbers', 'false')
  })

  it('restores the syntax highlighting preference from local storage', async () => {
    localStorage.setItem('MP_WORDS_SYNTAX_HIGHLIGHTING', 'true')

    await renderWordsView()

    const editor = await screen.findByTestId('words-ace-editor')

    expect(screen.getByRole('checkbox', { name: '语法高亮' })).toBeChecked()
    expect(mocks.aceSetMode).toHaveBeenCalledWith({ path: 'ace/mode/word_list', syntax: true })
    expect(editor).toHaveAttribute('data-lang', 'word_list')
  })

  it('updates Ace options and persists the preference without changing content', async () => {
    const user = userEvent.setup()
    await renderWordsView()

    const editor = await screen.findByTestId('words-ace-editor')
    await waitFor(() => expect(editor).toHaveAttribute('data-value', 'alpha\nbeta'))

    await user.click(screen.getByRole('checkbox', { name: '行号' }))

    await waitFor(() => {
      expect(editor).toHaveAttribute('data-show-gutter', 'true')
      expect(editor).toHaveAttribute('data-show-line-numbers', 'true')
      expect(localStorage.getItem('MP_WORDS_SHOW_LINE_NUMBERS')).toBe('true')
    })
    expect(editor).toHaveAttribute('data-value', 'alpha\nbeta')
    expect(mocks.apiPost).not.toHaveBeenCalled()

    await user.click(screen.getByRole('checkbox', { name: '行号' }))

    await waitFor(() => {
      expect(editor).toHaveAttribute('data-show-gutter', 'false')
      expect(editor).toHaveAttribute('data-show-line-numbers', 'false')
      expect(localStorage.getItem('MP_WORDS_SHOW_LINE_NUMBERS')).toBe('false')
    })
  })

  it('switches word list syntax highlighting and persists the preference without changing content', async () => {
    const user = userEvent.setup()
    await renderWordsView()

    const editor = await screen.findByTestId('words-ace-editor')
    await waitFor(() => expect(editor).toHaveAttribute('data-value', 'alpha\nbeta'))

    await user.click(screen.getByRole('checkbox', { name: '语法高亮' }))

    await waitFor(() => {
      expect(mocks.aceSetMode).toHaveBeenLastCalledWith({ path: 'ace/mode/word_list', syntax: true })
      expect(localStorage.getItem('MP_WORDS_SYNTAX_HIGHLIGHTING')).toBe('true')
    })
    expect(editor).toHaveAttribute('data-value', 'alpha\nbeta')
    expect(mocks.apiPost).not.toHaveBeenCalled()

    await user.click(screen.getByRole('checkbox', { name: '语法高亮' }))

    await waitFor(() => {
      expect(mocks.aceSetMode).toHaveBeenLastCalledWith({ path: 'ace/mode/word_list', syntax: false })
      expect(localStorage.getItem('MP_WORDS_SYNTAX_HIGHLIGHTING')).toBe('false')
    })
  })

  it('shows the switch only for custom identifiers', async () => {
    const user = userEvent.setup()
    await renderWordsView()
    await screen.findByTestId('words-ace-editor')

    const releaseGroupButtons = screen.getAllByRole('button', { name: /自定义制作组\/字幕组/ })
    await user.click(releaseGroupButtons[0])

    expect(screen.queryByRole('checkbox', { name: '行号' })).not.toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: '语法高亮' })).not.toBeInTheDocument()
    expect(screen.queryByTestId('words-ace-editor')).not.toBeInTheDocument()
    expect(mocks.apiPost).not.toHaveBeenCalled()
  })

  it('loads, edits, resets, and saves ContentVariantRules under the content variants section', async () => {
    mocks.apiGet.mockImplementation(async (endpoint: string) => {
      if (endpoint === 'system/setting/ContentVariantRules') {
        return { data: { value: ['万事屋 => House'] } }
      }
      if (endpoint === 'system/words/sync/status') return { data: { sources: [] } }
      if (endpoint === 'system/words/synced') return { data: {} }
      return { data: { value: [] } }
    })
    const user = userEvent.setup()
    await renderWordsView()

    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledWith('system/setting/ContentVariantRules'))

    await user.click(screen.getAllByRole('button', { name: /内容变体识别词/ })[0])

    const textarea = screen.getByPlaceholderText('每行一条，支持 正则 => 标签（如：万事屋 => House）')
    expect(textarea).toHaveValue('万事屋 => House')
    expect(screen.queryByTestId('words-ace-editor')).not.toBeInTheDocument()

    await user.clear(textarea)
    await user.type(textarea, '万事屋 => House{enter}加更特辑 => Plus')
    expect(screen.getAllByText('有未保存修改').length).toBeGreaterThanOrEqual(1)

    await user.click(screen.getByRole('button', { name: '重置' }))
    expect(textarea).toHaveValue('万事屋 => House')

    await user.type(textarea, '{enter}彩蛋花絮 => Extra')
    await user.click(screen.getByRole('button', { name: '保存更改' }))

    await waitFor(() =>
      expect(mocks.apiPost).toHaveBeenCalledWith('system/setting/ContentVariantRules', [
        '万事屋 => House',
        '彩蛋花絮 => Extra',
      ]),
    )
    expect(mocks.toastSuccess).toHaveBeenCalledWith('内容变体识别词保存成功')

    // 保存失败时给出错误提示且不丢失用户输入
    mocks.apiPost.mockResolvedValueOnce({ success: false })
    await user.type(textarea, '{enter}未保存项 => Preview')
    await user.click(screen.getByRole('button', { name: '保存更改' }))
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('内容变体识别词保存失败！'))
  })
})

describe('WordsView remote source removal', () => {
  const removedUrl = 'https://example.com/removed'
  const keptUrl = 'https://example.com/kept'
  let savedSources: Array<{ url: string; enabled: boolean; interval_days: number; tables: string[] }>

  beforeEach(() => {
    savedSources = [{ url: removedUrl, enabled: true, interval_days: 7, tables: ['identifiers'] }]
    mocks.confirm.mockReset().mockResolvedValue(true)
    mocks.toastError.mockClear()
    mocks.toastSuccess.mockClear()
    mocks.apiGet.mockImplementation(async (endpoint: string) => {
      if (endpoint === 'system/words/sync/status') return { data: { sources: savedSources } }
      if (endpoint === 'system/words/synced') {
        return {
          data: {
            identifiers: savedSources.map(source => ({
              source: source.url,
              lines: [source.url === removedUrl ? 'Old => Old Result' : 'Other => Other Result'],
            })),
          },
        }
      }
      return { data: { value: ['Local => Local Result'] } }
    })
    mocks.apiPost.mockImplementation(async (_endpoint: string, payload: typeof savedSources) => {
      savedSources = payload
      return { success: true }
    })
  })

  it('removes the last source and its displayed words while preserving the local editor', async () => {
    const user = userEvent.setup()
    await renderWordsView()
    await screen.findByText('Old => Old Result')
    await user.click(screen.getAllByRole('button', { name: /远程同步/ })[0])
    await user.click(screen.getByRole('button', { name: '删除' }))

    await screen.findByText('尚未配置同步源,点击上方按钮添加')
    expect(mocks.confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        content: `确认删除远程同步源「${removedUrl}」及其已同步词条？`,
      }),
    )
    expect(mocks.apiPost).toHaveBeenCalledWith('system/setting/WordsSyncSources', [])
    expect(mocks.toastSuccess).toHaveBeenCalledWith('同步源已删除')
    await user.click(screen.getAllByRole('button', { name: /自定义识别词/ })[0])

    expect(screen.queryByText('Old => Old Result')).not.toBeInTheDocument()
    expect(screen.getByTestId('words-ace-editor')).toHaveAttribute('data-value', 'Local => Local Result')
  })

  it('keeps another source and its remote words after deleting one source', async () => {
    savedSources.push({ url: keptUrl, enabled: true, interval_days: 7, tables: ['identifiers'] })
    const user = userEvent.setup()
    await renderWordsView()
    await screen.findByText('Old => Old Result')
    await user.click(screen.getAllByRole('button', { name: /远程同步/ })[0])
    await user.click(screen.getAllByRole('button', { name: '删除' })[0])
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith('同步源已删除'))
    expect(screen.getByDisplayValue(keptUrl)).toBeInTheDocument()
    await user.click(screen.getAllByRole('button', { name: /自定义识别词/ })[0])

    expect(screen.queryByText('Old => Old Result')).not.toBeInTheDocument()
    expect(screen.getByText('Other => Other Result')).toBeInTheDocument()
  })

  it.each(['response', 'exception'])('restores the source and avoids a success toast on %s failure', async failure => {
    if (failure === 'exception') mocks.apiPost.mockRejectedValue(new Error('保存失败'))
    else mocks.apiPost.mockResolvedValue({ success: false, message: '保存失败' })
    const user = userEvent.setup()
    await renderWordsView()
    await screen.findByText('Old => Old Result')
    await user.click(screen.getAllByRole('button', { name: /远程同步/ })[0])
    await user.click(screen.getByRole('button', { name: '删除' }))

    await screen.findByDisplayValue(removedUrl)
    expect(mocks.toastError).toHaveBeenCalled()
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
    await user.click(screen.getAllByRole('button', { name: /自定义识别词/ })[0])
    expect(screen.getByText('Old => Old Result')).toBeInTheDocument()
  })

  it('cancels removing a non-empty remote source when confirmation is declined, and skips runSync if saving fails', async () => {
    mocks.confirm.mockResolvedValueOnce(false)
    const user = userEvent.setup()
    await renderWordsView()
    await screen.findByText('Old => Old Result')
    await user.click(screen.getAllByRole('button', { name: /远程同步/ })[0])
    await user.click(screen.getByRole('button', { name: '删除' }))

    expect(mocks.confirm).toHaveBeenCalledOnce()
    expect(mocks.apiPost).not.toHaveBeenCalled()
    expect(screen.getByDisplayValue(removedUrl)).toBeInTheDocument()

    // 单卡「立即同步」若保存同步源失败，不应继续调用 system/words/sync
    mocks.apiPost.mockResolvedValueOnce({ success: false, message: '配置无效' })
    await user.click(screen.getByRole('button', { name: '立即同步' }))
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('配置无效'))
    expect(mocks.apiPost).toHaveBeenCalledTimes(1)
    expect(mocks.apiPost).not.toHaveBeenCalledWith('system/words/sync', null, expect.anything())
  })

  it('hides redundant sidebar switch hint, uses selectable tiles for sync tables, and toggles remote hint details', async () => {
    const user = userEvent.setup()
    const { container } = await renderWordsView()
    await screen.findByText('Old => Old Result')

    expect(screen.queryByText('点击左侧项目切换编辑')).not.toBeInTheDocument()

    await user.click(screen.getAllByRole('button', { name: /远程同步/ })[0])

    const tiles = container.querySelectorAll('.mp-selectable-tile')
    expect(tiles).toHaveLength(4)
    expect(tiles[0]).toHaveClass('is-selected')
    expect(tiles[1]).not.toHaveClass('is-selected')

    expect(screen.getByText('仓库需含 Words/ 目录（4 个同名 .txt 词表）')).toBeInTheDocument()
    expect(screen.queryByText(/CustomIdentifiers\.txt/)).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /仓库需含 Words\/ 目录/ }))
    expect(screen.getByText(/CustomIdentifiers\.txt/)).toBeInTheDocument()
  })

  it('trims source URLs and saves before running sync-all so edited sources are persisted first', async () => {
    const postSequence: Array<[string, unknown]> = []
    mocks.apiPost.mockImplementation(async (endpoint: string, payload: unknown) => {
      postSequence.push([endpoint, payload])
      if (endpoint === 'system/setting/WordsSyncSources') {
        savedSources = payload as typeof savedSources
        return { success: true }
      }
      if (endpoint === 'system/words/sync') {
        return { success: true, message: '同步完成' }
      }
      return { success: true }
    })

    const user = userEvent.setup()
    await renderWordsView()
    await screen.findByText('Old => Old Result')
    await user.click(screen.getAllByRole('button', { name: /远程同步/ })[0])

    const urlInput = screen.getByDisplayValue(removedUrl)
    await user.clear(urlInput)
    await user.type(urlInput, '  https://example.com/trimmed  ')

    await user.click(screen.getByRole('button', { name: /全部同步/ }))

    await waitFor(() =>
      expect(postSequence.map(([endpoint]) => endpoint)).toEqual([
        'system/setting/WordsSyncSources',
        'system/words/sync',
      ]),
    )
    expect(postSequence[0][1]).toEqual([expect.objectContaining({ url: 'https://example.com/trimmed' })])
    expect(screen.getByDisplayValue('https://example.com/trimmed')).toBeInTheDocument()
  })
})
