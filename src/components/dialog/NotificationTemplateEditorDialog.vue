<script setup lang="ts">
import type { Ace } from 'ace-builds'
import { useDisplay } from 'vuetify'
import { useToast } from 'vue-toastification'
import api, { getApiErrorMessage } from '@/api'
import type { ApiResponse } from '@/api/types'
import { useI18n } from '@/composables/useChineseText'
import { configureAceEditorPadding } from '@/utils/aceEditor'
import { getDisplayImageUrl } from '@/utils/imageUtils'
import {
  applyAceFormatAction,
  applyPreviewSelectionFormat,
  insertAceSnippet,
  PLAIN_TOOLBAR_ACTIONS,
  RICH_TOOLBAR_ACTIONS,
  sanitizeTelegramRichHtmlForPreview,
  transformTemplateSelection,
  type TemplateFormatActionId,
  type TemplateToolbarAction,
} from '@/utils/notificationTemplateEditorActions'
import {
  getNotificationTemplateVariableLabel,
  getNotificationTemplateVariables,
  PLAIN_TEMPLATE_SYNTAX_ITEMS,
  TELEGRAM_RICH_HTML_TAGS,
} from '@/utils/notificationTemplatePresets'

export interface NotificationTemplateSavePayload {
  plainTemplate: string
  richHtml: string
}

type TemplateModeTab = 'plain' | 'rich'
type TestMediaKind = 'movie' | 'tv'
type EditorViewMode = 'source' | 'split' | 'preview'
type ValidationState = 'idle' | 'validating' | 'valid' | 'invalid' | 'unavailable'

interface TemplateValidationError {
  line: number
  column?: number
  message: string
  severity: 'error'
}

interface TemplateValidationWarning {
  target: TemplateModeTab
  line: number
  column?: number
  message: string
  severity: 'warning'
}

interface TemplatePreviewSample {
  sample_label: string
  image: string
  plain_title: string
  plain_text: string
  rich_html: string
}

interface TemplateValidationResponseData {
  valid: boolean
  plain_errors: TemplateValidationError[]
  rich_errors: TemplateValidationError[]
  warnings: TemplateValidationWarning[]
  previews?: Partial<Record<TestMediaKind, Partial<TemplatePreviewSample>>>
}

interface TemplateDiagnosticItem {
  target: TemplateModeTab
  line: number
  column?: number
  message: string
  severity: 'error' | 'warning'
}

interface PendingCursorTarget {
  target: TemplateModeTab
  line: number
  column?: number
}

const VALIDATION_DEBOUNCE_MS = 350

function createEmptyPreviewSample(kind: TestMediaKind): TemplatePreviewSample {
  return {
    sample_label: kind === 'tv' ? '示例剧集 (2024)' : '示例电影 (2024)',
    image: '',
    plain_title: '',
    plain_text: '',
    rich_html: '',
  }
}

const { t } = useI18n()
const display = useDisplay()
const $toast = useToast()

const props = withDefaults(
  defineProps<{
    content?: string
    editorTheme?: string
    modelValue?: boolean
    richHtml?: string
    richIsGenerated?: boolean
    saving?: boolean
    subtitle?: string
    templateType?: string
  }>(),
  {
    content: '{}',
    editorTheme: 'monokai',
    modelValue: true,
    richHtml: '',
    richIsGenerated: false,
    saving: false,
    subtitle: '',
    templateType: '',
  },
)

const emit = defineEmits<{
  (event: 'close'): void
  (event: 'save', payload: NotificationTemplateSavePayload): void
  (event: 'update:content', value: string): void
  (event: 'update:modelValue', value: boolean): void
  (event: 'update:richHtml', value: string): void
}>()

const visible = computed({
  get: () => props.modelValue,
  set: value => {
    emit('update:modelValue', value)
    if (!value) emit('close')
  },
})

const activeTab = ref<TemplateModeTab>('plain')
const viewMode = ref<EditorViewMode>(display.mdAndUp.value ? 'split' : 'source')
const previewMediaKind = ref<TestMediaKind>('movie')
const editablePlain = ref(props.content)
const editableRich = ref(props.richHtml)
const isGeneratedRich = ref(props.richIsGenerated)
const plainChangedSinceTranspile = ref(false)
const transpilingRich = ref(false)
const shufflingImage = ref(false)
const showSyntaxHelp = ref(false)
const copiedHelpSnippet = ref<string | null>(null)
const testingMediaKind = ref<TestMediaKind | null>(null)
const validationState = ref<ValidationState>('idle')
const plainErrors = ref<TemplateValidationError[]>([])
const richErrors = ref<TemplateValidationError[]>([])
const validationWarnings = ref<TemplateValidationWarning[]>([])
const previewSamples = ref<Record<TestMediaKind, TemplatePreviewSample>>({
  movie: createEmptyPreviewSample('movie'),
  tv: createEmptyPreviewSample('tv'),
})
const previewImageFailed = ref(false)
const previewSelectionText = ref('')
const lastInteractionPane = ref<'source' | 'preview'>('source')
const previewContentRef = ref<HTMLElement | null>(null)

function normalizeLineEndings(text: string): string {
  return text.replace(/\r\n?/g, '\n')
}

let syncingPlainFromCode = false
let syncingRichFromCode = false
let generatedRichBaseline = props.richIsGenerated ? normalizeLineEndings(props.richHtml) : ''
let aceEditorInstance: Ace.Editor | null = null
let aceEditorTab: TemplateModeTab | null = null
let pendingCursorTarget: PendingCursorTarget | null = null
let validationTimer: ReturnType<typeof setTimeout> | null = null
let copiedResetTimer: ReturnType<typeof setTimeout> | null = null
let validationRequestId = 0

const editorOptions = {
  displayIndentGuides: true,
  fontSize: 14,
  highlightActiveLine: true,
  scrollPastEnd: 0.2,
  showPrintMargin: false,
  tabSize: 2,
}

const isDesktop = computed(() => display.mdAndUp.value)
const effectiveViewMode = computed<EditorViewMode>(() => {
  if (!isDesktop.value && viewMode.value === 'split') return 'source'
  return viewMode.value
})
const showSourcePane = computed(() => effectiveViewMode.value !== 'preview')
const showPreviewPane = computed(() => effectiveViewMode.value !== 'source')
const dialogMaxWidth = computed(() => (effectiveViewMode.value === 'split' ? '84rem' : '60rem'))

const templateVariables = computed(() => getNotificationTemplateVariables(props.templateType))
const variableMenuItems = computed(() =>
  templateVariables.value.map(variable => ({
    name: variable,
    label: getNotificationTemplateVariableLabel(variable),
    snippet: activeTab.value === 'plain' ? `{{ ${variable} }}` : `{{ ${variable} | e }}`,
  })),
)

const richInlineActions = computed(() => RICH_TOOLBAR_ACTIONS.filter(item => item.group === 'inline'))
const richBlockActions = computed(() => RICH_TOOLBAR_ACTIONS.filter(item => item.group === 'block'))

const currentHelpSummary = computed(() =>
  activeTab.value === 'plain'
    ? t('setting.notification.templatePlainHelpSummary')
    : t('setting.notification.templateRichHelpSummary'),
)
const currentHelpSyntaxLabel = computed(() =>
  activeTab.value === 'plain'
    ? t('setting.notification.templatePlainHelpSyntax')
    : t('setting.notification.templateRichHelpTags'),
)
const currentHelpSyntaxItems = computed(() =>
  activeTab.value === 'plain' ? PLAIN_TEMPLATE_SYNTAX_ITEMS : TELEGRAM_RICH_HTML_TAGS,
)
const currentHelpVariableItems = computed(() => variableMenuItems.value.map(item => item.snippet))

const hasCustomRichTemplate = computed(() => !isGeneratedRich.value && editableRich.value.trim().length > 0)
const hasPlainErrors = computed(() => plainErrors.value.length > 0)
const hasRichErrors = computed(() => richErrors.value.length > 0)
const currentTabHasErrors = computed(() => (activeTab.value === 'plain' ? hasPlainErrors.value : hasRichErrors.value))

