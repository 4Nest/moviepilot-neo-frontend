import { useAutoSaveQueue } from '@/composables/useAutoSaveQueue'
import { ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'

function createDeferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => {
    resolve = done
  })
  return { promise, resolve }
}

describe('useAutoSaveQueue', () => {
  it('merges rapid consecutive edits into sequential saves with latest snapshot', async () => {
    const state = ref<number[]>([1])
    const firstRequest = createDeferred<boolean>()
    const persist = vi.fn((snapshot: number[]) => {
      if (snapshot.length === 2) return firstRequest.promise
      return Promise.resolve(true)
    })
    const onSaved = vi.fn()

    const queue = useAutoSaveQueue({
      getSnapshot: () => state.value,
      applySnapshot: next => {
        state.value = next
      },
      persist,
      onSaved,
    })
    queue.syncCommitted([1])

    state.value = [1, 2]
    const p1 = queue.enqueue()
    expect(queue.saving.value).toBe(true)

    // 第一次请求尚未返回时连续修改两次，应合并为一次后续请求并提交最终态
    state.value = [1, 2, 3]
    void queue.enqueue()
    state.value = [1, 2, 3, 4]
    const p2 = queue.enqueue()

    expect(p1).toBe(p2)
    expect(persist).toHaveBeenCalledTimes(1)
    expect(persist).toHaveBeenNthCalledWith(1, [1, 2])

    firstRequest.resolve(true)
    await expect(p1).resolves.toBe(true)

    expect(persist).toHaveBeenCalledTimes(2)
    expect(persist).toHaveBeenNthCalledWith(2, [1, 2, 3, 4])
    expect(onSaved).toHaveBeenLastCalledWith([1, 2, 3, 4])
    expect(queue.saving.value).toBe(false)
  })

  it('rolls back to the last committed snapshot when save fails with no newer edits', async () => {
    const state = ref<string[]>(['seeder'])
    const persist = vi.fn().mockResolvedValue(false)

    const queue = useAutoSaveQueue({
      getSnapshot: () => state.value,
      applySnapshot: next => {
        state.value = next
      },
      persist,
    })
    queue.syncCommitted(['seeder'])

    state.value = ['seeder', 'site']
    await expect(queue.enqueue()).resolves.toBe(false)
    expect(state.value).toEqual(['seeder'])
    expect(queue.saving.value).toBe(false)
  })

  it('retries with newer state instead of rolling back prematurely if user edited during a failed request', async () => {
    const state = ref<number[]>([1])
    const firstRequest = createDeferred<boolean>()
    const persist = vi
      .fn<(snapshot: number[]) => Promise<boolean>>()
      .mockImplementationOnce(() => firstRequest.promise)
      .mockResolvedValueOnce(true)

    const queue = useAutoSaveQueue({
      getSnapshot: () => state.value,
      applySnapshot: next => {
        state.value = next
      },
      persist,
    })
    queue.syncCommitted([1])

    state.value = [1, 2]
    const runPromise = queue.enqueue()
    state.value = [1, 3]
    void queue.enqueue()

    firstRequest.resolve(false)
    await expect(runPromise).resolves.toBe(true)

    expect(persist).toHaveBeenNthCalledWith(1, [1, 2])
    expect(persist).toHaveBeenNthCalledWith(2, [1, 3])
    expect(state.value).toEqual([1, 3])
  })
})
