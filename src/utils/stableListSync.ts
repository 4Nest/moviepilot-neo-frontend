import { toRaw, type Ref } from 'vue'

export interface StableListSyncOptions<T extends object> {
  /** 与元素对象引用绑定的 WeakMap 渲染键缓存。 */
  keyMap?: WeakMap<T, string>
  /** 从元素中提取业务稳定标识（如 name / type / id），用于在数组变更时继承已有渲染键。 */
  getStableId?: (item: T) => string | undefined
}

function isNonNullObject(value: unknown): value is object {
  return value !== null && typeof value === 'object'
}

/**
 * 在静默刷新列表数据时避免无变化数组覆写导致的 WeakMap key 全量失效和卡片卸载重挂。
 * 数据内容完全一致时跳过赋值；发生变更时同时向原始对象与响应式代理写入继承键。
 */
export function syncStableList<T extends object>(
  target: Ref<T[]>,
  nextList: T[],
  options: StableListSyncOptions<T> = {},
): boolean {
  const currentList = target.value
  if (currentList.length === nextList.length && JSON.stringify(currentList) === JSON.stringify(nextList)) {
    return false
  }

  const { keyMap, getStableId } = options
  const inheritedByIndex: Array<string | undefined> = []

  if (keyMap && getStableId && currentList.length > 0 && nextList.length > 0) {
    const inheritedKeysById = new Map<string, string[]>()
    for (const prevItem of currentList) {
      if (!isNonNullObject(prevItem)) continue
      const rawPrev = toRaw(prevItem)
      const existingKey = keyMap.get(prevItem) ?? (isNonNullObject(rawPrev) ? keyMap.get(rawPrev) : undefined)
      const stableId = getStableId(prevItem)
      if (!existingKey || !stableId) continue
      const bucket = inheritedKeysById.get(stableId)
      if (bucket) bucket.push(existingKey)
      else inheritedKeysById.set(stableId, [existingKey])
    }

    for (let index = 0; index < nextList.length; index++) {
      const nextItem = nextList[index]
      if (!isNonNullObject(nextItem)) continue
      const rawNext = toRaw(nextItem)
      if (!isNonNullObject(rawNext)) continue
      if (keyMap.has(nextItem) || keyMap.has(rawNext)) continue
      const stableId = getStableId(nextItem)
      if (!stableId) continue
      const bucket = inheritedKeysById.get(stableId)
      const inheritedKey = bucket?.shift()
      if (inheritedKey) {
        keyMap.set(rawNext, inheritedKey)
        inheritedByIndex[index] = inheritedKey
      }
    }
  }

  target.value = nextList

  // 同步写入响应式代理键，确保模板中传入 Proxy 时同样命中继承的 WeakMap key
  if (keyMap && inheritedByIndex.length > 0) {
    const reactiveList = target.value
    for (let index = 0; index < inheritedByIndex.length; index++) {
      const inheritedKey = inheritedByIndex[index]
      const reactiveItem = reactiveList[index]
      if (inheritedKey && isNonNullObject(reactiveItem)) {
        keyMap.set(reactiveItem, inheritedKey)
      }
    }
  }

  return true
}
