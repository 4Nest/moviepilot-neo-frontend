import { syncStableList } from '@/utils/stableListSync'
import { ref, toRaw, type Ref } from 'vue'
import { describe, expect, it } from 'vitest'

describe('syncStableList', () => {
  it('skips replacing the array reference when incoming payload is deeply identical', () => {
    const first = { name: '本地存储', type: 'local' }
    const list = ref([first])
    const keyMap = new WeakMap<typeof first, string>([[list.value[0], 'storage-1']])

    const changed = syncStableList(list, [{ name: '本地存储', type: 'local' }], {
      keyMap,
      getStableId: item => `${item.type}:${item.name}`,
    })

    expect(changed).toBe(false)
    expect(toRaw(list.value[0])).toBe(first)
    expect(keyMap.get(list.value[0])).toBe('storage-1')
  })

  it('inherits existing WeakMap keys for both raw and reactive proxy items when list contents change', () => {
    const existing = { name: '本地存储', type: 'local' }
    const list = ref([existing])
    const keyMap = new WeakMap<typeof existing, string>([[list.value[0], 'storage-1']])

    const updatedLocal = { name: '本地存储', type: 'local' }
    const addedCloud = { name: '阿里云盘', type: 'alipan' }
    const changed = syncStableList(list, [updatedLocal, addedCloud], {
      keyMap,
      getStableId: item => `${item.type}:${item.name}`,
    })

    expect(changed).toBe(true)
    expect(keyMap.get(updatedLocal)).toBe('storage-1')
    expect(keyMap.get(list.value[0])).toBe('storage-1')
    expect(keyMap.has(addedCloud)).toBe(false)
    expect(keyMap.has(list.value[1])).toBe(false)
  })

  it('guards against null or non-object dirty entries without throwing WeakMap TypeError', () => {
    const valid = { name: '本地存储', type: 'local' }
    const list = ref<Array<typeof valid | null | undefined>>([null, valid])
    const keyMap = new WeakMap<object, string>([[list.value[1] as object, 'storage-1']])

    const nextValid = { name: '本地存储', type: 'local' }
    expect(() =>
      syncStableList(list as unknown as Ref<object[]>, [undefined, nextValid, null] as unknown as object[], {
        keyMap,
        getStableId: item => {
          const typed = item as Partial<typeof valid>
          return typed.type && typed.name ? `${typed.type}:${typed.name}` : undefined
        },
      }),
    ).not.toThrow()

    expect(keyMap.get(nextValid)).toBe('storage-1')
    expect(keyMap.get(list.value[1] as object)).toBe('storage-1')
  })
})