const activePreviewSample = computed(() => previewSamples.value[previewMediaKind.value])
const previewImageUrl = computed(() => {
  const raw = activePreviewSample.value.image.trim()
  if (!raw) return ''
  return getDisplayImageUrl(raw, true)
})
const showPreviewImage = computed(() => Boolean(previewImageUrl.value) && !previewImageFailed.value)
const sanitizedPreviewRichHtml = computed(() => sanitizeTelegramRichHtmlForPreview(activePreviewSample.value.rich_html))
const hasPreviewContent = computed(() => {
  if (activeTab.value === 'rich') {
    return sanitizedPreviewRichHtml.value.length > 0
  }
  return Boolean(activePreviewSample.value.plain_title.trim() || activePreviewSample.value.plain_text.trim())
})
const previewClockText = computed(() => {
  const now = new Date()
  const hours = String(now.getHours()).padStart(2, '0')
  const minutes = String(now.getMinutes()).padStart(2, '0')
  return `${hours}:${minutes}`
})

const isBusy = computed(() => props.saving || transpilingRich.value)

// 存在普通模板错误，或自定义/已编辑 Rich 模板存在错误时禁止保存。
const isSaveBlocked = computed(() => hasPlainErrors.value || (!isGeneratedRich.value && hasRichErrors.value))

// 普通模式测试受 plain_errors 约束；Rich 模式测试受 plain_errors 与 rich_errors 约束。
const isTestBlocked = computed(() =>
  activeTab.value === 'plain' ? hasPlainErrors.value : hasPlainErrors.value || hasRichErrors.value,
)

// 汇总全部错误（当前编辑中的 Tab 错误排前，方便直接定位）。
const allErrors = computed<TemplateDiagnosticItem[]>(() => {
  const plainItems: TemplateDiagnosticItem[] = plainErrors.value.map(item => ({
    ...item,
    target: 'plain',
  }))
  const richItems: TemplateDiagnosticItem[] = richErrors.value.map(item => ({
    ...item,
    target: 'rich',
  }))
  return activeTab.value === 'rich' ? [...richItems, ...plainItems] : [...plainItems, ...richItems]
})

const sortedWarnings = computed<TemplateDiagnosticItem[]>(() => {
  const current = validationWarnings.value.filter(item => item.target === activeTab.value)
  const other = validationWarnings.value.filter(item => item.target !== activeTab.value)
  return [...current, ...other]
})

const primaryError = computed<TemplateDiagnosticItem | null>(() => allErrors.value[0] ?? null)
const primaryWarning = computed<TemplateDiagnosticItem | null>(() => sortedWarnings.value[0] ?? null)

function getTabLabel(target: TemplateModeTab) {
  return target === 'plain' ? t('setting.notification.templateModePlain') : t('setting.notification.templateModeRich')
}

function formatDiagnosticText(item: TemplateDiagnosticItem) {
  return t('setting.notification.templateValidationLocation', {
    tab: getTabLabel(item.target),
    line: Math.max(1, item.line || 1),
    message: item.message,
  })
}

const primaryErrorText = computed(() => (primaryError.value ? formatDiagnosticText(primaryError.value) : ''))
const primaryWarningText = computed(() => (primaryWarning.value ? formatDiagnosticText(primaryWarning.value) : ''))

function getActionTooltip(action: TemplateToolbarAction): string {
  return action.shortcut ? `${action.label}（${action.shortcut}）` : action.label
}

function clearValidationTimer() {
  if (validationTimer !== null) {
    clearTimeout(validationTimer)
    validationTimer = null
  }
}

function clearCopiedResetTimer() {
  if (copiedResetTimer !== null) {
    clearTimeout(copiedResetTimer)
    copiedResetTimer = null
  }
}

// 兼容安全上下文与局域网 HTTP 环境的一键复制。
async function copyHelpSnippet(snippet: string) {
  let copied = false
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(snippet)
      copied = true
    }
  } catch {
    copied = false
  }

  if (!copied && typeof document !== 'undefined') {
    const textarea = document.createElement('textarea')
    textarea.value = snippet
    textarea.setAttribute('readonly', '')
    textarea.style.position = 'fixed'
    textarea.style.opacity = '0'
    document.body.appendChild(textarea)
    textarea.select()
    try {
      copied = document.execCommand('copy')
    } catch {
      copied = false
    } finally {
      document.body.removeChild(textarea)
    }
  }

  if (copied) {
    copiedHelpSnippet.value = snippet
    clearCopiedResetTimer()
    copiedResetTimer = setTimeout(() => {
      copiedHelpSnippet.value = null
      copiedResetTimer = null
    }, 1400)
    $toast.success(t('setting.notification.templateHelpCopied', { snippet }))
  } else {
    $toast.error(t('setting.notification.templateHelpCopyFailed'))
  }
}

function resizeAceEditor() {
  nextTick(() => {
    aceEditorInstance?.resize?.()
  })
}

function applyCursorTarget(editor: Ace.Editor, line: number, column?: number) {
  const safeLine = Math.max(1, Number.isFinite(line) ? Math.floor(line) : 1)
  const safeColumn = Math.max(0, (column && Number.isFinite(column) ? Math.floor(column) : 1) - 1)
  editor.gotoLine(safeLine, safeColumn, true)
  editor.focus?.()
}

// 将当前激活 Tab 的错误与告警同步到 Ace 行号标注。
function syncEditorAnnotations() {
  if (!aceEditorInstance || aceEditorTab !== activeTab.value) return
  const session = aceEditorInstance.getSession?.()
  if (!session?.setAnnotations) return

  const currentTab = activeTab.value
  const tabErrors = currentTab === 'plain' ? plainErrors.value : richErrors.value
  const tabWarnings = validationWarnings.value.filter(item => item.target === currentTab)

  const annotations: Ace.Annotation[] = [
    ...tabErrors.map(item => ({
      row: Math.max(0, (item.line || 1) - 1),
      column: Math.max(0, (item.column || 1) - 1),
      text: item.message,
      type: item.severity,
    })),
    ...tabWarnings.map(item => ({
      row: Math.max(0, (item.line || 1) - 1),
      column: Math.max(0, (item.column || 1) - 1),
      text: item.message,
      type: item.severity,
    })),
  ]
  session.setAnnotations(annotations)
}

function bindRichEditorShortcuts(editor: Ace.Editor) {
  if (!editor.commands?.addCommand) return
  const bindings: Array<{ name: string; win: string; mac: string; actionId: TemplateFormatActionId }> = [
    { name: 'mpRichBold', win: 'Ctrl-B', mac: 'Command-B', actionId: 'bold' },
    { name: 'mpRichItalic', win: 'Ctrl-I', mac: 'Command-I', actionId: 'italic' },
    { name: 'mpRichUnderline', win: 'Ctrl-U', mac: 'Command-U', actionId: 'underline' },
    { name: 'mpRichCode', win: 'Ctrl-E', mac: 'Command-E', actionId: 'code' },
    { name: 'mpRichLink', win: 'Ctrl-K', mac: 'Command-K', actionId: 'link' },
  ]
  for (const item of bindings) {
    editor.commands.addCommand({
      name: item.name,
      bindKey: { win: item.win, mac: item.mac },
      exec: () => {
        void handleFormatAction(item.actionId)
      },
    })
  }
}

function handleEditorInit(editor: Ace.Editor, tab: TemplateModeTab) {
  configureAceEditorPadding(editor)
  aceEditorInstance = editor
  aceEditorTab = tab
  if (tab === 'rich') {
    bindRichEditorShortcuts(editor)
  }
  syncEditorAnnotations()

  if (pendingCursorTarget && pendingCursorTarget.target === tab) {
    const target = pendingCursorTarget
    pendingCursorTarget = null
    applyCursorTarget(editor, target.line, target.column)
  }
}

function handlePlainEditorInit(editor: Ace.Editor) {
  handleEditorInit(editor, 'plain')
}

function handleRichEditorInit(editor: Ace.Editor) {
  handleEditorInit(editor, 'rich')
}

function handleSourcePaneActivate() {
  lastInteractionPane.value = 'source'
  previewSelectionText.value = ''
}

