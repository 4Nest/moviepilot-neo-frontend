import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cwd } from 'node:process'
import { describe, expect, it } from 'vitest'

describe('mobile responsive input actions', () => {
  it('keeps trailing action controls and dropdown arrows visible while hiding decorative leading icons', () => {
    const commonStyles = readFileSync(resolve(cwd(), 'src/styles/common.scss'), 'utf8')

    expect(commonStyles).toContain('.app-responsive-input__native .v-field__prepend-inner')
    expect(commonStyles).toMatch(
      /\.app-responsive-input__native \.v-field__clearable,\s*\.app-responsive-input__native\s+\.v-field__append-inner:has\([\s\S]*?\.v-select__menu-icon[\s\S]*?\)\s*\{[\s\S]*?display: inline-flex;/,
    )
    expect(commonStyles).toContain('.v-autocomplete__menu-icon')
    expect(commonStyles).toContain('.v-combobox__menu-icon')
    expect(commonStyles).not.toContain('app-responsive-input--keep-append-action')
  })
})
