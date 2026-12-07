import RenameFormatEditor from '@/components/form/RenameFormatEditor.vue'
import {
  evalCondition,
  evalExpr,
  exprBody,
  parseFormat,
  renderFormatPreview,
  replaceTokenField,
  serializeTokens,
  setTokenExpr,
} from '@/components/form/renameFormatTokens'
import { renderWithProviders } from '@tests/support/render'
import { fireEvent, screen, within } from '@testing-library/vue'
import { defineComponent, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'

vi.mock('vue3-ace-editor', async () => {
  const { defineComponent, h } = await import('vue')
  return {
    VAceEditor: defineComponent({
      name: 'VAceEditor',
      props: {
        value: { type: String, default: '' },
      },
      emits: ['update:value'],
      setup(props, { emit }) {
        return () =>
          h('textarea', {
            'data-testid': 'ace-editor',
            value: props.value,
            onInput: (event: Event) => emit('update:value', (event.target as HTMLTextAreaElement).value),
          })
      },
    }),
  }
})

describe('rename format token parser', () => {
  it('round-trips the default movie format', () => {
    const fmt =
      '{{title}}{% if year %} ({{year}}){% endif %}{% if tmdbid %} {tmdb-{{tmdbid}}}{% endif %}/{{title}}{% if year %} ({{year}}){% endif %}{% if tmdbid %} {tmdb-{{tmdbid}}}{% endif %}{% if videoFormat %} - {{videoFormat}}{% endif %}{% if part %}-{{part}}{% endif %}{{fileExt}}'
    expect(serializeTokens(parseFormat(fmt))).toBe(fmt)
  })

  it('round-trips the default tv format', () => {
    const fmt =
      '{{title}}{% if year %} ({{year}}){% endif %}{% if tmdbid %} {tmdb-{{tmdbid}}}{% endif %}/Season {{(season|string).zfill(2)}}/{{title}} - {{season_episode}}{% if videoFormat %} - {{videoFormat}}{% endif %}{% if variant %} [{{variant}}]{% endif %}{% if part %}-{{part}}{% endif %}{{fileExt}}'
    expect(serializeTokens(parseFormat(fmt))).toBe(fmt)
  })

  it('round-trips the multi-version library and 0day collector presets', () => {
    const presets = [
      '{{title}}{% if year %} ({{year}}){% endif %}{% if tmdbid %} {tmdb-{{tmdbid}}}{% endif %}/{{title}}{% if year %} ({{year}}){% endif %}{% if tmdbid %} {tmdb-{{tmdbid}}}{% endif %}{% if videoFormat %} - [{{videoFormat}}]{% endif %}{% if part %}-{{part}}{% endif %}{{fileExt}}',
      '{{title}}{% if year %} ({{year}}){% endif %}{% if tmdbid %} {tmdb-{{tmdbid}}}{% endif %}/Season {{(season|string).zfill(2)}}/{{title}} - {{season_episode}}{% if videoFormat %} - [{{videoFormat}}]{% endif %}{% if variant %} [{{variant}}]{% endif %}{% if part %}-{{part}}{% endif %}{{fileExt}}',
      '{{title}}{% if year %} ({{year}}){% endif %}{% if tmdbid %} {tmdb-{{tmdbid}}}{% endif %}/{{title}}{% if year %} ({{year}}){% endif %}{% if tmdbid %} {tmdb-{{tmdbid}}}{% endif %}{% if videoFormat or webSource or resourceType or videoCodec or videoBit or effect or audioCodec or customization or releaseGroup %} - {% endif %}{% if videoFormat %}[{{videoFormat}}]{% endif %}{% if webSource %}.{{webSource|replace(" ", ".")}}{% endif %}{% if resourceType %}.{{resourceType|replace(" ", ".")}}{% endif %}{% if videoCodec %}.{{videoCodec|replace(" ", ".")}}{% endif %}{% if videoBit %}.{{videoBit}}{% endif %}{% if effect %}.{{effect|replace(" ", ".")}}{% endif %}{% if audioCodec %}.{{audioCodec|replace(" ", ".")}}{% endif %}{% if customization %}.{{customization}}{% endif %}{% if releaseGroup %}-{{releaseGroup}}{% endif %}{% if part %}-{{part}}{% endif %}{{fileExt}}',
      '{{title}}{% if year %} ({{year}}){% endif %}{% if tmdbid %} {tmdb-{{tmdbid}}}{% endif %}/Season {{(season|string).zfill(2)}}/{{title}} - {{season_episode}}{% if videoFormat or variant or webSource or resourceType or videoCodec or videoBit or effect or audioCodec or customization or releaseGroup %} - {% endif %}{% if videoFormat %}[{{videoFormat}}]{% endif %}{% if videoFormat and variant %} {% endif %}{% if variant %}[{{variant}}]{% endif %}{% if webSource %}.{{webSource|replace(" ", ".")}}{% endif %}{% if resourceType %}.{{resourceType|replace(" ", ".")}}{% endif %}{% if videoCodec %}.{{videoCodec|replace(" ", ".")}}{% endif %}{% if videoBit %}.{{videoBit}}{% endif %}{% if effect %}.{{effect|replace(" ", ".")}}{% endif %}{% if audioCodec %}.{{audioCodec|replace(" ", ".")}}{% endif %}{% if customization %}.{{customization}}{% endif %}{% if releaseGroup %}-{{releaseGroup}}{% endif %}{% if part %}-{{part}}{% endif %}{{fileExt}}',
    ]
    for (const fmt of presets) {
      expect(serializeTokens(parseFormat(fmt))).toBe(fmt)
    }
  })

  it('parses mixed text, fields and optional blocks', () => {
    const tokens = parseFormat('{{title}} - {% if year %}({{year}}){% endif %}.mkv')
    expect(tokens).toEqual([
      { type: 'field', value: 'title', expr: undefined, cond: undefined },
      { type: 'text', value: ' - ', expr: undefined, cond: undefined },
      { type: 'text', value: '(', expr: undefined, cond: 'year' },
      { type: 'field', value: 'year', expr: undefined, cond: 'year' },
      { type: 'text', value: ')', expr: undefined, cond: 'year' },
      { type: 'text', value: '.mkv', expr: undefined, cond: undefined },
    ])
  })

  it('appending and removing tokens keeps serialization stable', () => {
    const tokens = parseFormat('{{title}}')
    tokens.push({ type: 'text', value: ' - ' })
    tokens.push({ type: 'field', value: 'videoFormat' })
    expect(serializeTokens(tokens)).toBe('{{title}} - {{videoFormat}}')
    tokens.splice(1, 1)
    expect(serializeTokens(tokens)).toBe('{{title}}{{videoFormat}}')
  })
})

describe('expression support', () => {
  it('parses filter expressions as field tokens with expr preserved', () => {
    const fmt = '{{title}}/{% if season %}Season {{(season|string).zfill(2)}}/{% endif %}{{fileExt}}'
    const tokens = parseFormat(fmt)
    const exprToken = tokens.find(token => token.expr)
    expect(exprToken).toBeDefined()
    expect(exprToken?.value).toBe('season')
    expect(exprToken?.cond).toBe('season')
    expect(serializeTokens(tokens)).toBe(fmt)
  })

  it('evaluates root variables and common filters for preview', () => {
    const data = {
      season: '1',
      title: 'test',
      title_year: '庆余年 (2019)',
      audioCodec: 'DTS-HD MA',
      videoFormat: '2160p',
      videoBit: '10bit',
      part: '',
    }
    expect(evalExpr('{{(season|string).zfill(2)}}', data)).toBe('01')
    expect(evalExpr('{{season|zfill(3)}}', data)).toBe('001')
    expect(evalExpr('{{title|upper}}', data)).toBe('TEST')
    expect(evalExpr('{{title|lower}}', data)).toBe('test')
    expect(evalExpr('{{missing|default("x")}}', data)).toBe('x')
    expect(evalExpr('{{audioCodec|replace(" ", ".")}}', data)).toBe('DTS-HD.MA')
    // 复杂表达式：format、引号内含括号的 replace、多参 default、含花括号的 default
    expect(evalExpr('{{"%02d"|format(season|int)}}', data)).toBe('01')
    expect(evalExpr('{{title_year|replace(" (2019)", "")}}', data)).toBe('庆余年')
    expect(evalExpr('{{part|default("Main", true)}}', data)).toBe('Main')
    expect(evalExpr('{{part|default("{none}")}}', data)).toBe('{none}')
    // 复合条件求值
    expect(evalCondition('videoFormat and videoBit', data)).toBe(true)
    expect(evalCondition('not part', data)).toBe(true)
    expect(evalCondition('part or videoBit', data)).toBe(true)
    expect(evalCondition('part and videoBit', data)).toBe(false)
  })

  it('round-trips and previews nested if, elif/else, printf format, and braced literals cleanly', () => {
    const data = {
      title: '庆余年',
      season: '1',
      season_episode: 'S01E01',
      videoFormat: '2160p',
      videoBit: '10bit',
      part: '',
      fileExt: '.mkv',
    }
    const nestedFmt =
      '{{title}}{% if videoFormat %} - {{videoFormat}}{% if videoBit %}.{{videoBit}}{% endif %}{% endif %}{{fileExt}}'
    expect(serializeTokens(parseFormat(nestedFmt))).toBe(nestedFmt)
    expect(renderFormatPreview(nestedFmt, data)).toBe('庆余年 - 2160p.10bit.mkv')
    expect(renderFormatPreview(nestedFmt, { ...data, videoFormat: '' })).toBe('庆余年.mkv')

    const branchFmt =
      '{{title}}{% if part %}-{{part}}{% elif videoBit %}-{{videoBit}}{% else %}-STD{% endif %}{{fileExt}}'
    expect(serializeTokens(parseFormat(branchFmt))).toBe(branchFmt)
    expect(renderFormatPreview(branchFmt, data)).toBe('庆余年-10bit.mkv')
    expect(renderFormatPreview(branchFmt, { ...data, videoBit: '' })).toBe('庆余年-STD.mkv')

    const printfFmt = '{{title}}/Season {{"%02d"|format(season|int)}}/{{title}} - {{season_episode}}{{fileExt}}'
    const printfTokens = parseFormat(printfFmt)
    const printfExprToken = printfTokens.find(token => token.expr)
    expect(printfExprToken?.value).toBe('season')
    expect(serializeTokens(printfTokens)).toBe(printfFmt)
    expect(renderFormatPreview(printfFmt, data)).toBe('庆余年/Season 01/庆余年 - S01E01.mkv')

    const bracedDefaultFmt = '{{title}}-{{part|default("{none}")}}{{fileExt}}'
    const bracedTokens = parseFormat(bracedDefaultFmt)
    expect(bracedTokens.find(token => token.expr)?.value).toBe('part')
    expect(serializeTokens(bracedTokens)).toBe(bracedDefaultFmt)
    expect(renderFormatPreview(bracedDefaultFmt, data)).toBe('庆余年-{none}.mkv')
  })
})

describe('token editing', () => {
  it('replaces a field and carries its optional block condition along', () => {
    const tokens = parseFormat('{{title}}{% if year %} ({{year}}){% endif %}')
    replaceTokenField(tokens, 2, 'part')
    expect(serializeTokens(tokens)).toBe('{{title}}{% if part %} ({{part}}){% endif %}')
  })

  it('keeps an unrelated condition when replacing a field', () => {
    const tokens = parseFormat('{% if episode %} - {{episode}}{{episode_title}}{% endif %}')
    replaceTokenField(tokens, 2, 'part')
    expect(serializeTokens(tokens)).toBe('{% if episode %} - {{episode}}{{part}}{% endif %}')
  })

  it('renames the variable inside an expression when replacing a field', () => {
    const tokens = parseFormat('{{(season|string).zfill(2)}}')
    replaceTokenField(tokens, 0, 'episode')
    expect(serializeTokens(tokens)).toBe('{{(episode|string).zfill(2)}}')
  })

  it('edits an expression and falls back to a plain field when cleared', () => {
    const [token] = parseFormat('{{season}}')
    setTokenExpr(token, '(season|string).zfill(3)')
    expect(serializeTokens([token])).toBe('{{(season|string).zfill(3)}}')
    expect(exprBody(token)).toBe('(season|string).zfill(3)')
    setTokenExpr(token, '')
    expect(token.expr).toBeUndefined()
    expect(serializeTokens([token])).toBe('{{season}}')
  })
})

describe('RenameFormatEditor', () => {
  it('opens an editor when a text token is clicked and saves the edit', async () => {
    localStorage.setItem('MP_RENAME_FORMAT_MODE', 'simple')
    const { emitted, container } = await renderWithProviders(RenameFormatEditor, {
      props: { modelValue: '{{title}} - {{year}}', mediaType: 'movie' },
    })

    // 快捷文本区也有 ␣-␣，限定在字段流区域内查找
    const tokenArea = container.querySelector<HTMLElement>('.rename-format-editor__token-area')!
    await fireEvent.click(within(tokenArea).getByText('␣-␣'))
    const input = await screen.findByLabelText('文本')
    await fireEvent.update(input, ' / ')

    const updates = emitted()['update:modelValue'] as string[][]
    expect(updates.at(-1)?.[0]).toBe('{{title}} / {{year}}')
  })
})

describe('RenameFormatEditor layout', () => {
  it('frames optional blocks and splits the preview into folders', async () => {
    localStorage.setItem('MP_RENAME_FORMAT_MODE', 'simple')
    const { container } = await renderWithProviders(RenameFormatEditor, {
      props: { modelValue: '{{title}}{% if year %} ({{year}}){% endif %}/{{title}}{{fileExt}}', mediaType: 'movie' },
    })

    const groups = container.querySelectorAll('.rename-format-editor__cond-group')
    expect(groups).toHaveLength(1)
    expect(within(groups[0] as HTMLElement).getByText('有年份时')).toBeTruthy()
    expect(container.querySelectorAll('.rename-format-editor__token--separator')).toHaveLength(1)
    expect(container.querySelectorAll('.rename-format-editor__level-row')).toHaveLength(2)

    const segments = [...container.querySelectorAll('.rename-format-editor__preview-segment')].map(el =>
      el.textContent?.trim(),
    )
    expect(segments).toEqual(['流浪地球 (2019)', '流浪地球.mkv'])
  })

  it('splits multi-directory tv formats into distinct directory and filename tracks', async () => {
    localStorage.setItem('MP_RENAME_FORMAT_MODE', 'simple')
    const { container } = await renderWithProviders(RenameFormatEditor, {
      props: {
        modelValue:
          '{{title}}{% if year %} ({{year}}){% endif %}/Season {{season}}/{{title}} - {{season_episode}}{{fileExt}}',
        mediaType: 'tv',
      },
    })

    const levelBadges = [...container.querySelectorAll('.rename-format-editor__level-badge')].map(el =>
      el.textContent?.trim(),
    )
    expect(levelBadges).toEqual(['目录 1', '目录 2', '文件名'])
    expect(container.querySelectorAll('.rename-format-editor__token--separator')).toHaveLength(2)
  })

  it('inserts a quick text token with one click', async () => {
    localStorage.setItem('MP_RENAME_FORMAT_MODE', 'simple')
    const { emitted, container } = await renderWithProviders(RenameFormatEditor, {
      props: { modelValue: '{{title}}', mediaType: 'movie' },
    })

    const palette = container.querySelector<HTMLElement>('.rename-format-editor__palette')!
    await fireEvent.click(within(palette).getByText('␣-␣'))

    const updates = emitted()['update:modelValue'] as string[][]
    expect(updates.at(-1)?.[0]).toBe('{{title}} - ')
  })

  it('maps en_title to localized label and applies preset templates', async () => {
    localStorage.setItem('MP_RENAME_FORMAT_MODE', 'simple')
    const { emitted, container } = await renderWithProviders(RenameFormatEditor, {
      props: { modelValue: '{{title}}{% if en_title %}.{{en_title}}{% endif %}{{fileExt}}', mediaType: 'movie' },
    })

    const tokenArea = container.querySelector<HTMLElement>('.rename-format-editor__token-area')!
    expect(within(tokenArea).getByText('英文标题')).toBeTruthy()

    await fireEvent.click(screen.getByText('预设模板'))
    await fireEvent.click(await screen.findByText('媒体库推荐'))

    const updates = emitted()['update:modelValue'] as string[][]
    expect(updates.at(-1)?.[0]).toContain('{tmdb-{{tmdbid}}}')
    expect(updates.at(-1)?.[0]).toContain('[{{videoFormat}}]')
  })

  it('applies neo minimal default and 0day collector presets for tv with clean previews', async () => {
    localStorage.setItem('MP_RENAME_FORMAT_MODE', 'simple')
    const { emitted, container, rerender } = await renderWithProviders(RenameFormatEditor, {
      props: { modelValue: '{{title}}{{fileExt}}', mediaType: 'tv' },
    })

    await fireEvent.click(screen.getByText('预设模板'))
    await fireEvent.click(await screen.findByText('精简标准'))

    const updates = emitted()['update:modelValue'] as string[][]
    const standardTv = updates.at(-1)?.[0]
    expect(standardTv).toContain('{tmdb-{{tmdbid}}}')
    expect(standardTv).toContain('Season {{(season|string).zfill(2)}}')
    expect(standardTv).toContain('{% if variant %} [{{variant}}]{% endif %}')

    await rerender({ modelValue: standardTv, mediaType: 'tv' })
    const preview = container.querySelector<HTMLElement>('[data-testid="rename-preview"]')!
    expect(preview.textContent).toContain('庆余年 (2019) {tmdb-84958}')
    expect(preview.textContent).toContain('Season 01')
    expect(preview.textContent).toContain('庆余年 - S01E01 - 2160p.mkv')

    await fireEvent.click(screen.getByText('预设模板'))
    await fireEvent.click(await screen.findByText('完整规格版'))
    const collectorTv = (emitted()['update:modelValue'] as string[][]).at(-1)?.[0]
    expect(collectorTv).toContain('[{{videoFormat}}]')
    expect(collectorTv).toContain('{{audioCodec|replace(" ", ".")}}')
    await rerender({ modelValue: collectorTv, mediaType: 'tv' })
    expect(preview.textContent).toContain('庆余年 - S01E01 - [2160p].iQIYI.WEB-DL.H265.10bit.DV.DTS-HD.MA-ADWeb.mkv')
  })

  it('inserts fields from the compact variable popover', async () => {
    localStorage.setItem('MP_RENAME_FORMAT_MODE', 'simple')
    const { emitted } = await renderWithProviders(RenameFormatEditor, {
      props: { modelValue: '{{title}}', mediaType: 'movie' },
    })

    await fireEvent.click(screen.getByText('插入变量'))
    const resolutionBtn = await screen.findByRole('button', { name: '分辨率' })
    await fireEvent.click(resolutionBtn)

    const updates = emitted()['update:modelValue'] as string[][]
    expect(updates.at(-1)?.[0]).toBe('{{title}}{{videoFormat}}')
  })

  it('inserts variant field with description and keeps preview clean for regular episodes', async () => {
    localStorage.setItem('MP_RENAME_FORMAT_MODE', 'simple')
    const { emitted, container } = await renderWithProviders(RenameFormatEditor, {
      props: {
        modelValue: '{{title}} - {{season_episode}}{% if variant %}-{{variant}}{% endif %}{{fileExt}}',
        mediaType: 'tv',
      },
    })

    const tokenArea = container.querySelector<HTMLElement>('.rename-format-editor__token-area')!
    expect(within(tokenArea).getByText('内容变体')).toBeTruthy()
    expect(within(tokenArea).getByText('有内容变体时')).toBeTruthy()
    // 正片示例 variant 为空，实时预览不产生多余连接符
    const preview = container.querySelector<HTMLElement>('[data-testid="rename-preview"]')!
    expect(preview.textContent).toContain('庆余年 - S01E01.mkv')
    expect(preview.textContent).not.toContain('S01E01-.mkv')

    await fireEvent.click(screen.getByText('插入变量'))
    const variantBtn = await screen.findByRole('button', { name: '内容变体' })
    expect(variantBtn).toHaveAttribute('aria-description', '正片为空，加更/纯享等用于区分防覆盖')
    await fireEvent.click(variantBtn)

    const updates = emitted()['update:modelValue'] as string[][]
    expect(updates.at(-1)?.[0]).toBe(
      '{{title}} - {{season_episode}}{% if variant %}-{{variant}}{% endif %}{{fileExt}}{{variant}}',
    )
  })

  it('preserves raw Jinja2 syntax verbatim in advanced mode without watch(tokens) overwriting or evaporating empty blocks', async () => {
    localStorage.setItem('MP_RENAME_FORMAT_MODE', 'advanced')
    const wrapper = defineComponent({
      components: { RenameFormatEditor },
      setup() {
        const value = ref('{{title}}{{fileExt}}')
        return { value }
      },
      template: '<RenameFormatEditor v-model="value" media-type="tv" />',
    })
    const { container } = await renderWithProviders(wrapper)

    const ace = screen.getByTestId('ace-editor') as HTMLTextAreaElement
    const samples = [
      '{{ title }}{{fileExt}}',
      '{{title}}{% if year %}{% endif %}{{fileExt}}',
      '{{title}}{%if year%}({{year}}){%endif%}{{fileExt}}',
    ]
    for (const raw of samples) {
      await fireEvent.update(ace, raw)
      expect(ace.value).toBe(raw)
    }

    // 进阶模式下实时预览即时反映最新源码（不泄露控制语句）
    const preview = container.querySelector<HTMLElement>('[data-testid="rename-preview"]')!
    expect(preview.textContent).toContain('庆余年(2019).mkv')

    // 切回简易模式时同步积木但不篡改原值
    await fireEvent.click(screen.getByRole('tab', { name: '简易' }))
    expect(container.querySelector('.rename-format-editor__token-area')).toBeTruthy()
    await fireEvent.click(screen.getByRole('tab', { name: '进阶' }))
    expect((screen.getByTestId('ace-editor') as HTMLTextAreaElement).value).toBe(
      '{{title}}{%if year%}({{year}}){%endif%}{{fileExt}}',
    )
  })

  it('optimizes collector preset for spaced webSource and missing videoFormat across movie and tv', async () => {
    localStorage.setItem('MP_RENAME_FORMAT_MODE', 'simple')
    const { emitted } = await renderWithProviders(RenameFormatEditor, {
      props: { modelValue: '{{title}}{{fileExt}}', mediaType: 'movie' },
    })

    await fireEvent.click(screen.getByText('预设模板'))
    await fireEvent.click(await screen.findByText('完整规格版'))
    const movieCollector = (emitted()['update:modelValue'] as string[][]).at(-1)?.[0] as string
    expect(movieCollector).toContain('{{webSource|replace(" ", ".")}}')
    expect(serializeTokens(parseFormat(movieCollector))).toBe(movieCollector)

    // 电影有分辨率 + 含空格平台
    expect(
      renderFormatPreview(movieCollector, {
        title: '流浪地球',
        year: '2019',
        tmdbid: '535167',
        videoFormat: '2160p',
        webSource: 'Apple TV+',
        resourceType: 'WEB-DL',
        videoCodec: 'H265',
        videoBit: '10bit',
        releaseGroup: 'ADWeb',
        fileExt: '.mkv',
      }),
    ).toBe(
      '流浪地球 (2019) {tmdb-535167}/流浪地球 (2019) {tmdb-535167} - [2160p].Apple.TV+.WEB-DL.H265.10bit-ADWeb.mkv',
    )

    // 电影缺分辨率时仍保留 " - " 且规整前导 "." / "-"（无 " - ." / " - -"），全空规格不产生尾随 " - "
    expect(
      renderFormatPreview(movieCollector, {
        title: '流浪地球',
        year: '2019',
        tmdbid: '535167',
        videoFormat: '',
        resourceType: 'BluRay',
        videoCodec: 'x265',
        videoBit: '10bit',
        releaseGroup: 'ADWeb',
        fileExt: '.mkv',
      }),
    ).toBe('流浪地球 (2019) {tmdb-535167}/流浪地球 (2019) {tmdb-535167} - BluRay.x265.10bit-ADWeb.mkv')
    expect(
      renderFormatPreview(movieCollector, {
        title: '流浪地球',
        year: '2019',
        tmdbid: '535167',
        videoFormat: '',
        releaseGroup: 'ADWeb',
        fileExt: '.mkv',
      }),
    ).toBe('流浪地球 (2019) {tmdb-535167}/流浪地球 (2019) {tmdb-535167} - ADWeb.mkv')
    expect(
      renderFormatPreview(movieCollector, {
        title: '流浪地球',
        year: '2019',
        tmdbid: '535167',
        fileExt: '.mkv',
      }),
    ).toBe('流浪地球 (2019) {tmdb-535167}/流浪地球 (2019) {tmdb-535167}.mkv')

    // 剧集缺分辨率（含 variant、无 variant 有平台、仅制作组）均无 " - ." / " - -" 畸形连接符
    const { emitted: tvEmitted } = await renderWithProviders(RenameFormatEditor, {
      props: { modelValue: '{{title}}{{fileExt}}', mediaType: 'tv' },
    })
    const presetButtons = screen.getAllByText('预设模板')
    await fireEvent.click(presetButtons[presetButtons.length - 1])
    const collectorMenuItems = await screen.findAllByText('完整规格版')
    await fireEvent.click(collectorMenuItems[collectorMenuItems.length - 1])
    const tvCollector = (tvEmitted()['update:modelValue'] as string[][]).at(-1)?.[0] as string
    expect(tvCollector).toContain('{{webSource|replace(" ", ".")}}')
    expect(serializeTokens(parseFormat(tvCollector))).toBe(tvCollector)
    expect(
      renderFormatPreview(tvCollector, {
        title: '大侦探',
        year: '2016',
        tmdbid: '71546',
        season: '10',
        season_episode: 'S10E01',
        videoFormat: '',
        variant: 'Plus',
        webSource: 'Discovery Channel',
        resourceType: 'WEB-DL',
        videoCodec: 'H265',
        videoBit: '10bit',
        releaseGroup: 'ADWeb',
        fileExt: '.mkv',
      }),
    ).toBe(
      '大侦探 (2016) {tmdb-71546}/Season 10/大侦探 - S10E01 - [Plus].Discovery.Channel.WEB-DL.H265.10bit-ADWeb.mkv',
    )
    expect(
      renderFormatPreview(tvCollector, {
        title: '庆余年',
        year: '2019',
        tmdbid: '84958',
        season: '1',
        season_episode: 'S01E01',
        videoFormat: '',
        variant: '',
        webSource: 'MGTV',
        resourceType: 'WEB-DL',
        videoCodec: 'H265',
        releaseGroup: 'ADWeb',
        fileExt: '.mkv',
      }),
    ).toBe('庆余年 (2019) {tmdb-84958}/Season 01/庆余年 - S01E01 - MGTV.WEB-DL.H265-ADWeb.mkv')
    expect(
      renderFormatPreview(tvCollector, {
        title: '庆余年',
        year: '2019',
        tmdbid: '84958',
        season: '1',
        season_episode: 'S01E01',
        videoFormat: '',
        variant: '',
        releaseGroup: 'ADWeb',
        fileExt: '.mkv',
      }),
    ).toBe('庆余年 (2019) {tmdb-84958}/Season 01/庆余年 - S01E01 - ADWeb.mkv')
  })

  it('moves optional condition block together on drag-drop and avoids splitting target condition blocks', async () => {
    localStorage.setItem('MP_RENAME_FORMAT_MODE', 'simple')
    const { emitted, container } = await renderWithProviders(RenameFormatEditor, {
      props: {
        modelValue:
          '{{title}}{% if videoCodec %}.{{videoCodec}}{% endif %}{% if videoBit %}.{{videoBit}}{% endif %}{% if effect %}.{{effect}}{% endif %}{{fileExt}}',
        mediaType: 'tv',
      },
    })

    const tokenArea = container.querySelector<HTMLElement>('.rename-format-editor__token-area')!
    const titleToken = within(tokenArea).getByText('标题').closest('.rename-format-editor__token') as HTMLElement
    const videoBitToken = within(tokenArea).getByText('位深').closest('.rename-format-editor__token') as HTMLElement

    // 拖拽条件块内的「位深」到「标题」前，应整组移动 {% if videoBit %}.{{videoBit}}{% endif %}，不遗留孤立点号导致双点号
    await fireEvent.dragStart(videoBitToken)
    await fireEvent.drop(titleToken)

    const afterMoveBit = (emitted()['update:modelValue'] as string[][]).at(-1)?.[0] as string
    expect(afterMoveBit).toBe(
      '{% if videoBit %}.{{videoBit}}{% endif %}{{title}}{% if videoCodec %}.{{videoCodec}}{% endif %}{% if effect %}.{{effect}}{% endif %}{{fileExt}}',
    )
    expect(afterMoveBit).not.toContain('{% if videoBit %}.{% endif %}')

    // 将顶层「标题」拖入条件块内部（videoCodec 上），应吸附到目标块外侧，绝不把 {% if videoCodec %} 拆成两块
    const latestTitle = within(tokenArea).getByText('标题').closest('.rename-format-editor__token') as HTMLElement
    const codecToken = within(tokenArea).getByText('视频编码').closest('.rename-format-editor__token') as HTMLElement
    await fireEvent.dragStart(latestTitle)
    await fireEvent.drop(codecToken)

    const afterDropIntoCond = (emitted()['update:modelValue'] as string[][]).at(-1)?.[0] as string
    expect(afterDropIntoCond).toBe(
      '{% if videoBit %}.{{videoBit}}{% endif %}{% if videoCodec %}.{{videoCodec}}{% endif %}{{title}}{% if effect %}.{{effect}}{% endif %}{{fileExt}}',
    )
  })

  it('lists episode_date in tv palette, closes token editor on mediaType change, and preserves double spaces in preview', async () => {
    localStorage.setItem('MP_RENAME_FORMAT_MODE', 'simple')
    const { container, rerender } = await renderWithProviders(RenameFormatEditor, {
      props: { modelValue: '{{title}}  {{year}}{{fileExt}}', mediaType: 'tv' },
    })

    // 预览不静默吞掉模板中的双空格
    const previewSegment = container.querySelector<HTMLElement>('.rename-format-editor__preview-segment')!
    expect(previewSegment.textContent).toContain('庆余年  2019.mkv')

    // 剧集变量插入面板包含「播出日期」(episode_date)
    await fireEvent.click(screen.getByText('插入变量'))
    expect(await screen.findByRole('button', { name: '播出日期' })).toBeInTheDocument()

    // 打开某个 token 的编辑态，切换 mediaType 后应自动重置编辑状态
    const tokenArea = container.querySelector<HTMLElement>('.rename-format-editor__token-area')!
    const titleToken = within(tokenArea).getByText('标题').closest('.rename-format-editor__token') as HTMLElement
    await fireEvent.click(titleToken)
    expect(titleToken).toHaveClass('is-editing')

    await rerender({ modelValue: '{{title}}{{fileExt}}', mediaType: 'movie' })
    const movieTitleToken = within(tokenArea).getByText('标题').closest('.rename-format-editor__token') as HTMLElement
    expect(movieTitleToken).not.toHaveClass('is-editing')
  })
})
