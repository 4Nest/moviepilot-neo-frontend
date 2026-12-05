import useDragAndDrop from '@/@core/utils/workflow'
import { effectScope, nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const vueFlowMocks = vi.hoisted(() => ({
  addNodes: vi.fn(),
  onNodesInitialized: vi.fn(() => ({ off: vi.fn() })),
  screenToFlowCoordinate: vi.fn(({ x, y }: { x: number; y: number }) => ({ x, y })),
  updateNode: vi.fn(),
}))

vi.mock('@vue-flow/core', () => ({
  useVueFlow: () => vueFlowMocks,
}))

describe('useDragAndDrop (@core/utils/workflow)', () => {
  beforeEach(() => {
    document.body.style.userSelect = ''
    vueFlowMocks.addNodes.mockReset()
    vueFlowMocks.onNodesInitialized.mockReset().mockReturnValue({ off: vi.fn() })
    vueFlowMocks.screenToFlowCoordinate.mockReset().mockImplementation(({ x, y }) => ({ x, y }))
    vueFlowMocks.updateNode.mockReset()
  })

  afterEach(() => {
    document.body.style.userSelect = ''
  })

  it('restores document.body.style.userSelect and clears drag state when dragend cancels outside canvas', async () => {
    const scope = effectScope()
    const dnd = scope.run(() => useDragAndDrop())!

    const setData = vi.fn()
    dnd.onDragStart(
      { dataTransfer: { effectAllowed: '', setData } },
      { type: 'FetchRssAction', name: '获取RSS', data: { timeout: 10 } },
    )
    await nextTick()

    expect(dnd.isDragging.value).toBe(true)
    expect(document.body.style.userSelect).toBe('none')

    // 画布外取消拖拽只触发 dragend，不触发 drop
    document.dispatchEvent(new Event('dragend'))
    await nextTick()

    expect(dnd.isDragging.value).toBe(false)
    expect(dnd.isDragOver.value).toBe(false)
    expect(dnd.draggedData.value).toBeNull()
    expect(document.body.style.userSelect).toBe('')

    scope.stop()
  })

  it('cleans up userSelect and drag state when scope is disposed mid-drag', async () => {
    const scope = effectScope()
    const dnd = scope.run(() => useDragAndDrop())!

    dnd.onDragStart({}, { type: 'NoteAction', name: '备注', data: {} })
    await nextTick()
    expect(document.body.style.userSelect).toBe('none')

    scope.stop()
    await nextTick()

    expect(dnd.isDragging.value).toBe(false)
    expect(dnd.draggedData.value).toBeNull()
    expect(document.body.style.userSelect).toBe('')
  })
})