function updatePreviewSelection() {
  if (typeof window === 'undefined' || !previewContentRef.value) {
    previewSelectionText.value = ''
    return
  }
  const selection = window.getSelection?.()
  if (!selection || selection.isCollapsed) {
    previewSelectionText.value = ''
    return
  }
  const anchorNode = selection.anchorNode
  const focusNode = selection.focusNode
  if (
    anchorNode &&
    focusNode &&
    previewContentRef.value.contains(anchorNode) &&
    previewContentRef.value.contains(focusNode)
  ) {
    const text = selection.toString().trim()
    previewSelectionText.value = text
    if (text) {
      lastInteractionPane.value = 'preview'
    }
    return
  }
  previewSelectionText.value = ''
}

function handlePreviewBodyClick(event: MouseEvent) {
  const target = event.target as HTMLElement | null
  const spoiler = target?.closest?.('tg-spoiler')
  if (spoiler) {
    spoiler.classList.toggle('is-revealed')
  }
}

function clearBrowserSelection() {
  try {
    window.getSelection?.()?.removeAllRanges?.()
  } catch {
    // 忽略测试环境无选区实现
  }
}

function mergePreviewData(rawPreviews?: Partial<Record<TestMediaKind, Partial<TemplatePreviewSample>>>) {
  if (!rawPreviews || typeof rawPreviews !== 'object') return
  const nextSamples: Record<TestMediaKind, TemplatePreviewSample> = {
    movie: { ...previewSamples.value.movie },
    tv: { ...previewSamples.value.tv },
  }
  for (const kind of ['movie', 'tv'] as const) {
    const incoming = rawPreviews[kind]
    if (!incoming || typeof incoming !== 'object') continue
    if (typeof incoming.sample_label === 'string' && incoming.sample_label.trim()) {
      nextSamples[kind].sample_label = incoming.sample_label.trim()
    }
    if (typeof incoming.image === 'string') {
      nextSamples[kind].image = incoming.image.trim()
    }
    if (typeof incoming.plain_title === 'string' && incoming.plain_title.trim()) {
      nextSamples[kind].plain_title = incoming.plain_title
    }
    if (typeof incoming.plain_text === 'string' && incoming.plain_text.trim()) {
      nextSamples[kind].plain_text = incoming.plain_text
    }
    if (typeof incoming.rich_html === 'string' && incoming.rich_html.trim()) {
      nextSamples[kind].rich_html = incoming.rich_html
    }
  }
  previewSamples.value = nextSamples
}

// 调用后端权威语法检测接口并顺带拉取实时预览，使用递增 requestId 防止异步乱序回写。
async function validateTemplates(options: { randomizeImage?: boolean } = {}) {
  clearValidationTimer()
  if (!visible.value || !props.templateType) return

  const requestId = ++validationRequestId
  validationState.value = 'validating'
  if (options.randomizeImage) {
    shufflingImage.value = true
  }

  try {
    const payload: Record<string, unknown> = {
      template_type: props.templateType,
      plain_template: editablePlain.value,
      rich_html: editableRich.value,
    }
    if (options.randomizeImage) {
      payload.randomize_image = true
    }

    const result = (await api.post(
      'system/notification/template/validate',
      payload,
    )) as unknown as ApiResponse<TemplateValidationResponseData>

    if (requestId !== validationRequestId) return

    if (result?.success && result.data && typeof result.data === 'object') {
      const nextPlainErrors = Array.isArray(result.data.plain_errors) ? result.data.plain_errors : []
      const nextRichErrors = Array.isArray(result.data.rich_errors) ? result.data.rich_errors : []
      const nextWarnings = Array.isArray(result.data.warnings) ? result.data.warnings : []

      plainErrors.value = nextPlainErrors
      richErrors.value = nextRichErrors
      validationWarnings.value = nextWarnings
      validationState.value = nextPlainErrors.length > 0 || nextRichErrors.length > 0 ? 'invalid' : 'valid'
      mergePreviewData(result.data.previews)
    } else {
      plainErrors.value = []
      richErrors.value = []
      validationWarnings.value = []
      validationState.value = 'unavailable'
    }
  } catch (error) {
    if (requestId !== validationRequestId) return
    console.error(error)
    plainErrors.value = []
    richErrors.value = []
    validationWarnings.value = []
    validationState.value = 'unavailable'
  } finally {
    if (requestId === validationRequestId) {
      shufflingImage.value = false
    }
  }

  syncEditorAnnotations()
}

function scheduleValidation() {
  if (!visible.value || !props.templateType) return
  clearValidationTimer()
  validationTimer = setTimeout(() => {
    validationTimer = null
    void validateTemplates()
  }, VALIDATION_DEBOUNCE_MS)
}

function switchViewMode(mode: EditorViewMode) {
  viewMode.value = mode
  if (mode === 'source') {
    previewSelectionText.value = ''
    lastInteractionPane.value = 'source'
  }
  resizeAceEditor()
}

// 顶部样式按钮：优先处理可视化预览区选区反套，常规场景直接对 Ace 选区套用/Toggle 标签。
async function handleFormatAction(actionId: TemplateFormatActionId) {
  if (activeTab.value === 'rich') {
    const selectedFromPreview = previewSelectionText.value.trim()
    const shouldTryPreviewApply =
      selectedFromPreview.length > 0 &&
      (effectiveViewMode.value === 'preview' || lastInteractionPane.value === 'preview')

    if (shouldTryPreviewApply) {
      const outcome = applyPreviewSelectionFormat(editableRich.value, selectedFromPreview, actionId)
      if (outcome.applied) {
        editableRich.value = outcome.nextText
        previewSelectionText.value = ''
        clearBrowserSelection()
        return
      }
      if (outcome.reason === 'ambiguous') {
        $toast.info(t('setting.notification.templatePreviewApplyAmbiguous'))
        return
      }
      if (outcome.reason === 'not_found') {
        $toast.info(t('setting.notification.templatePreviewApplyNotFound'))
        return
      }
      if (outcome.reason === 'unsupported' && effectiveViewMode.value === 'preview') {
        $toast.info(t('setting.notification.templatePreviewApplyBlockHint'))
        switchViewMode(isDesktop.value ? 'split' : 'source')
        await nextTick()
      }
    }
  }

  if (effectiveViewMode.value === 'preview') {
    switchViewMode(isDesktop.value ? 'split' : 'source')
    await nextTick()
  }

  const appliedToAce = aceEditorTab === activeTab.value && applyAceFormatAction(aceEditorInstance, actionId)
  if (appliedToAce) return

  // 回退路径（无完整 Ace Document 实现或测试 stub 场景）：直接对尾部应用纯文本变换
  if (activeTab.value === 'plain') {
    const len = editablePlain.value.length
    editablePlain.value = transformTemplateSelection(editablePlain.value, len, len, actionId).nextText
  } else {
    const len = editableRich.value.length
    editableRich.value = transformTemplateSelection(editableRich.value, len, len, actionId).nextText
  }
}

async function handleInsertVariable(snippet: string) {
  if (effectiveViewMode.value === 'preview') {
    switchViewMode(isDesktop.value ? 'split' : 'source')
    await nextTick()
  }

  const insertedToAce = aceEditorTab === activeTab.value && insertAceSnippet(aceEditorInstance, snippet)
  if (insertedToAce) return

  if (activeTab.value === 'plain') {
    editablePlain.value = `${editablePlain.value}${snippet}`
  } else {
    editableRich.value = `${editableRich.value}${snippet}`
  }
}

watch(
  () => [visible.value, props.templateType] as const,
  ([isOpen, templateType]) => {
    if (isOpen && templateType) {
      previewSamples.value = {
        movie: createEmptyPreviewSample('movie'),
        tv: createEmptyPreviewSample('tv'),
      }
      previewSelectionText.value = ''
      void validateTemplates()
    } else {
      clearValidationTimer()
      validationRequestId += 1
      aceEditorInstance = null
      aceEditorTab = null
      pendingCursorTarget = null
      previewSelectionText.value = ''
    }
  },
  { immediate: true },
)

