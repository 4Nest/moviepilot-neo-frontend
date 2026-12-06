import { cloneDeep } from 'lodash-es'
import { ref } from 'vue'

export interface AutoSaveQueueOptions<T> {
  /** 读取当前页面最新状态快照 */
  getSnapshot: () => T
  /** 保存最终失败时回滚页面状态到最近一次已落库快照 */
  applySnapshot: (snapshot: T) => void
  /** 提交最新快照到服务端，返回 true 表示落库成功 */
  persist: (snapshot: T) => Promise<boolean>
  /** 落库成功后的附加回调（如标记干净、失效关联缓存等） */
  onSaved?: (snapshot: T) => void
}

/**
 * 串行合并即时保存器：
 * - 用户点击切换后立即乐观更新本地状态；
 * - 同一时刻最多 1 个在途请求，期间的连续操作自动合并并在当前请求完成后提交最新状态；
 * - 若最终提交失败，自动回滚到最近一次已确认落库的基线快照，避免静默数据漂移。
 */
export function useAutoSaveQueue<T>(options: AutoSaveQueueOptions<T>) {
  const saving = ref(false)
  let committed: T | undefined
  let hasCommitted = false
  let hasPending = false
  let activeRun: Promise<boolean> | null = null

  function syncCommitted(snapshot: T) {
    committed = cloneDeep(snapshot)
    hasCommitted = true
  }

  async function runQueue(): Promise<boolean> {
    saving.value = true
    let lastSuccess = true
    try {
      while (hasPending) {
        hasPending = false
        const candidate = cloneDeep(options.getSnapshot())
        const ok = await options.persist(candidate)
        lastSuccess = ok
        if (ok) {
          committed = candidate
          hasCommitted = true
          options.onSaved?.(candidate)
        } else if (!hasPending && hasCommitted && committed !== undefined) {
          // 仅在期间没有更新的用户操作时回滚，避免覆盖用户刚点下的最新意图
          options.applySnapshot(cloneDeep(committed))
        }
      }
      return lastSuccess
    } finally {
      saving.value = false
      activeRun = null
    }
  }

  function enqueue(): Promise<boolean> {
    hasPending = true
    if (!activeRun) {
      activeRun = runQueue()
    }
    return activeRun
  }

  return {
    saving,
    syncCommitted,
    enqueue,
  }
}
