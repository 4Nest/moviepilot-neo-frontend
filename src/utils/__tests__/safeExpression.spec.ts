import { createSafeEventHandler, evaluateSafeExpression } from '@/utils/safeExpression'
import { beforeEach, describe, expect, it, vi } from 'vitest'

describe('safeExpression', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  describe('short-circuit evaluation', () => {
    it('short-circuits logical AND (&&) without throwing on null/undefined/falsy guards', () => {
      expect(evaluateSafeExpression("tags && tags.includes('4k')", { tags: null }, true)).toBeNull()
      expect(evaluateSafeExpression("tags && tags.includes('4k')", { tags: undefined }, true)).toBeUndefined()
      expect(evaluateSafeExpression("tags && tags.includes('4k')", { tags: [] }, true)).toBe(false)
      expect(evaluateSafeExpression("tags && tags.includes('4k')", { tags: ['4k', 'hdr'] }, false)).toBe(true)
      expect(console.error).not.toHaveBeenCalled()
    })

    it('short-circuits conditional ternary (? :) and only evaluates the chosen branch', () => {
      expect(evaluateSafeExpression("url ? url.startsWith('http') : false", { url: '' }, true)).toBe(false)
      expect(evaluateSafeExpression("url ? url.startsWith('http') : false", { url: null }, true)).toBe(false)
      expect(evaluateSafeExpression("url ? url.startsWith('http') : false", { url: undefined }, true)).toBe(false)
      expect(evaluateSafeExpression("url ? url.startsWith('http') : false", { url: 'https://a.test' }, false)).toBe(
        true,
      )
      expect(evaluateSafeExpression("url ? 'valid' : missing.trim()", { url: 'ok', missing: null }, 'err')).toBe(
        'valid',
      )
      expect(console.error).not.toHaveBeenCalled()
    })

    it('short-circuits logical OR (||) and nullish coalescing (??)', () => {
      expect(evaluateSafeExpression('name || fallback.trim()', { name: 'mp', fallback: null }, 'err')).toBe('mp')
      expect(evaluateSafeExpression('count ?? missing.trim()', { count: 0, missing: null }, 'err')).toBe(0)
      expect(evaluateSafeExpression('title ?? missing.trim()', { title: '', missing: null }, 'err')).toBe('')
      expect(evaluateSafeExpression('title ?? fallback.trim()', { title: null, fallback: '  ok  ' }, 'err')).toBe('ok')
      expect(console.error).not.toHaveBeenCalled()
    })

    it('short-circuits optional chaining (?.) across chained member/method steps and arguments', () => {
      expect(evaluateSafeExpression("nested?.url.startsWith('http')", { nested: null }, true)).toBeUndefined()
      expect(evaluateSafeExpression('tags?.includes(other.trim())', { tags: null, other: null }, true)).toBeUndefined()
      expect(
        evaluateSafeExpression("nested?.url.startsWith('https')", { nested: { url: 'https://ok.test' } }, false),
      ).toBe(true)
      expect(console.error).not.toHaveBeenCalled()
    })

    it('still blocks forbidden identifiers and direct function calls even inside untaken branches', () => {
      expect(evaluateSafeExpression('false && alert(1)', {}, 'blocked')).toBe('blocked')
      expect(evaluateSafeExpression('true || constructor', {}, 'blocked')).toBe('blocked')
      expect(evaluateSafeExpression('true ? 1 : window.__proto__', {}, 'blocked')).toBe('blocked')
    })
  })

  describe('createSafeEventHandler', () => {
    it('binds custom single arrow parameter name to the incoming event payload', () => {
      const model: Record<string, unknown> = { mode: 'movie', nested: { value: '' }, count: 0 }

      const setMode = createSafeEventHandler('(val) => mode = val', model)
      expect(setMode).not.toBeNull()
      setMode?.('tv')
      expect(model.mode).toBe('tv')

      // 显式清空传入 undefined / null / 空串时应能正常写回
      setMode?.(undefined)
      expect(model.mode).toBeUndefined()

      const setNested = createSafeEventHandler("v => { nested.value = v || 'empty'; }", model)
      expect(setNested).not.toBeNull()
      setNested?.('custom')
      expect((model.nested as Record<string, unknown>).value).toBe('custom')
      setNested?.('')
      expect((model.nested as Record<string, unknown>).value).toBe('empty')

      const incCount = createSafeEventHandler('(delta) => count = count + delta', model)
      incCount?.(5)
      expect(model.count).toBe(5)
    })

    it('preserves semicolons, braces, arrows, and escaped quotes inside string literals', () => {
      const model: Record<string, unknown> = { note: '', tpl: '' }

      const h1 = createSafeEventHandler("note = 'a => {b}; c=1'", model)
      expect(h1).not.toBeNull()
      h1?.()
      expect(model.note).toBe('a => {b}; c=1')

      const h2 = createSafeEventHandler("(val) => { tpl = val ? \"ok => {yes};\" : 'it\\'s; {no}'; }", model)
      expect(h2).not.toBeNull()
      h2?.(true)
      expect(model.tpl).toBe('ok => {yes};')
      h2?.(false)
      expect(model.tpl).toBe("it's; {no}")
    })

    it('blocks multi-statements, chained assignments, nested arrows, forbidden params, and unterminated strings', () => {
      const model: Record<string, unknown> = { a: 0, b: 0 }

      expect(createSafeEventHandler('a = 1; b = 2', model)).toBeNull()
      expect(createSafeEventHandler('() => { a = 1; b = 2 }', model)).toBeNull()
      expect(createSafeEventHandler('a = b = 1', model)).toBeNull()
      expect(createSafeEventHandler('a = () => 1', model)).toBeNull()
      expect(createSafeEventHandler('(__proto__) => a = 1', model)).toBeNull()
      expect(createSafeEventHandler('(constructor) => a = 1', model)).toBeNull()
      expect(createSafeEventHandler("a = 'unterminated", model)).toBeNull()
      expect(createSafeEventHandler('__proto__.polluted = 1', model)).toBeNull()
    })
  })
})