watch(
  () => props.content,
  value => {
    syncingPlainFromCode = true
    editablePlain.value = value
    plainChangedSinceTranspile.value = false
    nextTick(() => {
      syncingPlainFromCode = false
    })
    scheduleValidation()
  },
)

watch(
  () => props.richHtml,
  value => {
    syncingRichFromCode = true
    editableRich.value = value
    isGeneratedRich.value = props.richIsGenerated
    generatedRichBaseline = props.richIsGenerated ? normalizeLineEndings(value) : ''
    nextTick(() => {
      syncingRichFromCode = false
    })
    scheduleValidation()
  },
)

watch(
  () => props.richIsGenerated,
  value => {
    isGeneratedRich.value = value
    generatedRichBaseline = value ? normalizeLineEndings(editableRich.value) : ''
  },
)

watch(editablePlain, value => {
  if (!syncingPlainFromCode) {
    plainChangedSinceTranspile.value = true
    scheduleValidation()
  }
  emit('update:content', value)
})

watch(editableRich, value => {
  if (!syncingRichFromCode) {
    if (isGeneratedRich.value) {
      if (normalizeLineEndings(value) !== generatedRichBaseline) {
        isGeneratedRich.value = false
        scheduleValidation()
      }
    } else {
      scheduleValidation()
    }
  }
  emit('update:richHtml', value)
})

watch(activeTab, () => {
  previewSelectionText.value = ''
  nextTick(() => {
    syncEditorAnnotations()
    resizeAceEditor()
  })
})

watch(showSyntaxHelp, () => {
  resizeAceEditor()
})

watch(effectiveViewMode, () => {
  resizeAceEditor()
})

watch(previewImageUrl, () => {
  previewImageFailed.value = false
})

onBeforeUnmount(() => {
  clearValidationTimer()
  clearCopiedResetTimer()
  validationRequestId += 1
  aceEditorInstance = null
  aceEditorTab = null
  pendingCursorTarget = null
})

// 按当前普通模板实时转译 Rich Message HTML 模板。
async function transpileFromPlain(silent = false) {
  if (transpilingRich.value || !props.templateType) return
  transpilingRich.value = true
  try {
    const result = (await api.post('system/notification/template/transpile', {
      template_type: props.templateType,
      plain_template: editablePlain.value,
    })) as unknown as ApiResponse<{ rich_html?: string }>
    if (result?.success && typeof result.data?.rich_html === 'string') {
      syncingRichFromCode = true
      editableRich.value = result.data.rich_html
      isGeneratedRich.value = true
      generatedRichBaseline = normalizeLineEndings(result.data.rich_html)
      plainChangedSinceTranspile.value = false
      await nextTick()
      syncingRichFromCode = false
      void validateTemplates()
    } else if (!silent) {
      $toast.error(result?.message || t('setting.notification.templateRichRetranspileFailed'))
    }
  } catch (error) {
    if (!silent) {
      console.error(error)
      $toast.error(getApiErrorMessage(error) || t('setting.notification.templateRichRetranspileFailed'))
    }
  } finally {
    transpilingRich.value = false
  }
}

async function switchTab(tab: TemplateModeTab) {
  activeTab.value = tab
  // 若 Rich 模板仍跟随普通模板自动转译，且普通模板已被修改，切到 Rich 页签时自动同步最新转译结果
  if (tab === 'rich' && isGeneratedRich.value && plainChangedSinceTranspile.value) {
    await transpileFromPlain(false)
  }
  await nextTick()
  syncEditorAnnotations()
}

// 点击诊断条时自动切换到对应 Tab 并定位光标到目标行列（若处于纯预览模式则自动切回分屏/源码）。
async function jumpToDiagnostic(item: TemplateDiagnosticItem | null) {
  if (!item) return

  if (effectiveViewMode.value === 'preview') {
    switchViewMode(isDesktop.value ? 'split' : 'source')
    await nextTick()
  }

  if (activeTab.value !== item.target) {
    pendingCursorTarget = {
      target: item.target,
      line: item.line,
      column: item.column,
    }
    await switchTab(item.target)
    await nextTick()
    if (pendingCursorTarget && aceEditorInstance && aceEditorTab === item.target) {
      const target = pendingCursorTarget
      pendingCursorTarget = null
      applyCursorTarget(aceEditorInstance, target.line, target.column)
    }
    return
  }

  if (aceEditorInstance && aceEditorTab === item.target) {
    applyCursorTarget(aceEditorInstance, item.line, item.column)
  }
}

// 使用未保存草稿实时发送脱敏测试通知（海报从本地 TMDB 缓存随机获取）。
async function sendTemplateTest(mediaKind: TestMediaKind) {
  if (testingMediaKind.value || !props.templateType || isTestBlocked.value || isBusy.value) return
  testingMediaKind.value = mediaKind
  try {
    const result = (await api.post('system/notification/template/test', {
      template_type: props.templateType,
      plain_template: editablePlain.value,
      rich_html: editableRich.value,
      media_kind: mediaKind,
      mode: activeTab.value,
    })) as unknown as ApiResponse
    if (result?.success) {
      $toast.success(result.message || t('setting.notification.testSuccess'))
    } else {
      $toast.error(result?.message || t('setting.notification.templateTestFailed'))
    }
  } catch (error) {
    console.error(error)
    $toast.error(getApiErrorMessage(error) || t('setting.notification.templateTestFailed'))
  } finally {
    testingMediaKind.value = null
  }
}

// 提交普通模板与 Rich Message 模板；未手动改动的自动转译版按跟随普通模板保存，已手动修改则持久化。
function submitTemplate() {
  if (isSaveBlocked.value || isBusy.value) return
  emit('save', {
    plainTemplate: editablePlain.value,
    richHtml: isGeneratedRich.value ? '' : editableRich.value,
  })
}
</script>

