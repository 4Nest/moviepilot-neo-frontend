import DashboardRender from '@/components/render/DashboardRender.vue'
import FormRender from '@/components/render/FormRender.vue'
import PageRender from '@/components/render/PageRender.vue'
import { fireEvent, screen, waitFor } from '@testing-library/vue'
import { renderWithProviders } from '@tests/support/render'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  apiDelete: vi.fn(),
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  apiPut: vi.fn(),
  closeProgress: vi.fn(),
  openSharedDialog: vi.fn(),
}))

vi.mock('@/api', () => ({
  default: {
    delete: (...args: unknown[]) => mocks.apiDelete(...args),
    get: (...args: unknown[]) => mocks.apiGet(...args),
    post: (...args: unknown[]) => mocks.apiPost(...args),
    put: (...args: unknown[]) => mocks.apiPut(...args),
  },
}))

vi.mock('@/composables/useSharedDialog', () => ({
  openSharedDialog: (...args: unknown[]) => mocks.openSharedDialog(...args),
}))

describe('FormRender & PageRender', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.openSharedDialog.mockReturnValue({
      close: mocks.closeProgress,
      id: 1,
      updateProps: vi.fn(),
    })
  })

  it('keeps static string props intact even when matching model keys, avoids double-nested html, and guards invalid expressions', async () => {
    const model = {
      title: '被模型污染的值',
      dynamicText: '表达式求值结果',
    }

    const { container } = await renderWithProviders(FormRender, {
      props: {
        model,
        config: {
          component: 'div',
          props: {
            'data-static': 'title',
            'data-dynamic': '{{ dynamicText }}',
            'data-broken': '{{ ???invalid_syntax',
            show: '{{ ???broken_show',
          },
          content: [
            {
              component: 'section',
              props: { 'data-testid': 'html-node' },
              html: '<em>富文本内容</em>',
            },
          ],
        },
      },
    })

    const root = container.firstElementChild as HTMLElement
    expect(root.getAttribute('data-static')).toBe('title')
    expect(root.getAttribute('data-dynamic')).toBe('表达式求值结果')

    const htmlNode = screen.getByTestId('html-node')
    expect(htmlNode.tagName).toBe('SECTION')
    expect(htmlNode.querySelector('section')).toBeNull()
    expect(htmlNode.innerHTML).toBe('<em>富文本内容</em>')
  })

  it('hides d-flex nodes cleanly with d-none when show evaluates to false', async () => {
    const { container, rerender } = await renderWithProviders(FormRender, {
      props: {
        model: { mtype: 'tv' },
        config: {
          component: 'div',
          props: {
            class: 'd-flex justify-start ga-2',
            show: "{{ mtype == 'movie' }}",
          },
          text: '电影类型',
        },
      },
    })

    const hiddenRoot = container.firstElementChild as HTMLElement
    expect(hiddenRoot).toHaveClass('d-none')
    expect(hiddenRoot).not.toHaveClass('d-flex')
    expect(hiddenRoot.style.display).toBe('none')

    await rerender({
      model: { mtype: 'movie' },
      config: {
        component: 'div',
        props: {
          class: 'd-flex justify-start ga-2',
          show: "{{ mtype == 'movie' }}",
        },
        text: '电影类型',
      },
    })

    const visibleRoot = container.firstElementChild as HTMLElement
    expect(visibleRoot).toHaveClass('d-flex')
    expect(visibleRoot).not.toHaveClass('d-none')
  })

  it('dispatches PageRender actions by HTTP method (GET/POST/PUT/DELETE) and closes ProgressDialog on unmount', async () => {
    mocks.apiGet.mockResolvedValue({})
    mocks.apiPost.mockResolvedValue({})
    mocks.apiPut.mockResolvedValue({})
    let resolveDelete!: (val: unknown) => void
    mocks.apiDelete.mockImplementation(
      () =>
        new Promise(resolve => {
          resolveDelete = resolve
        }),
    )

    const { unmount } = await renderWithProviders(PageRender, {
      props: {
        config: {
          component: 'div',
          content: [
            {
              component: 'button',
              text: '触发PUT',
              events: { click: { api: 'plugin/item', method: 'put', params: { enabled: true } } },
            },
            {
              component: 'button',
              text: '触发DELETE',
              events: { click: { api: 'plugin/item', method: 'DELETE', params: { id: 9 } } },
            },
          ],
        },
      },
    })

    await fireEvent.click(screen.getByRole('button', { name: '触发PUT' }))
    await waitFor(() => expect(mocks.apiPut).toHaveBeenCalledWith('plugin/item', { enabled: true }))
    expect(mocks.apiPost).not.toHaveBeenCalled()
    expect(mocks.closeProgress).toHaveBeenCalledOnce()

    mocks.closeProgress.mockClear()
    void fireEvent.click(screen.getByRole('button', { name: '触发DELETE' }))
    await waitFor(() => expect(mocks.apiDelete).toHaveBeenCalledWith('plugin/item', { params: { id: 9 } }))
    // 请求尚未结束时卸载组件，应主动关闭共享进度弹窗
    unmount()
    expect(mocks.closeProgress).toHaveBeenCalledOnce()
    resolveDelete({})
  })

  it('renders named slots recursively in PageRender and forwards nested slot actions', async () => {
    mocks.apiPost.mockResolvedValue({})
    const onAction = vi.fn()

    await renderWithProviders(PageRender, {
      props: {
        onAction,
        config: {
          component: 'VCard',
          slots: {
            title: [{ component: 'span', text: '插槽标题' }],
            append: {
              component: 'button',
              text: '插槽动作',
              events: { click: { api: 'plugin/slot-action', method: 'POST', params: { ok: 1 } } },
            },
          },
          content: [{ component: 'div', text: '主体内容' }],
        },
      },
    })

    expect(screen.getByText('插槽标题')).toBeInTheDocument()
    expect(screen.getByText('主体内容')).toBeInTheDocument()

    await fireEvent.click(screen.getByRole('button', { name: '插槽动作' }))
    await waitFor(() => expect(mocks.apiPost).toHaveBeenCalledWith('plugin/slot-action', { ok: 1 }))
    expect(onAction).toHaveBeenCalledOnce()
  })

  it('blocks arbitrary JS execution, prototype escape, unsafe event handlers, and sanitizes XSS in FormRender/PageRender/DashboardRender', async () => {
    const pwned = vi.fn()
    ;(window as unknown as Record<string, unknown>).__xssPwned = pwned
    const model: Record<string, unknown> = {
      enabled: false,
      tags: ['hd', 'hdr'],
      mode: 'movie',
    }

    const { container } = await renderWithProviders(FormRender, {
      props: {
        model,
        config: {
          component: 'div',
          props: {
            'data-eval-safe': "{{ tags.includes('hdr') && mode === 'movie' }}",
            'data-eval-rce': '{{ window.__xssPwned() }}',
            'data-eval-proto': "{{ constructor.constructor('window.__xssPwned()')() }}",
            innerHTML: '<img src=x onerror="window.__xssPwned()">',
          },
          content: [
            {
              component: 'button',
              props: {
                'data-testid': 'safe-assign-btn',
                onClick: '() => { enabled = !enabled }',
              },
              text: '安全切换',
            },
            {
              component: 'button',
              props: {
                'data-testid': 'unsafe-event-btn',
                onClick: '() => window.__xssPwned()',
              },
              text: '危险事件',
            },
            {
              component: 'div',
              props: { 'data-testid': 'form-html' },
              html: '<p style="color: red; background: url(javascript:alert(1))">安全文本</p><script>window.__xssPwned()</script><img src="x" onerror="window.__xssPwned()"><a href="javascript:alert(1)" target="_blank">坏链接</a><a href="https://example.com" target="_blank">好链接</a>',
            },
          ],
        },
      },
    })

    const root = container.firstElementChild as HTMLElement
    expect(root.getAttribute('data-eval-safe')).toBe('true')
    expect(root.getAttribute('data-eval-rce')).toBeNull()
    expect(root.getAttribute('data-eval-proto')).toBeNull()
    expect(root.querySelector(':scope > img')).toBeNull()

    await fireEvent.click(screen.getByTestId('safe-assign-btn'))
    expect(model.enabled).toBe(true)

    await fireEvent.click(screen.getByTestId('unsafe-event-btn'))
    expect(pwned).not.toHaveBeenCalled()

    const formHtml = screen.getByTestId('form-html')
    expect(formHtml.querySelector('script')).toBeNull()
    expect(formHtml.innerHTML).not.toContain('onerror')
    expect(formHtml.innerHTML).not.toContain('javascript:')
    const links = formHtml.querySelectorAll('a')
    expect(links[0].getAttribute('href')).toBeNull()
    expect(links[1].getAttribute('href')).toBe('https://example.com/')
    expect(links[1].getAttribute('rel')).toContain('noopener')
    expect(links[1].getAttribute('rel')).toContain('noreferrer')

    // PageRender 与 DashboardRender 同样必须净化 v-html
    const pageResult = await renderWithProviders(PageRender, {
      props: {
        config: {
          component: 'div',
          props: { 'data-testid': 'page-html' },
          html: '<strong>正常</strong><iframe src="https://evil.test"></iframe><img src="x" onerror="alert(1)">',
        },
      },
    })
    const pageHtml = pageResult.getByTestId('page-html')
    expect(pageHtml.querySelector('iframe')).toBeNull()
    expect(pageHtml.innerHTML).toContain('<strong>正常</strong>')
    expect(pageHtml.innerHTML).not.toContain('onerror')

    const dashResult = await renderWithProviders(DashboardRender, {
      props: {
        config: {
          component: 'div',
          props: { 'data-testid': 'dash-html' },
          html: '<span>仪表盘</span><svg onload="alert(1)"></svg>',
        },
      },
    })
    const dashHtml = dashResult.getByTestId('dash-html')
    expect(dashHtml.querySelector('svg')).toBeNull()
    expect(dashHtml.innerHTML).toContain('<span>仪表盘</span>')

    delete (window as unknown as Record<string, unknown>).__xssPwned
  })

  it('blocks dangerous native tags (case-insensitive), sanitizes all URL/doc attrs, enforces rel on uppercase Target/HREF, and preserves non-event props like one-line', async () => {
    const dangerousTags = [
      'script',
      'SCRIPT',
      'iframe',
      'Iframe',
      'object',
      'embed',
      'svg',
      'style',
      'base',
      'form',
      'meta',
      'link',
      'math',
      'template',
      'applet',
      'portal',
      'noscript',
      'foreignobject',
    ]

    const formResult = await renderWithProviders(FormRender, {
      props: {
        model: { tags: null, url: '' },
        config: {
          component: 'div',
          props: {
            'data-testid': 'defense-root',
            'one-line': 'true',
            onclick: 'alert(1)',
            ONERROR: 'alert(1)',
            srcdoc: '<script>alert(1)</script>',
          },
          content: [
            ...dangerousTags.map(tag => ({
              component: tag,
              props: { src: 'https://evil.test', 'data-danger': tag },
              text: 'evil',
            })),
            {
              component: 'a',
              props: {
                'data-testid': 'upper-link',
                HREF: 'https://example.com/docs',
                Target: '_blank',
                REL: 'opener nofollow',
                'one-line': 'kept',
              },
              text: '安全大写外链',
            },
            {
              component: 'a',
              props: {
                'data-testid': 'bad-proto-link',
                HREF: 'javascript:alert(1)',
                action: 'vbscript:msgbox(1)',
                formaction: '/\\evil.com',
                data: 'data:text/html,<script>alert(1)</script>',
                'xlink:href': 'javascript:alert(2)',
                poster: 'data:image/svg+xml;base64,PHN2Zz4=',
              },
              text: '拦截坏协议',
            },
            {
              component: 'img',
              props: {
                'data-testid': 'safe-img',
                SRC: 'data:image/png;base64,iVBORw0KGgo=',
              },
            },
            {
              component: 'div',
              props: {
                'data-testid': 'short-circuit-hidden-and',
                show: "{{ tags && tags.includes('4k') }}",
              },
              text: '空数组应隐藏',
            },
            {
              component: 'div',
              props: {
                'data-testid': 'short-circuit-hidden-ternary',
                show: "{{ url ? url.startsWith('http') : false }}",
              },
              text: '空链接应隐藏',
            },
          ],
        },
      },
    })

    const root = formResult.getByTestId('defense-root')
    expect(root.getAttribute('one-line')).toBe('true')
    expect(root.getAttribute('onclick')).toBeNull()
    expect(root.getAttribute('onerror')).toBeNull()
    expect(root.getAttribute('srcdoc')).toBeNull()
    expect(root.querySelector('[data-danger]')).toBeNull()
    expect(root.querySelector('script, iframe, object, embed, svg, style, form')).toBeNull()

    const upperLink = formResult.getByTestId('upper-link')
    expect(upperLink.getAttribute('href')).toBe('https://example.com/docs')
    expect(upperLink.getAttribute('target')).toBe('_blank')
    expect(upperLink.getAttribute('one-line')).toBe('kept')
    const relTokens = (upperLink.getAttribute('rel') || '').split(/\s+/)
    expect(relTokens).toContain('noopener')
    expect(relTokens).toContain('noreferrer')
    expect(relTokens).toContain('nofollow')
    expect(relTokens).not.toContain('opener')

    const badLink = formResult.getByTestId('bad-proto-link')
    expect(badLink.getAttribute('href')).toBeNull()
    expect(badLink.getAttribute('action')).toBeNull()
    expect(badLink.getAttribute('formaction')).toBeNull()
    expect(badLink.getAttribute('data')).toBeNull()
    expect(badLink.getAttribute('xlink:href')).toBeNull()
    expect(badLink.getAttribute('poster')).toBeNull()

    const safeImg = formResult.getByTestId('safe-img')
    expect(safeImg.getAttribute('src')).toBe('data:image/png;base64,iVBORw0KGgo=')

    // 短路求值在空值时返回 falsy 且不抛错，不会被误 fallback 成可见
    expect(formResult.getByTestId('short-circuit-hidden-and')).toHaveClass('d-none')
    expect(formResult.getByTestId('short-circuit-hidden-ternary')).toHaveClass('d-none')

    // PageRender 同样拦截危险标签、净化 URL、放行 one-line 并补齐大写 Target 的 rel
    const pageResult = await renderWithProviders(PageRender, {
      props: {
        config: {
          component: 'div',
          props: { 'data-testid': 'page-defense' },
          content: [
            { component: 'IFRAME', props: { src: 'https://evil.test' } },
            { component: 'script', text: 'alert(1)' },
            {
              component: 'a',
              props: {
                'data-testid': 'page-upper-link',
                HREF: 'https://example.com/page',
                Target: '_blank',
                REL: 'opener',
                'one-line': 'yes',
                src: 'javascript:alert(1)',
                srcdoc: '<p>bad</p>',
                onclick: 'alert(1)',
              },
              text: '页面外链',
            },
          ],
        },
      },
    })
    const pageDefense = pageResult.getByTestId('page-defense')
    expect(pageDefense.querySelector('iframe, script')).toBeNull()
    const pageLink = pageResult.getByTestId('page-upper-link')
    expect(pageLink.getAttribute('one-line')).toBe('yes')
    expect(pageLink.getAttribute('src')).toBeNull()
    expect(pageLink.getAttribute('srcdoc')).toBeNull()
    expect(pageLink.getAttribute('onclick')).toBeNull()
    expect(pageLink.getAttribute('rel')).toBe('noopener noreferrer')

    // DashboardRender 同样拦截危险标签、净化 URL 与放行 one-line
    const dashResult = await renderWithProviders(DashboardRender, {
      props: {
        config: {
          component: 'div',
          props: { 'data-testid': 'dash-defense' },
          content: [
            { component: 'Svg', props: { onload: 'alert(1)' } },
            { component: 'object', props: { data: 'javascript:alert(1)' } },
            {
              component: 'a',
              props: {
                'data-testid': 'dash-upper-link',
                HREF: 'https://example.com/dash',
                Target: '_blank',
                REL: 'opener',
                'one-line': 'ok',
                poster: 'javascript:alert(1)',
              },
              text: '仪表盘外链',
            },
          ],
        },
      },
    })
    const dashDefense = dashResult.getByTestId('dash-defense')
    expect(dashDefense.querySelector('svg, object')).toBeNull()
    const dashLink = dashResult.getByTestId('dash-upper-link')
    expect(dashLink.getAttribute('one-line')).toBe('ok')
    expect(dashLink.getAttribute('poster')).toBeNull()
    expect(dashLink.getAttribute('rel')).toBe('noopener noreferrer')
  })
})
