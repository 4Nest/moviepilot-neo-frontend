import type { Ace } from 'ace-builds'
import { describe, expect, it, vi } from 'vitest'
import {
  applyAceFormatAction,
  applyPreviewSelectionFormat,
  insertAceSnippet,
  sanitizeTelegramRichHtmlForPreview,
  transformTemplateSelection,
} from '@/utils/notificationTemplateEditorActions'

describe('notificationTemplateEditorActions', () => {
  it('wraps selected text, toggles existing tags off, and inserts highlighted placeholders on empty selection', () => {
    // 1) 选中普通文本套用粗体，光标停留在内部文本上
    const wrapped = transformTemplateSelection('<p>站点名称</p>', 3, 7, 'bold')
    expect(wrapped).toEqual({
      nextText: '<p><b>站点名称</b></p>',
      selectionStart: 6,
      selectionEnd: 10,
    })

    // 2) 选区停在 <b>...</b> 内部时再次点击粗体 -> 智能撤销包裹
    const unwrappedInner = transformTemplateSelection(
      wrapped.nextText,
      wrapped.selectionStart,
      wrapped.selectionEnd,
      'bold',
    )
    expect(unwrappedInner).toEqual({
      nextText: '<p>站点名称</p>',
      selectionStart: 3,
      selectionEnd: 7,
    })

    // 3) 选区本身包含 <code>...</code> -> 智能撤销包裹
    const unwrappedOuter = transformTemplateSelection('质量：<code>4K HDR</code>', 3, 22, 'code')
    expect(unwrappedOuter).toEqual({
      nextText: '质量：4K HDR',
      selectionStart: 3,
      selectionEnd: 9,
    })

    // 4) 空选区点击剧透遮罩 -> 插入占位并选中占位词
    const emptySpoiler = transformTemplateSelection('<p></p>', 3, 3, 'spoiler')
    expect(emptySpoiler).toEqual({
      nextText: '<p><tg-spoiler>剧透内容</tg-spoiler></p>',
      selectionStart: 15,
      selectionEnd: 19,
    })
  })

  it('handles link wrapping for plain text, URLs, and unwrapping existing anchors', () => {
    const wrappedText = transformTemplateSelection('{{ torrent_title | e }}', 0, 23, 'link')
    expect(wrappedText.nextText).toBe('<a href="{{ page_url | e }}">{{ torrent_title | e }}</a>')

    const wrappedUrl = transformTemplateSelection('https://example.com/sample/movie', 0, 32, 'link')
    expect(wrappedUrl.nextText).toBe('<a href="https://example.com/sample/movie">查看详情</a>')
    expect(wrappedUrl.nextText.slice(wrappedUrl.selectionStart, wrappedUrl.selectionEnd)).toBe('查看详情')

    const unwrapped = transformTemplateSelection(wrappedUrl.nextText, 0, wrappedUrl.nextText.length, 'link')
    expect(unwrapped.nextText).toBe('查看详情')
  })

  it('inserts rich block structures and plain template snippets cleanly', () => {
    const row = transformTemplateSelection('</table>', 0, 0, 'tableRow')
    expect(row.nextText).toBe('  <tr><td>字段</td><td colspan="3">{{ torrent_title | e }}</td></tr>\n</table>')

    const rowWithSelection = transformTemplateSelection('{{ description | e }}', 0, 21, 'tableRow')
    expect(rowWithSelection.nextText).toBe('  <tr><td>字段</td><td colspan="3">{{ description | e }}</td></tr>')

    const details = transformTemplateSelection('详细报错', 0, 4, 'details')
    expect(details.nextText).toBe('<details><summary>展开详情</summary><p>详细报错</p></details>')

    const plainIf = transformTemplateSelection('站点：{{ site_name }}', 0, 18, 'plainIf')
    expect(plainIf.nextText).toBe('{% if site_name %}站点：{{ site_name }}{% endif %}')

    const plainTitle = transformTemplateSelection('{{ title_year }}', 0, 16, 'plainTitle')
    expect(plainTitle.nextText).toBe("'title': '{{ title_year }}'")
  })

  it('applies diff-based Ace replacement and snippet insertion while preserving selection', () => {
    let buffer = '<p>开始下载</p>'
    const setSelectionRange = vi.fn()
    const focus = vi.fn()
    const replaceSpy = vi.fn((range: { start: { column: number }; end: { column: number } }, text: string) => {
      buffer = `${buffer.slice(0, range.start.column)}${text}${buffer.slice(range.end.column)}`
    })

    const fakeEditor = {
      getSelectionRange: () => ({
        start: { row: 0, column: 3 },
        end: { row: 0, column: 7 },
        clone() {
          return { start: { ...this.start }, end: { ...this.end } }
        },
      }),
      getSession: () => ({
        getValue: () => buffer,
        getDocument: () => ({
          positionToIndex: (pos: { column: number }) => pos.column,
          indexToPosition: (index: number) => ({ row: 0, column: index }),
        }),
        replace: replaceSpy,
      }),
      getSelection: () => ({ setSelectionRange }),
      focus,
    } as unknown as Ace.Editor

    expect(applyAceFormatAction(fakeEditor, 'bold')).toBe(true)
    expect(buffer).toBe('<p><b>开始下载</b></p>')
    expect(replaceSpy).toHaveBeenCalledTimes(1)
    expect(setSelectionRange).toHaveBeenCalledWith({ start: { row: 0, column: 6 }, end: { row: 0, column: 10 } }, false)
    expect(focus).toHaveBeenCalled()

    expect(insertAceSnippet(fakeEditor, '{{ site_name | e }}')).toBe(true)
    expect(buffer).toContain('{{ site_name | e }}')
  })

  it('applies preview selection back onto Rich source for unique literals and sample variables', () => {
    const source = [
      '<p><b>📥 {{ title_year | e }}</b> · 开始下载</p>',
      '<table bordered striped compact>',
      '  <tr><td>站点</td><td>{{ site_name | e }}</td></tr>',
      '</table>',
    ].join('\n')

    // 1) 唯一字面文本直接包裹
    const literalRes = applyPreviewSelectionFormat(source, '开始下载', 'italic')
    expect(literalRes.applied).toBe(true)
    expect(literalRes.nextText).toContain('· <i>开始下载</i></p>')

    // 2) 预览中选中脱敏样例变量值「示例站点」自动定位到 {{ site_name | e }}
    const varRes = applyPreviewSelectionFormat(source, '示例站点', 'bold')
    expect(varRes.applied).toBe(true)
    expect(varRes.nextText).toContain('<td><b>{{ site_name | e }}</b></td>')

    // 3) 重复出现片段返回 ambiguous，避免误改
    const dupSource = '<p>站点</p><p>站点</p>'
    expect(applyPreviewSelectionFormat(dupSource, '站点', 'bold')).toEqual({
      applied: false,
      nextText: dupSource,
      reason: 'ambiguous',
    })

    // 4) 非行内块级动作在预览选区下返回 unsupported
    expect(applyPreviewSelectionFormat(source, '开始下载', 'table')).toEqual({
      applied: false,
      nextText: source,
      reason: 'unsupported',
    })
  })

  it('sanitizes Telegram Rich HTML for preview while preserving safe table/link/spoiler markup and stripping XSS', () => {
    const dirtyHtml = [
      '<p onclick="alert(1)"><b>📥 示例电影 (2024)</b></p>',
      '<table bordered striped compact data-evil="1">',
      '  <tr><td>站点</td><td colspan="3"><code>示例站点</code></td></tr>',
      '</table>',
      '<a href="https://example.com/sample/movie" onmouseover="evil()">安全链接</a>',
      '<a href="java\tscript:alert(1)">恶意链接</a>',
      '<details open><summary>详情</summary><tg-spoiler>剧透</tg-spoiler></details>',
      '<script>window.__xss = true</script>',
      '<img src="x" onerror="alert(2)">',
      '<div class="custom">普通包裹文本</div>',
    ].join('')

    const safeHtml = sanitizeTelegramRichHtmlForPreview(dirtyHtml)

    expect(safeHtml).toContain('<p><b>📥 示例电影 (2024)</b></p>')
    expect(safeHtml).toContain('<table bordered="" striped="" compact="">')
    expect(safeHtml).toContain('<td colspan="3"><code>示例站点</code></td>')
    expect(safeHtml).toContain(
      '<a href="https://example.com/sample/movie" target="_blank" rel="noopener noreferrer">安全链接</a>',
    )
    expect(safeHtml).toContain('<a>恶意链接</a>')
    expect(safeHtml).toContain('<details open=""><summary>详情</summary><tg-spoiler>剧透</tg-spoiler></details>')
    expect(safeHtml).toContain('普通包裹文本')
    expect(safeHtml).not.toContain('<script')
    expect(safeHtml).not.toContain('onclick')
    expect(safeHtml).not.toContain('onmouseover')
    expect(safeHtml).not.toContain('onerror')
    expect(safeHtml).not.toContain('javascript:')
    expect(safeHtml).not.toContain('data-evil')
  })
})