<template>
  <VDialog v-if="visible" v-model="visible" :max-width="dialogMaxWidth" :fullscreen="!display.mdAndUp.value">
    <VCard class="notification-template-editor-dialog">
      <VCardItem class="template-editor-header py-3">
        <template #prepend>
          <VAvatar color="primary" variant="tonal" rounded size="40" class="me-2">
            <VIcon icon="mdi-code-json" size="22" />
          </VAvatar>
        </template>
        <VCardTitle>
          {{ t('setting.notification.templateConfigTitle') }}
        </VCardTitle>
        <VCardSubtitle>
          {{ props.subtitle }}
        </VCardSubtitle>
        <VDialogCloseBtn v-model="visible" />
      </VCardItem>
      <div class="template-editor-toolbar">
        <div class="mp-segmented template-mode-segmented" role="tablist">
          <button
            type="button"
            role="tab"
            class="mp-segmented__btn"
            :class="{ 'is-active': activeTab === 'plain', 'has-error': hasPlainErrors }"
            :aria-selected="activeTab === 'plain'"
            @click="switchTab('plain')"
          >
            {{ t('setting.notification.templateModePlain') }}
            <span v-if="hasPlainErrors" class="template-error-badge" aria-hidden="true">
              {{ plainErrors.length }}
            </span>
          </button>
          <button
            type="button"
            role="tab"
            class="mp-segmented__btn"
            :class="{ 'is-active': activeTab === 'rich', 'has-error': hasRichErrors }"
            :aria-selected="activeTab === 'rich'"
            @click="switchTab('rich')"
          >
            {{ t('setting.notification.templateModeRich') }}
            <span v-if="hasRichErrors" class="template-error-badge" aria-hidden="true">
              {{ richErrors.length }}
            </span>
            <span v-else-if="hasCustomRichTemplate" class="template-rich-dot" aria-hidden="true" />
          </button>
        </div>
        <div class="template-toolbar-actions">
          <VBtn
            v-if="activeTab === 'rich'"
            size="x-small"
            variant="text"
            color="default"
            prepend-icon="mdi-refresh"
            :loading="transpilingRich"
            :disabled="props.saving"
            @click="transpileFromPlain(false)"
          >
            {{ t('setting.notification.templateRichRetranspile') }}
          </VBtn>
          <VBtn
            size="x-small"
            variant="text"
            color="primary"
            :prepend-icon="showSyntaxHelp ? 'mdi-chevron-up' : 'mdi-help-circle-outline'"
            @click="showSyntaxHelp = !showSyntaxHelp"
          >
            {{ t('setting.notification.templateRichHelpToggle') }}
          </VBtn>
        </div>
      </div>
      <div class="template-format-bar" role="toolbar" aria-label="样式工具栏">
        <div class="template-format-groups">
          <template v-if="activeTab === 'rich'">
            <div class="template-format-group">
              <button
                v-for="action in richInlineActions"
                :key="action.id"
                type="button"
                class="template-format-btn"
                :aria-label="action.label"
                @mousedown.prevent
                @click="handleFormatAction(action.id)"
              >
                <VIcon :icon="action.icon" size="16" />
                <VTooltip activator="parent" location="top">{{ getActionTooltip(action) }}</VTooltip>
              </button>
            </div>
            <span class="template-format-divider" aria-hidden="true" />
            <div class="template-format-group">
              <button
                v-for="action in richBlockActions"
                :key="action.id"
                type="button"
                class="template-format-btn"
                :aria-label="action.label"
                @mousedown.prevent
                @click="handleFormatAction(action.id)"
              >
                <VIcon :icon="action.icon" size="16" />
                <VTooltip activator="parent" location="top">{{ getActionTooltip(action) }}</VTooltip>
              </button>
            </div>
          </template>
          <template v-else>
            <div class="template-format-group">
              <button
                v-for="action in PLAIN_TOOLBAR_ACTIONS"
                :key="action.id"
                type="button"
                class="template-format-btn template-format-btn--labeled"
                :title="action.label"
                :aria-label="action.label"
                @mousedown.prevent
                @click="handleFormatAction(action.id)"
              >
                <VIcon :icon="action.icon" size="15" />
                <span>{{ action.label }}</span>
              </button>
            </div>
          </template>
          <template v-if="variableMenuItems.length">
            <span class="template-format-divider" aria-hidden="true" />
            <VMenu location="bottom start" max-height="260">
              <template #activator="{ props: menuProps }">
                <button
                  v-bind="menuProps"
                  type="button"
                  class="template-format-btn template-format-btn--labeled template-format-btn--var"
                  :aria-label="t('setting.notification.templateInsertVariable')"
                  @mousedown.prevent
                >
                  <VIcon icon="mdi-variable" size="15" />
                  <span>{{ t('setting.notification.templateInsertVariable') }}</span>
                  <VIcon icon="mdi-chevron-down" size="14" />
                </button>
              </template>
              <VList density="compact" class="template-var-menu-list">
                <VListItem
                  v-for="item in variableMenuItems"
                  :key="item.name"
                  class="template-var-menu-item"
                  @click="handleInsertVariable(item.snippet)"
                >
                  <template #title>
                    <div class="template-var-menu-row">
                      <span class="template-var-menu-label">{{ item.label }}</span>
                      <code class="template-var-menu-code">{{ item.snippet }}</code>
                    </div>
                  </template>
                </VListItem>
              </VList>
            </VMenu>
          </template>
        </div>
        <div class="mp-segmented template-view-segmented" role="group" aria-label="视图切换">
          <button
            type="button"
            class="mp-segmented__btn"
            :class="{ 'is-active': effectiveViewMode === 'source' }"
            :aria-pressed="effectiveViewMode === 'source'"
            @click="switchViewMode('source')"
          >
            {{ t('setting.notification.templateViewSource') }}
          </button>
          <button
            v-if="isDesktop"
            type="button"
            class="mp-segmented__btn"
            :class="{ 'is-active': effectiveViewMode === 'split' }"
            :aria-pressed="effectiveViewMode === 'split'"
            @click="switchViewMode('split')"
          >
            {{ t('setting.notification.templateViewSplit') }}
          </button>
          <button
            type="button"
            class="mp-segmented__btn"
            :class="{ 'is-active': effectiveViewMode === 'preview' }"
            :aria-pressed="effectiveViewMode === 'preview'"
            @click="switchViewMode('preview')"
          >
            {{ t('setting.notification.templateViewPreview') }}
          </button>
        </div>
      </div>
      <VExpandTransition @after-enter="resizeAceEditor" @after-leave="resizeAceEditor">
        <div v-if="showSyntaxHelp" class="template-editor-help">
          <p class="template-editor-help-desc">
            {{ currentHelpSummary }}
          </p>
          <div class="template-editor-help-row">
            <span class="template-editor-help-label">{{ currentHelpSyntaxLabel }}</span>
            <div class="template-editor-help-codes">
              <button
                v-for="item in currentHelpSyntaxItems"
                :key="item"
                type="button"
                class="template-help-chip"
                :class="{ 'is-copied': copiedHelpSnippet === item }"
                :title="item"
                @click="copyHelpSnippet(item)"
              >
                <code>{{ item }}</code>
                <VIcon
                  :icon="copiedHelpSnippet === item ? 'mdi-check' : 'mdi-content-copy'"
                  size="12"
                  class="template-help-chip-icon"
                />
              </button>
            </div>
          </div>
          <div v-if="currentHelpVariableItems.length" class="template-editor-help-row">
            <span class="template-editor-help-label">{{ t('setting.notification.templateRichHelpVars') }}</span>
            <div class="template-editor-help-codes">
              <button
                v-for="variable in currentHelpVariableItems"
                :key="variable"
                type="button"
                class="template-help-chip"
                :class="{ 'is-copied': copiedHelpSnippet === variable }"
                :title="variable"
                @click="copyHelpSnippet(variable)"
              >
                <code>{{ variable }}</code>
                <VIcon
                  :icon="copiedHelpSnippet === variable ? 'mdi-check' : 'mdi-content-copy'"
                  size="12"
                  class="template-help-chip-icon"
                />
              </button>
            </div>
          </div>
        </div>
      </VExpandTransition>
      <div class="template-editor-body" :class="`template-editor-body--${effectiveViewMode}`">
        <div
          v-if="showSourcePane"
          class="template-source-pane"
          @mousedown="handleSourcePaneActivate"
          @focusin="handleSourcePaneActivate"
        >
          <VAceEditor
            v-if="activeTab === 'plain'"
            :key="`${props.templateType}-plain-jinja2-json`"
            v-model:value="editablePlain"
            lang="jinja2_json"
            :theme="props.editorTheme"
            :options="editorOptions"
            wrap
            class="template-ace-editor"
            @init="handlePlainEditorInit"
          />
          <VAceEditor
            v-else
            :key="`${props.templateType}-rich-html`"
            v-model:value="editableRich"
            lang="html"
            :theme="props.editorTheme"
            :options="editorOptions"
            wrap
            class="template-ace-editor"
            @init="handleRichEditorInit"
          />
        </div>
        <div v-if="showPreviewPane" class="template-preview-pane" data-testid="template-preview-pane">
          <div class="template-preview-bar">
            <div class="template-preview-bar-left">
              <div class="mp-segmented template-sample-segmented" role="group" aria-label="预览样例切换">
                <button
                  type="button"
                  class="mp-segmented__btn"
                  :class="{ 'is-active': previewMediaKind === 'movie' }"
                  :aria-pressed="previewMediaKind === 'movie'"
                  @click="previewMediaKind = 'movie'"
                >
                  {{ t('setting.notification.templatePreviewMovie') }}
                </button>
                <button
                  type="button"
                  class="mp-segmented__btn"
                  :class="{ 'is-active': previewMediaKind === 'tv' }"
                  :aria-pressed="previewMediaKind === 'tv'"
                  @click="previewMediaKind = 'tv'"
                >
                  {{ t('setting.notification.templatePreviewTv') }}
                </button>
              </div>
              <span class="template-preview-mode-label">
                {{
                  activeTab === 'rich'
                    ? t('setting.notification.templatePreviewRichLabel')
                    : t('setting.notification.templatePreviewPlainLabel')
                }}
              </span>
            </div>
            <button
              type="button"
              class="template-format-btn"
              :aria-label="t('setting.notification.templatePreviewShuffleImage')"
              :disabled="shufflingImage"
              @click="validateTemplates({ randomizeImage: true })"
            >
              <VProgressCircular v-if="shufflingImage" indeterminate size="13" width="2" color="primary" />
              <VIcon v-else icon="mdi-image-refresh-outline" size="16" />
              <VTooltip activator="parent" location="top">
                {{ t('setting.notification.templatePreviewShuffleImage') }}
              </VTooltip>
            </button>
          </div>
          <div v-if="currentTabHasErrors && hasPreviewContent" class="template-preview-stale-note">
            <VIcon icon="mdi-alert-outline" size="14" />
            <span>{{ t('setting.notification.templatePreviewStaleHint') }}</span>
          </div>
          <div class="template-preview-canvas">
            <div v-if="hasPreviewContent" class="tg-preview-bubble">
              <div v-if="showPreviewImage" class="tg-preview-cover">
                <img
                  :src="previewImageUrl"
                  :alt="activePreviewSample.sample_label"
                  loading="lazy"
                  @error="previewImageFailed = true"
                />
              </div>
              <div
                ref="previewContentRef"
                class="tg-preview-content"
                @mouseup="updatePreviewSelection"
                @keyup="updatePreviewSelection"
                @click="handlePreviewBodyClick"
              >
                <div
                  v-if="activeTab === 'rich'"
                  class="tg-rich-html"
                  data-testid="template-preview-rich"
                  v-html="sanitizedPreviewRichHtml"
                />
                <div v-else class="tg-plain-message" data-testid="template-preview-plain">
                  <div v-if="activePreviewSample.plain_title" class="tg-plain-title">
                    {{ activePreviewSample.plain_title }}
                  </div>
                  <div v-if="activePreviewSample.plain_text" class="tg-plain-text">
                    {{ activePreviewSample.plain_text }}
                  </div>
                </div>
                <span class="tg-preview-time" aria-hidden="true">{{ previewClockText }}</span>
              </div>
            </div>
            <div v-else class="template-preview-empty">
              <VIcon icon="mdi-message-text-outline" size="24" class="template-preview-empty-icon" />
              <span>{{ t('setting.notification.templatePreviewEmptyHint') }}</span>
            </div>
          </div>
          <div v-if="activeTab === 'rich' && previewSelectionText" class="template-preview-selection-hint">
            <VIcon icon="mdi-cursor-text" size="13" />
            <span>{{ t('setting.notification.templatePreviewSelectedHint') }}</span>
          </div>
        </div>
      </div>
      <div v-if="validationState !== 'idle'" class="template-diagnostic-strip" role="status" aria-live="polite">
        <div v-if="validationState === 'validating'" class="template-diagnostic-row template-diagnostic-row--checking">
          <VProgressCircular indeterminate size="13" width="2" color="primary" class="template-diagnostic-spinner" />
          <span class="template-diagnostic-text">{{ t('setting.notification.templateValidationChecking') }}</span>
        </div>
        <button
          v-else-if="primaryError"
          type="button"
          class="template-diagnostic-row template-diagnostic-row--error template-diagnostic-row--interactive"
          :title="primaryErrorText"
          @click="jumpToDiagnostic(primaryError)"
        >
          <VIcon icon="mdi-alert-circle-outline" size="15" class="template-diagnostic-icon" />
          <span class="template-diagnostic-text">{{ primaryErrorText }}</span>
          <span v-if="allErrors.length > 1" class="template-diagnostic-count">
            {{ t('setting.notification.templateValidationMoreCount', { count: allErrors.length }) }}
          </span>
          <span class="template-diagnostic-jump">
            {{ t('setting.notification.templateValidationJumpHint') }}
          </span>
        </button>
        <button
          v-else-if="validationState === 'valid' && primaryWarning"
          type="button"
          class="template-diagnostic-row template-diagnostic-row--valid template-diagnostic-row--interactive"
          :title="primaryWarningText"
          @click="jumpToDiagnostic(primaryWarning)"
        >
          <VIcon icon="mdi-check-circle-outline" size="15" class="template-diagnostic-icon" />
          <span class="template-diagnostic-pass-label">{{ t('setting.notification.templateValidationPassed') }}</span>
          <span class="template-diagnostic-sep" aria-hidden="true">·</span>
          <span class="template-diagnostic-warning-text">{{ primaryWarningText }}</span>
          <span v-if="sortedWarnings.length > 1" class="template-diagnostic-count">
            {{ t('setting.notification.templateValidationMoreCount', { count: sortedWarnings.length }) }}
          </span>
        </button>
        <div v-else-if="validationState === 'valid'" class="template-diagnostic-row template-diagnostic-row--valid">
          <VIcon icon="mdi-check-circle-outline" size="15" class="template-diagnostic-icon" />
          <span class="template-diagnostic-text">{{ t('setting.notification.templateValidationPassed') }}</span>
        </div>
        <div v-else class="template-diagnostic-row template-diagnostic-row--unavailable">
          <VIcon icon="mdi-information-outline" size="15" class="template-diagnostic-icon" />
          <span class="template-diagnostic-text">{{ t('setting.notification.templateValidationUnavailable') }}</span>
        </div>
      </div>
      <VCardActions class="app-dialog-actions template-editor-actions">
        <div class="template-test-actions">
          <VBtn
            size="small"
            variant="tonal"
            color="secondary"
            prepend-icon="mdi-movie-outline"
            :loading="testingMediaKind === 'movie'"
            :disabled="isTestBlocked || isBusy || (testingMediaKind !== null && testingMediaKind !== 'movie')"
            @click="sendTemplateTest('movie')"
          >
            {{ t('setting.notification.templateTestMovie') }}
          </VBtn>
          <VBtn
            size="small"
            variant="tonal"
            color="secondary"
            prepend-icon="mdi-television-classic"
            :loading="testingMediaKind === 'tv'"
            :disabled="isTestBlocked || isBusy || (testingMediaKind !== null && testingMediaKind !== 'tv')"
            @click="sendTemplateTest('tv')"
          >
            {{ t('setting.notification.templateTestTv') }}
          </VBtn>
        </div>
        <VSpacer />
        <div class="template-submit-actions">
          <VBtn color="default" variant="text" size="small" @click="visible = false">
            {{ t('common.cancel') }}
          </VBtn>
          <VBtn
            color="primary"
            variant="flat"
            size="small"
            class="px-4"
            :loading="props.saving"
            :disabled="isSaveBlocked || isBusy"
            @click="submitTemplate"
          >
            {{ t('common.save') }}
          </VBtn>
        </div>
      </VCardActions>
    </VCard>
  </VDialog>
</template>

<style scoped>
.notification-template-editor-dialog {
  display: flex;
  overflow: hidden;
  flex-direction: column;
  block-size: min(92dvh, 66rem);
  max-block-size: calc(100dvh - 1.5rem);
}

.template-editor-header {
  flex: 0 0 auto;
  border-block-end: 1px solid var(--mp-border-subtle, rgba(var(--v-theme-on-surface), 0.08));
  padding-block: 12px;
  padding-inline: 22px 48px;
}

.template-editor-toolbar {
  display: flex;
  flex: 0 0 auto;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  background: rgba(var(--v-theme-on-surface), 0.02);
  border-block-end: 1px solid var(--mp-border-subtle, rgba(var(--v-theme-on-surface), 0.08));
  gap: 8px 12px;
  padding-block: 8px;
  padding-inline: 20px;
}

.template-mode-segmented,
.template-view-segmented,
.template-sample-segmented {
  display: inline-flex;
  align-items: center;
}

.template-toolbar-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
}

.template-rich-dot {
  display: inline-block;
  border-radius: 999px;
  background: rgb(var(--v-theme-primary));
  block-size: 6px;
  inline-size: 6px;
  margin-inline-start: 6px;
  vertical-align: middle;
}

.template-error-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 999px;
  background: rgb(var(--v-theme-error));
  block-size: 16px;
  color: rgb(var(--v-theme-on-error));
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
  font-weight: 700;
  line-height: 1;
  min-inline-size: 16px;
  padding-inline: 4px;
}

.template-format-bar {
  display: flex;
  flex: 0 0 auto;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  background: rgb(var(--v-theme-surface));
  border-block-end: 1px solid var(--mp-border-subtle, rgba(var(--v-theme-on-surface), 0.08));
  gap: 6px 12px;
  padding-block: 6px;
  padding-inline: 20px;
}

.template-format-groups {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
}

.template-format-group {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}

.template-format-divider {
  background: rgba(var(--v-theme-on-surface), 0.14);
  block-size: 16px;
  inline-size: 1px;
  margin-inline: 4px;
}

.template-format-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 6px;
  background: transparent;
  block-size: 28px;
  color: rgba(var(--v-theme-on-surface), 0.78);
  cursor: pointer;
  font-size: 12px;
  font-weight: 500;
  gap: 4px;
  min-inline-size: 28px;
  padding-inline: 5px;
  transition:
    background-color 0.14s ease,
    color 0.14s ease;
}

.template-format-btn:hover {
  background: rgba(var(--v-theme-primary), 0.1);
  color: rgb(var(--v-theme-primary));
}

.template-format-btn:active {
  background: rgba(var(--v-theme-primary), 0.16);
}

.template-format-btn:disabled {
  cursor: default;
  opacity: 0.48;
}

.template-format-btn--labeled {
  padding-inline: 8px;
}

.template-format-btn--var {
  color: rgb(var(--v-theme-primary));
}

.template-var-menu-list {
  min-inline-size: 240px;
  padding-block: 4px;
}

.template-var-menu-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.template-var-menu-label {
  color: rgba(var(--v-theme-on-surface), 0.88);
  font-size: 12.5px;
}

.template-var-menu-code {
  border-radius: 4px;
  background: rgba(var(--v-theme-on-surface), 0.06);
  color: rgba(var(--v-theme-on-surface), 0.72);
  font-size: 11px;
  padding-block: 1px;
  padding-inline: 5px;
}

.template-editor-help {
  flex: 0 0 auto;
  background: rgba(var(--v-theme-primary), 0.04);
  border-block-end: 1px solid var(--mp-border-subtle, rgba(var(--v-theme-on-surface), 0.08));
  font-size: 0.78rem;
  line-height: 1.5;
  max-block-size: 12.5rem;
  overflow-y: auto;
  padding-block: 10px;
  padding-inline: 20px;
}

.template-editor-help-desc {
  color: rgba(var(--v-theme-on-surface), 0.8);
  margin-block: 0 6px;
}

.template-editor-help-row {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin-block-start: 4px;
}

.template-editor-help-label {
  flex: 0 0 auto;
  color: rgba(var(--v-theme-on-surface), 0.6);
  font-weight: 600;
}

.template-editor-help-codes {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 6px;
}

.template-help-chip {
  display: inline-flex;
  align-items: center;
  border: none;
  border-radius: 5px;
  background: rgba(var(--v-theme-on-surface), 0.065);
  color: rgba(var(--v-theme-on-surface), 0.88);
  cursor: pointer;
  gap: 4px;
  padding-block: 2px;
  padding-inline: 6px;
  transition:
    background-color 0.14s ease,
    color 0.14s ease;
}

.template-help-chip:hover {
  background: rgba(var(--v-theme-primary), 0.14);
  color: rgb(var(--v-theme-primary));
}

.template-help-chip.is-copied {
  background: rgba(var(--v-theme-success), 0.14);
  color: rgb(var(--v-theme-success));
}

.template-help-chip code {
  background: transparent;
  color: inherit;
  font-size: 0.72rem;
  line-height: 1.35;
}

.template-help-chip-icon {
  opacity: 0.55;
  transition: opacity 0.14s ease;
}

.template-help-chip:hover .template-help-chip-icon,
.template-help-chip.is-copied .template-help-chip-icon {
  opacity: 1;
}

.template-editor-body {
  display: grid;
  overflow: hidden;
  flex: 1 1 0;
  grid-template-columns: minmax(0, 1fr);
  min-block-size: 12rem;
}

.template-editor-body--split {
  grid-template-columns: minmax(0, 1.15fr) minmax(0, 0.85fr);
}

.template-source-pane {
  display: flex;
  overflow: hidden;
  flex-direction: column;
  min-block-size: 0;
  min-inline-size: 0;
}

.template-editor-body--split .template-source-pane {
  border-inline-end: 1px solid var(--mp-border-subtle, rgba(var(--v-theme-on-surface), 0.08));
}

.template-ace-editor {
  overflow: hidden;
  flex: 1 1 auto;
  background: rgb(var(--v-theme-surface));
  block-size: 100%;
  inline-size: 100%;
  min-block-size: 0;
}

.template-preview-pane {
  display: flex;
  overflow: hidden;
  flex-direction: column;
  background: var(--mp-surface-recessed, rgba(var(--v-theme-on-surface), 0.03));
  min-block-size: 0;
  min-inline-size: 0;
}

.template-preview-bar {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: space-between;
  background: rgba(var(--v-theme-on-surface), 0.02);
  border-block-end: 1px solid var(--mp-border-subtle, rgba(var(--v-theme-on-surface), 0.08));
  gap: 8px;
  padding-block: 6px;
  padding-inline: 14px;
}

.template-preview-bar-left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-inline-size: 0;
}

.template-preview-mode-label {
  overflow: hidden;
  color: rgba(var(--v-theme-on-surface), 0.56);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.template-preview-stale-note {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  background: rgba(var(--v-theme-warning), 0.08);
  border-block-end: 1px solid rgba(var(--v-theme-warning), 0.16);
  color: rgb(var(--v-theme-warning));
  font-size: 12px;
  gap: 6px;
  padding-block: 5px;
  padding-inline: 14px;
}

.template-preview-canvas {
  display: flex;
  flex: 1 1 auto;
  align-items: flex-start;
  justify-content: center;
  min-block-size: 0;
  overflow-y: auto;
  padding-block: 12px;
  padding-inline: 14px;
}

.tg-preview-bubble {
  overflow: hidden;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.09);
  border-radius: 14px;
  background: rgb(var(--v-theme-surface));
  box-shadow: 0 4px 18px rgba(0, 0, 0, 5%);
  inline-size: 100%;
  max-inline-size: 500px;
}

.tg-preview-cover {
  overflow: hidden;
  aspect-ratio: 16 / 9;
  background: rgba(var(--v-theme-on-surface), 0.06);
  inline-size: 100%;
  max-block-size: 220px;
}

.tg-preview-cover img {
  display: block;
  block-size: 100%;
  inline-size: 100%;
  object-fit: cover;
}

.tg-preview-content {
  position: relative;
  color: rgba(var(--v-theme-on-surface), 0.9);
  font-size: 13.5px;
  line-height: 1.55;
  padding-block: 12px 24px;
  padding-inline: 14px;
  word-break: break-word;
}

.tg-preview-time {
  position: absolute;
  color: rgba(var(--v-theme-on-surface), 0.45);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  inset-block-end: 6px;
  inset-inline-end: 12px;
  user-select: none;
}

.tg-plain-title {
  font-weight: 700;
  margin-block-end: 6px;
}

.tg-plain-text {
  white-space: pre-wrap;
}

.template-preview-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  color: rgba(var(--v-theme-on-surface), 0.48);
  font-size: 13px;
  gap: 8px;
  min-block-size: 12rem;
}

.template-preview-empty-icon {
  opacity: 0.6;
}

.template-preview-selection-hint {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  background: rgba(var(--v-theme-primary), 0.06);
  border-block-start: 1px solid var(--mp-border-subtle, rgba(var(--v-theme-on-surface), 0.08));
  color: rgb(var(--v-theme-primary));
  font-size: 11.5px;
  gap: 6px;
  padding-block: 5px;
  padding-inline: 14px;
}

.template-diagnostic-strip {
  flex: 0 0 auto;
  border-block-start: 1px solid var(--mp-hairline, rgba(var(--v-theme-on-surface), 0.08));
}

.template-diagnostic-row {
  display: flex;
  align-items: center;
  border: none;
  background: var(--mp-surface-recessed, rgba(var(--v-theme-on-surface), 0.025));
  color: rgba(var(--v-theme-on-surface), 0.78);
  font-size: 12.5px;
  gap: 8px;
  inline-size: 100%;
  line-height: 1.4;
  min-block-size: 34px;
  padding-block: 6px;
  padding-inline: 20px;
  text-align: start;
  transition: background-color 0.15s ease;
}

.template-diagnostic-icon,
.template-diagnostic-spinner {
  flex: 0 0 auto;
}

.template-diagnostic-pass-label,
.template-diagnostic-sep,
.template-diagnostic-count,
.template-diagnostic-jump {
  flex: 0 0 auto;
  white-space: nowrap;
}

.template-diagnostic-pass-label {
  font-weight: 500;
}

.template-diagnostic-sep {
  color: rgba(var(--v-theme-on-surface), 0.36);
}

.template-diagnostic-text,
.template-diagnostic-warning-text {
  overflow: hidden;
  flex: 1 1 auto;
  min-inline-size: 0;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.template-diagnostic-warning-text {
  color: rgba(var(--v-theme-on-surface), 0.72);
}

.template-diagnostic-count {
  font-variant-numeric: tabular-nums;
  opacity: 0.85;
}

.template-diagnostic-jump {
  font-size: 11.5px;
  opacity: 0.75;
}

.template-diagnostic-row--interactive {
  cursor: pointer;
}

.template-diagnostic-row--valid {
  background: rgba(var(--v-theme-success), 0.06);
}

.template-diagnostic-row--valid .template-diagnostic-icon,
.template-diagnostic-row--valid .template-diagnostic-pass-label {
  color: rgb(var(--v-theme-success));
}

.template-diagnostic-row--valid.template-diagnostic-row--interactive:hover {
  background: rgba(var(--v-theme-success), 0.1);
}

.template-diagnostic-row--error {
  background: rgba(var(--v-theme-error), 0.08);
  color: rgb(var(--v-theme-error));
}

.template-diagnostic-row--error .template-diagnostic-icon {
  color: rgb(var(--v-theme-error));
}

.template-diagnostic-row--error:hover {
  background: rgba(var(--v-theme-error), 0.13);
}

.template-diagnostic-row--unavailable .template-diagnostic-icon {
  color: rgba(var(--v-theme-on-surface), 0.56);
}

.template-editor-actions {
  display: flex;
  flex: 0 0 auto;
  flex-wrap: wrap;
  align-items: center;
  border-block-start: 1px solid var(--mp-border-subtle, rgba(var(--v-theme-on-surface), 0.08));
  gap: 8px;
  padding-block: 10px !important;
  padding-inline: 20px !important;
}

.template-test-actions,
.template-submit-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

@media (width <= 960px) {
  .notification-template-editor-dialog {
    block-size: 100dvh;
    max-block-size: 100dvh;
  }

  .template-editor-toolbar,
  .template-format-bar,
  .template-editor-help,
  .template-diagnostic-row {
    padding-inline: 14px;
  }

  .template-editor-body {
    min-block-size: 0;
  }

  .template-ace-editor {
    flex: 1 1 auto;
    block-size: auto;
    min-block-size: 0;
  }

  .template-editor-actions {
    justify-content: space-between;
    padding-block-end: max(0.875rem, calc(env(safe-area-inset-bottom) + 0.75rem));
    padding-inline: 14px !important;
  }

  .template-test-actions {
    inline-size: 100%;
  }

  .template-submit-actions {
    margin-inline-start: auto;
  }
}
</style>

<style>
.notification-template-editor-dialog .tg-rich-html p {
  margin-block: 0 8px;
}

.notification-template-editor-dialog .tg-rich-html p:last-child {
  margin-block-end: 0;
}

.notification-template-editor-dialog .tg-rich-html h1,
.notification-template-editor-dialog .tg-rich-html h2,
.notification-template-editor-dialog .tg-rich-html h3,
.notification-template-editor-dialog .tg-rich-html h4,
.notification-template-editor-dialog .tg-rich-html h5,
.notification-template-editor-dialog .tg-rich-html h6 {
  font-size: 15px;
  font-weight: 700;
  line-height: 1.4;
  margin-block: 0 8px;
}

.notification-template-editor-dialog .tg-rich-html a {
  color: rgb(var(--v-theme-primary));
  text-decoration: none;
  word-break: break-all;
}

.notification-template-editor-dialog .tg-rich-html a:hover {
  text-decoration: underline;
}

.notification-template-editor-dialog .tg-rich-html code {
  border-radius: 4px;
  background: rgba(var(--v-theme-on-surface), 0.075);
  color: inherit;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12.2px;
  padding-block: 1px;
  padding-inline: 4px;
}

.notification-template-editor-dialog .tg-rich-html pre {
  border-radius: 6px;
  background: rgba(var(--v-theme-on-surface), 0.06);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12px;
  margin-block: 8px;
  overflow-x: auto;
  padding-block: 8px;
  padding-inline: 10px;
}

.notification-template-editor-dialog .tg-rich-html hr {
  border: none;
  border-block-start: 1px solid rgba(var(--v-theme-on-surface), 0.1);
  margin-block: 10px;
}

.notification-template-editor-dialog .tg-rich-html blockquote {
  border-radius: 0 6px 6px 0;
  background: rgba(var(--v-theme-primary), 0.06);
  border-inline-start: 3px solid rgb(var(--v-theme-primary));
  margin-block: 8px;
  margin-inline: 0;
  padding-block: 6px;
  padding-inline: 10px;
}

.notification-template-editor-dialog .tg-rich-html table {
  overflow: hidden;
  border-radius: 8px;
  border-collapse: collapse;
  font-size: 12.8px;
  inline-size: 100%;
  margin-block: 8px;
}

.notification-template-editor-dialog .tg-rich-html table[bordered] {
  border: 1px solid rgba(var(--v-theme-on-surface), 0.12);
}

.notification-template-editor-dialog .tg-rich-html td,
.notification-template-editor-dialog .tg-rich-html th {
  padding-block: 6px;
  padding-inline: 8px;
  text-align: start;
  vertical-align: top;
}

.notification-template-editor-dialog .tg-rich-html td:first-child,
.notification-template-editor-dialog .tg-rich-html td:nth-child(3) {
  color: rgba(var(--v-theme-on-surface), 0.65);
  white-space: nowrap;
}

.notification-template-editor-dialog .tg-rich-html table[bordered] td,
.notification-template-editor-dialog .tg-rich-html table[bordered] th {
  border: 1px solid rgba(var(--v-theme-on-surface), 0.1);
}

.notification-template-editor-dialog .tg-rich-html table[compact] td,
.notification-template-editor-dialog .tg-rich-html table[compact] th {
  padding-block: 5px;
  padding-inline: 7px;
}

.notification-template-editor-dialog .tg-rich-html table[striped] tr:nth-child(odd) {
  background: rgba(var(--v-theme-on-surface), 0.032);
}

.notification-template-editor-dialog .tg-rich-html details {
  border-radius: 8px;
  background: rgba(var(--v-theme-on-surface), 0.04);
  margin-block: 8px;
  padding-block: 6px;
  padding-inline: 10px;
}

.notification-template-editor-dialog .tg-rich-html summary {
  cursor: pointer;
  font-weight: 600;
  list-style: disclosure-closed;
}

.notification-template-editor-dialog .tg-rich-html details[open] > summary {
  list-style: disclosure-open;
  margin-block-end: 6px;
}

.notification-template-editor-dialog .tg-rich-html footer {
  color: rgba(var(--v-theme-on-surface), 0.56);
  font-size: 12px;
  margin-block-start: 8px;
}

.notification-template-editor-dialog .tg-rich-html tg-spoiler {
  border-radius: 4px;
  background: rgba(var(--v-theme-on-surface), 0.16);
  color: transparent;
  cursor: pointer;
  padding-inline: 4px;
  text-shadow: 0 0 8px rgba(var(--v-theme-on-surface), 0.55);
  transition:
    color 0.18s ease,
    text-shadow 0.18s ease,
    background-color 0.18s ease;
}

.notification-template-editor-dialog .tg-rich-html tg-spoiler.is-revealed {
  background: rgba(var(--v-theme-on-surface), 0.07);
  color: inherit;
  text-shadow: none;
}
</style>
