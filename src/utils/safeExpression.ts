import { openSafeExternalUrl } from '@/utils/safeUrl'

/**
 * 受限安全表达式求值器与白名单事件分发器，完全替代 `new Function` + `with`。
 * 通过「词法分析 → 轻量 AST → 短路求值」两阶段执行，仅允许基于给定 model 对象的只读属性访问、
 * 字面量、基础运算及有限字符串/数组只读方法，彻底阻断原型链逃逸、全局对象访问与任意代码执行。
 */

export type ExpressionContext = Record<string, unknown>

const MAX_EXPRESSION_LENGTH = 1024
const MAX_AST_DEPTH = 32
const EVAL_FAILED = Symbol('SAFE_EXPRESSION_EVAL_FAILED')

const FORBIDDEN_KEYS = new Set([
  '__proto__',
  'prototype',
  'constructor',
  '__defineGetter__',
  '__defineSetter__',
  '__lookupGetter__',
  '__lookupSetter__',
])

const RESERVED_LITERALS = new Set(['true', 'false', 'null', 'undefined'])

const ALLOWED_ARRAY_METHODS = new Set(['includes', 'indexOf', 'join'])
const ALLOWED_STRING_METHODS = new Set([
  'endsWith',
  'includes',
  'indexOf',
  'startsWith',
  'toLowerCase',
  'toUpperCase',
  'trim',
])

export class SafeExpressionError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SafeExpressionError'
  }
}

type TokenType = 'number' | 'string' | 'identifier' | 'operator' | 'punctuation' | 'eof'

interface Token {
  type: TokenType
  value: string
}

const MULTI_CHAR_OPERATORS = ['===', '!==', '==', '!=', '<=', '>=', '&&', '||', '??', '?.']
const SINGLE_CHAR_OPERATORS = new Set(['+', '-', '*', '/', '%', '!', '<', '>', '?', ':'])
const PUNCTUATION_CHARS = new Set(['(', ')', '[', ']', '.', ','])

type UnaryOp = '!' | '+' | '-' | 'typeof'
type LogicalOp = '&&' | '||' | '??'
type BinaryOp = '==' | '!=' | '===' | '!==' | '<' | '<=' | '>' | '>=' | 'in' | '+' | '-' | '*' | '/' | '%'

type ChainStep =
  | { kind: 'property'; name: string; optional: boolean }
  | { kind: 'computed'; index: ExprNode; optional: boolean }
  | { kind: 'method'; name: string; args: ExprNode[]; optional: boolean }

type ExprNode =
  | { kind: 'literal'; value: string | number | boolean | null | undefined }
  | { kind: 'identifier'; name: string }
  | { kind: 'array'; elements: ExprNode[] }
  | { kind: 'unary'; operator: UnaryOp; argument: ExprNode }
  | { kind: 'binary'; operator: BinaryOp; left: ExprNode; right: ExprNode }
  | { kind: 'logical'; operator: LogicalOp; left: ExprNode; right: ExprNode }
  | { kind: 'conditional'; test: ExprNode; consequent: ExprNode; alternate: ExprNode }
  | { kind: 'chain'; base: ExprNode; steps: ChainStep[] }

function readStringLiteral(source: string, startIndex: number): { value: string; nextIndex: number } {
  const quote = source[startIndex]
  const len = source.length
  let i = startIndex + 1
  let str = ''

  while (i < len) {
    const current = source[i]
    if (current === '\\') {
      i += 1
      if (i >= len) throw new SafeExpressionError('Unterminated escape sequence')
      const escaped = source[i]
      if (escaped === 'n') str += '\n'
      else if (escaped === 'r') str += '\r'
      else if (escaped === 't') str += '\t'
      else str += escaped
      i += 1
      continue
    }
    if (current === quote) {
      return { value: str, nextIndex: i + 1 }
    }
    str += current
    i += 1
  }

  throw new SafeExpressionError('Unterminated string literal')
}

function readNumberLiteral(source: string, startIndex: number): { value: string; nextIndex: number } {
  const len = source.length
  let i = startIndex
  let numStr = ''
  let hasDot = false

  while (i < len && (/[0-9]/.test(source[i]) || (!hasDot && source[i] === '.'))) {
    if (source[i] === '.') hasDot = true
    numStr += source[i]
    i += 1
  }

  if (i < len && (source[i] === 'e' || source[i] === 'E')) {
    numStr += source[i]
    i += 1
    if (i < len && (source[i] === '+' || source[i] === '-')) {
      numStr += source[i]
      i += 1
    }
    if (i >= len || !/[0-9]/.test(source[i])) {
      throw new SafeExpressionError('Invalid numeric exponent')
    }
    while (i < len && /[0-9]/.test(source[i])) {
      numStr += source[i]
      i += 1
    }
  }

  return { value: numStr, nextIndex: i }
}

function tokenize(source: string): Token[] {
  const tokens: Token[] = []
  let i = 0
  const len = source.length

  while (i < len) {
    const ch = source[i]

    if (/\s/.test(ch)) {
      i += 1
      continue
    }

    if (ch === "'" || ch === '"') {
      const literal = readStringLiteral(source, i)
      tokens.push({ type: 'string', value: literal.value })
      i = literal.nextIndex
      continue
    }

    if (/[0-9]/.test(ch) || (ch === '.' && i + 1 < len && /[0-9]/.test(source[i + 1]))) {
      const literal = readNumberLiteral(source, i)
      tokens.push({ type: 'number', value: literal.value })
      i = literal.nextIndex
      continue
    }

    const multiOp = MULTI_CHAR_OPERATORS.find(op => source.startsWith(op, i))
    if (multiOp) {
      tokens.push({ type: 'operator', value: multiOp })
      i += multiOp.length
      continue
    }

    if (SINGLE_CHAR_OPERATORS.has(ch)) {
      tokens.push({ type: 'operator', value: ch })
      i += 1
      continue
    }

    if (PUNCTUATION_CHARS.has(ch)) {
      tokens.push({ type: 'punctuation', value: ch })
      i += 1
      continue
    }

    if (/[A-Za-z_$]/.test(ch)) {
      let ident = ''
      while (i < len && /[A-Za-z0-9_$]/.test(source[i])) {
        ident += source[i]
        i += 1
      }
      tokens.push({ type: 'identifier', value: ident })
      continue
    }

    throw new SafeExpressionError(`Unexpected character: ${ch}`)
  }

  tokens.push({ type: 'eof', value: '' })
  return tokens
}

function isSafePropertyKey(key: PropertyKey): boolean {
  if (typeof key === 'symbol') return false
  return !FORBIDDEN_KEYS.has(String(key))
}

function readSafeOwnProperty(target: unknown, key: unknown): unknown {
  if (target === null || target === undefined) return undefined
  const propKey = String(key)
  if (!isSafePropertyKey(propKey)) {
    throw new SafeExpressionError(`Access to forbidden property: ${propKey}`)
  }

  if (Array.isArray(target) || typeof target === 'string') {
    if (propKey === 'length') return target.length
    if (/^\d+$/.test(propKey)) {
      return target[Number(propKey)]
    }
    return undefined
  }

  if (typeof target === 'object') {
    if (Object.prototype.hasOwnProperty.call(target, propKey)) {
      return (target as Record<string, unknown>)[propKey]
    }
    return undefined
  }

  return undefined
}

function invokeSafeMethod(receiver: unknown, methodName: string, args: unknown[]): unknown {
  if (!isSafePropertyKey(methodName)) {
    throw new SafeExpressionError(`Forbidden method call: ${methodName}`)
  }

  if (Array.isArray(receiver) && ALLOWED_ARRAY_METHODS.has(methodName)) {
    if (methodName === 'includes') return receiver.includes(args[0])
    if (methodName === 'indexOf') return receiver.indexOf(args[0])
    if (methodName === 'join') return receiver.join(args[0] === undefined ? ',' : String(args[0]))
  }

  if (typeof receiver === 'string' && ALLOWED_STRING_METHODS.has(methodName)) {
    const arg0 = args[0] === undefined ? '' : String(args[0])
    if (methodName === 'includes') return receiver.includes(arg0)
    if (methodName === 'startsWith') return receiver.startsWith(arg0)
    if (methodName === 'endsWith') return receiver.endsWith(arg0)
    if (methodName === 'indexOf') return receiver.indexOf(arg0)
    if (methodName === 'trim') return receiver.trim()
    if (methodName === 'toLowerCase') return receiver.toLowerCase()
    if (methodName === 'toUpperCase') return receiver.toUpperCase()
  }

  throw new SafeExpressionError(`Method call not allowed: ${methodName}`)
}

class SafeExpressionParser {
  private readonly tokens: Token[]
  private pos = 0
  private depth = 0

  constructor(tokens: Token[]) {
    this.tokens = tokens
  }

  parse(): ExprNode {
    const node = this.parseConditional()
    if (this.peek().type !== 'eof') {
      throw new SafeExpressionError(`Unexpected token: ${this.peek().value}`)
    }
    return node
  }

  private enterDepth() {
    this.depth += 1
    if (this.depth > MAX_AST_DEPTH) {
      throw new SafeExpressionError('Expression nesting exceeds limit')
    }
  }

  private leaveDepth() {
    this.depth -= 1
  }

  private peek(): Token {
    return this.tokens[this.pos]
  }

  private consume(): Token {
    const token = this.tokens[this.pos]
    this.pos += 1
    return token
  }

  private matchOperator(value: string): boolean {
    const token = this.peek()
    if (token.type === 'operator' && token.value === value) {
      this.pos += 1
      return true
    }
    return false
  }

  private matchPunctuation(value: string): boolean {
    const token = this.peek()
    if (token.type === 'punctuation' && token.value === value) {
      this.pos += 1
      return true
    }
    return false
  }

  private expectPunctuation(value: string) {
    if (!this.matchPunctuation(value)) {
      throw new SafeExpressionError(`Expected '${value}'`)
    }
  }

  private parseConditional(): ExprNode {
    this.enterDepth()
    try {
      const test = this.parseNullishOrLogicalOr()
      if (this.matchOperator('?')) {
        const consequent = this.parseConditional()
        if (!this.matchOperator(':')) {
          throw new SafeExpressionError("Expected ':' in conditional expression")
        }
        const alternate = this.parseConditional()
        return { kind: 'conditional', test, consequent, alternate }
      }
      return test
    } finally {
      this.leaveDepth()
    }
  }

  private parseNullishOrLogicalOr(): ExprNode {
    let left = this.parseLogicalAnd()
    while (this.peek().type === 'operator' && (this.peek().value === '||' || this.peek().value === '??')) {
      const operator = this.consume().value as '||' | '??'
      const right = this.parseLogicalAnd()
      left = { kind: 'logical', operator, left, right }
    }
    return left
  }

  private parseLogicalAnd(): ExprNode {
    let left = this.parseEquality()
    while (this.matchOperator('&&')) {
      const right = this.parseEquality()
      left = { kind: 'logical', operator: '&&', left, right }
    }
    return left
  }

  private parseEquality(): ExprNode {
    let left = this.parseRelational()
    while (
      this.peek().type === 'operator' &&
      (this.peek().value === '==' ||
        this.peek().value === '!=' ||
        this.peek().value === '===' ||
        this.peek().value === '!==')
    ) {
      const operator = this.consume().value as BinaryOp
      const right = this.parseRelational()
      left = { kind: 'binary', operator, left, right }
    }
    return left
  }

  private parseRelational(): ExprNode {
    let left = this.parseAdditive()
    while (
      (this.peek().type === 'operator' &&
        (this.peek().value === '<' ||
          this.peek().value === '<=' ||
          this.peek().value === '>' ||
          this.peek().value === '>=')) ||
      (this.peek().type === 'identifier' && this.peek().value === 'in')
    ) {
      const operator = this.consume().value as BinaryOp
      const right = this.parseAdditive()
      left = { kind: 'binary', operator, left, right }
    }
    return left
  }

  private parseAdditive(): ExprNode {
    let left = this.parseMultiplicative()
    while (this.peek().type === 'operator' && (this.peek().value === '+' || this.peek().value === '-')) {
      const operator = this.consume().value as BinaryOp
      const right = this.parseMultiplicative()
      left = { kind: 'binary', operator, left, right }
    }
    return left
  }

  private parseMultiplicative(): ExprNode {
    let left = this.parseUnary()
    while (
      this.peek().type === 'operator' &&
      (this.peek().value === '*' || this.peek().value === '/' || this.peek().value === '%')
    ) {
      const operator = this.consume().value as BinaryOp
      const right = this.parseUnary()
      left = { kind: 'binary', operator, left, right }
    }
    return left
  }

  private parseUnary(): ExprNode {
    const token = this.peek()
    if (token.type === 'operator' && (token.value === '!' || token.value === '+' || token.value === '-')) {
      this.consume()
      return { kind: 'unary', operator: token.value, argument: this.parseUnary() }
    }
    if (token.type === 'identifier' && token.value === 'typeof') {
      this.consume()
      return { kind: 'unary', operator: 'typeof', argument: this.parseUnary() }
    }
    return this.parseMemberAndCall()
  }

  private parseMemberAndCall(): ExprNode {
    const base = this.parsePrimary()
    const steps: ChainStep[] = []

    while (true) {
      const token = this.peek()

      // 属性访问：a.b 或 a?.b
      if (
        (token.type === 'punctuation' && token.value === '.') ||
        (token.type === 'operator' && token.value === '?.')
      ) {
        const optional = token.value === '?.'
        this.consume()

        // 支持可选下标访问 a?.[expr]
        if (optional && this.matchPunctuation('[')) {
          const index = this.parseConditional()
          this.expectPunctuation(']')
          steps.push({ kind: 'computed', index, optional: true })
          continue
        }

        const propToken = this.peek()
        if (propToken.type !== 'identifier') {
          throw new SafeExpressionError(`Expected property name after '${token.value}'`)
        }
        this.consume()
        const propName = propToken.value
        if (!isSafePropertyKey(propName)) {
          throw new SafeExpressionError(`Access to forbidden property: ${propName}`)
        }

        // 检查紧随其后的白名单方法调用：a.includes(x) / a?.includes(x)
        if (this.matchPunctuation('(')) {
          const args = this.parseCallArguments()
          steps.push({ kind: 'method', name: propName, args, optional })
          continue
        }

        steps.push({ kind: 'property', name: propName, optional })
        continue
      }

      // 计算下标访问：a[expr]
      if (this.matchPunctuation('[')) {
        const index = this.parseConditional()
        this.expectPunctuation(']')
        steps.push({ kind: 'computed', index, optional: false })
        continue
      }

      // 明确拒绝任意直接函数调用：foo(...)
      if (token.type === 'punctuation' && token.value === '(') {
        throw new SafeExpressionError('Direct function invocation is not allowed')
      }

      break
    }

    return steps.length > 0 ? { kind: 'chain', base, steps } : base
  }

  private parseCallArguments(): ExprNode[] {
    const args: ExprNode[] = []
    if (this.matchPunctuation(')')) {
      return args
    }
    while (true) {
      args.push(this.parseConditional())
      if (this.matchPunctuation(',')) {
        continue
      }
      this.expectPunctuation(')')
      break
    }
    return args
  }

  private parsePrimary(): ExprNode {
    const token = this.peek()

    if (token.type === 'number') {
      this.consume()
      return { kind: 'literal', value: Number(token.value) }
    }

    if (token.type === 'string') {
      this.consume()
      return { kind: 'literal', value: token.value }
    }

    if (token.type === 'identifier') {
      this.consume()
      if (token.value === 'true') return { kind: 'literal', value: true }
      if (token.value === 'false') return { kind: 'literal', value: false }
      if (token.value === 'null') return { kind: 'literal', value: null }
      if (token.value === 'undefined') return { kind: 'literal', value: undefined }
      if (!isSafePropertyKey(token.value)) {
        throw new SafeExpressionError(`Access to forbidden identifier: ${token.value}`)
      }
      return { kind: 'identifier', name: token.value }
    }

    if (this.matchPunctuation('(')) {
      const inner = this.parseConditional()
      this.expectPunctuation(')')
      return inner
    }

    if (this.matchPunctuation('[')) {
      const elements: ExprNode[] = []
      if (!this.matchPunctuation(']')) {
        while (true) {
          elements.push(this.parseConditional())
          if (this.matchPunctuation(',')) {
            if (this.peek().type === 'punctuation' && this.peek().value === ']') {
              this.consume()
              break
            }
            continue
          }
          this.expectPunctuation(']')
          break
        }
      }
      return { kind: 'array', elements }
    }

    throw new SafeExpressionError(`Unexpected token: ${token.value || token.type}`)
  }
}

function evaluateBinaryOperator(operator: BinaryOp, left: unknown, right: unknown): unknown {
  if (operator === '==') return left == right
  if (operator === '!=') return left != right
  if (operator === '===') return left === right
  if (operator === '!==') return left !== right
  if (operator === '<') return (left as number | string) < (right as number | string)
  if (operator === '<=') return (left as number | string) <= (right as number | string)
  if (operator === '>') return (left as number | string) > (right as number | string)
  if (operator === '>=') return (left as number | string) >= (right as number | string)
  if (operator === 'in') {
    const propKey = String(left)
    if (!isSafePropertyKey(propKey)) {
      throw new SafeExpressionError(`Access to forbidden property: ${propKey}`)
    }
    return (
      right !== null &&
      right !== undefined &&
      typeof right === 'object' &&
      Object.prototype.hasOwnProperty.call(right, propKey)
    )
  }
  if (operator === '+') {
    if (typeof left === 'string' || typeof right === 'string') {
      return String(left ?? '') + String(right ?? '')
    }
    return Number(left) + Number(right)
  }
  if (operator === '-') return Number(left) - Number(right)
  if (operator === '*') return Number(left) * Number(right)
  if (operator === '/') return Number(left) / Number(right)
  return Number(left) % Number(right)
}

function evaluateChainNode(node: Extract<ExprNode, { kind: 'chain' }>, context: ExpressionContext): unknown {
  let current = evaluateAstNode(node.base, context)

  for (const step of node.steps) {
    // 遵循 JS 可选链短路语义：一旦在 `?.` 处遇到 null/undefined，直接终止整条成员/方法链求值
    if (step.optional && (current === null || current === undefined)) {
      return undefined
    }

    if (step.kind === 'property') {
      current = readSafeOwnProperty(current, step.name)
    } else if (step.kind === 'computed') {
      const indexVal = evaluateAstNode(step.index, context)
      current = readSafeOwnProperty(current, indexVal)
    } else {
      const args = step.args.map(arg => evaluateAstNode(arg, context))
      current = invokeSafeMethod(current, step.name, args)
    }
  }

  return current
}

function evaluateAstNode(node: ExprNode, context: ExpressionContext): unknown {
  if (node.kind === 'literal') return node.value
  if (node.kind === 'identifier') return readSafeOwnProperty(context, node.name)
  if (node.kind === 'array') return node.elements.map(item => evaluateAstNode(item, context))

  if (node.kind === 'unary') {
    const operand = evaluateAstNode(node.argument, context)
    if (node.operator === '!') return !operand
    if (node.operator === '+') return Number(operand)
    if (node.operator === '-') return -Number(operand)
    return typeof operand
  }

  if (node.kind === 'logical') {
    const left = evaluateAstNode(node.left, context)
    if (node.operator === '&&') return left ? evaluateAstNode(node.right, context) : left
    if (node.operator === '||') return left || evaluateAstNode(node.right, context)
    return left !== null && left !== undefined ? left : evaluateAstNode(node.right, context)
  }

  if (node.kind === 'conditional') {
    return evaluateAstNode(node.test, context)
      ? evaluateAstNode(node.consequent, context)
      : evaluateAstNode(node.alternate, context)
  }

  if (node.kind === 'binary') {
    const left = evaluateAstNode(node.left, context)
    const right = evaluateAstNode(node.right, context)
    return evaluateBinaryOperator(node.operator, left, right)
  }

  return evaluateChainNode(node, context)
}

/**
 * 安全求值插件表单表达式。失败或遇到非法操作时返回 fallback。
 */
export function evaluateSafeExpression(
  expression: string,
  context: ExpressionContext,
  fallback: unknown = undefined,
): unknown {
  if (typeof expression !== 'string') return fallback
  const trimmed = expression.trim()
  if (!trimmed || trimmed.length > MAX_EXPRESSION_LENGTH) return fallback

  try {
    const tokens = tokenize(trimmed)
    const ast = new SafeExpressionParser(tokens).parse()
    return evaluateAstNode(ast, context)
  } catch (error) {
    console.error('表单表达式求值错误:', error)
    return fallback
  }
}

/**
 * 白名单事件动作定义（结构化声明式动作，替代插件 JSON 中不安全的字符串函数）。
 */
export interface SafeEventActionConfig {
  action: 'set' | 'toggle' | 'reset' | 'openUrl'
  field?: string
  value?: unknown
  url?: string
}

const IDENTIFIER_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/

/**
 * 判断索引 i 处的 `=` 是否为独立赋值运算符（排除 `==`、`===`、`!=`、`<=`、`>=`、`=>`）。
 */
function isStandaloneAssignmentEquals(source: string, index: number): boolean {
  if (source[index] !== '=') return false
  const prev = index > 0 ? source[index - 1] : ''
  const next = index + 1 < source.length ? source[index + 1] : ''
  return prev !== '=' && prev !== '!' && prev !== '<' && prev !== '>' && next !== '=' && next !== '>'
}

/**
 * 扫描引号外的顶层字符，查找位于任意独立赋值 `=` 之前的首个 `=>` 索引。
 * 若字符串字面量未闭合，返回 `{ valid: false, arrowIndex: -1 }`。
 */
function findLeadingArrowOutsideStrings(source: string): { valid: boolean; arrowIndex: number } {
  let quote: "'" | '"' | null = null
  let arrowIndex = -1

  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i]
    if (quote) {
      if (ch === '\\') {
        i += 1
        if (i >= source.length) return { valid: false, arrowIndex: -1 }
      } else if (ch === quote) {
        quote = null
      }
      continue
    }

    if (ch === "'" || ch === '"') {
      quote = ch
      continue
    }

    if (arrowIndex === -1 && ch === '=' && source[i + 1] === '>') {
      arrowIndex = i
      i += 1
      continue
    }

    if (arrowIndex === -1 && isStandaloneAssignmentEquals(source, i)) {
      // 在遇到任何箭头之前已经遇到赋值号，说明整体不是箭头函数，继续校验剩余引号闭合性
      arrowIndex = -2
    }
  }

  if (quote !== null) return { valid: false, arrowIndex: -1 }
  return { valid: true, arrowIndex: arrowIndex >= 0 ? arrowIndex : -1 }
}

/**
 * 校验并提取单参数或零参数箭头函数的参数名。
 */
function parseArrowParamName(paramsPart: string): { valid: boolean; paramName: string | null } {
  let candidate = paramsPart
  if (paramsPart.startsWith('(') && paramsPart.endsWith(')')) {
    candidate = paramsPart.slice(1, -1).trim()
    if (!candidate) return { valid: true, paramName: null }
  }

  if (!IDENTIFIER_RE.test(candidate) || !isSafePropertyKey(candidate) || RESERVED_LITERALS.has(candidate)) {
    return { valid: false, paramName: null }
  }
  return { valid: true, paramName: candidate }
}

/**
 * 扫描赋值体引号外字符：阻断多语句（`;`）、代码块（`{`/`}`）、嵌套箭头（`=>`）及链式赋值，
 * 同时安全跳过字符串字面量内部的 `;`/`{`/`}`/`=>`/`=`。
 */
function findAssignmentEqualsOutsideStrings(body: string): number {
  let quote: "'" | '"' | null = null
  let eqIndex = -1

  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i]
    if (quote) {
      if (ch === '\\') {
        i += 1
        if (i >= body.length) return -1
      } else if (ch === quote) {
        quote = null
      }
      continue
    }

    if (ch === "'" || ch === '"') {
      quote = ch
      continue
    }

    if (ch === ';' || ch === '{' || ch === '}') {
      return -1
    }

    if (ch === '=' && body[i + 1] === '>') {
      return -1
    }

    if (isStandaloneAssignmentEquals(body, i)) {
      if (eqIndex !== -1) return -1
      eqIndex = i
    }
  }

  if (quote !== null) return -1
  return eqIndex
}

/**
 * 线性解析受限的简单赋值语句（支持 `field = expr`、`(val) => field = val`、`val => { field = val }`），
 * 跳过字符串字面量内的 `;`/`{`/`}`/`=>`，严格阻断多语句、链式赋值与危险路径。
 */
function parseSimpleAssignment(raw: string): { fieldPath: string; rhsExpr: string; paramName: string | null } | null {
  let body = raw.trim()
  if (!body || body.length > MAX_EXPRESSION_LENGTH) return null

  const arrowScan = findLeadingArrowOutsideStrings(body)
  if (!arrowScan.valid) return null

  let paramName: string | null = null
  if (arrowScan.arrowIndex !== -1) {
    const paramsPart = body.slice(0, arrowScan.arrowIndex).trim()
    const parsedParam = parseArrowParamName(paramsPart)
    if (!parsedParam.valid) return null
    paramName = parsedParam.paramName
    body = body.slice(arrowScan.arrowIndex + 2).trim()
  }

  if (body.startsWith('{')) {
    if (!body.endsWith('}')) return null
    body = body.slice(1, -1).trim()
  }

  if (body.endsWith(';')) {
    body = body.slice(0, -1).trim()
  }

  if (!body) return null

  const eqIndex = findAssignmentEqualsOutsideStrings(body)
  if (eqIndex <= 0) return null

  const fieldPath = body.slice(0, eqIndex).trim()
  const rhsExpr = body.slice(eqIndex + 1).trim()
  if (!fieldPath || !rhsExpr) return null

  const segments = fieldPath.split('.')
  if (!segments.length || segments.some(seg => !IDENTIFIER_RE.test(seg) || !isSafePropertyKey(seg))) {
    return null
  }

  return { fieldPath, rhsExpr, paramName }
}

function assignSafeFieldPath(model: ExpressionContext, fieldPath: string, value: unknown): boolean {
  const segments = fieldPath.split('.').filter(Boolean)
  if (!segments.length) return false
  if (segments.some(seg => !isSafePropertyKey(seg))) return false

  let current: Record<string, unknown> = model
  for (let i = 0; i < segments.length - 1; i += 1) {
    const seg = segments[i]
    const next = current[seg]
    if (!next || typeof next !== 'object' || Array.isArray(next)) {
      return false
    }
    current = next as Record<string, unknown>
  }

  const lastKey = segments[segments.length - 1]
  current[lastKey] = value
  return true
}

function readSafeFieldPath(model: ExpressionContext, fieldPath: string): unknown {
  const segments = fieldPath.split('.').filter(Boolean)
  let current: unknown = model
  for (const seg of segments) {
    if (!isSafePropertyKey(seg)) return undefined
    current = readSafeOwnProperty(current, seg)
  }
  return current
}

function isSafeEventActionConfig(value: unknown): value is SafeEventActionConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const action = (value as Record<string, unknown>).action
  return action === 'set' || action === 'toggle' || action === 'reset' || action === 'openUrl'
}

/**
 * 为插件表单事件创建白名单分发处理器，完全杜绝任意 JS 执行。
 * 支持：
 * 1) 宿主传入的函数回调；
 * 2) 结构化白名单动作对象（set / toggle / reset / openUrl）；
 * 3) 受限简单赋值表达式字符串（如 `enabled = !enabled`、`(val) => mode = val`、`() => { mode = 'tv' }`）。
 */
export function createSafeEventHandler(
  handlerConfig: unknown,
  model: ExpressionContext,
): ((...args: unknown[]) => unknown) | null {
  if (typeof handlerConfig === 'function') {
    return handlerConfig as (...args: unknown[]) => unknown
  }

  if (isSafeEventActionConfig(handlerConfig)) {
    return () => {
      if (handlerConfig.action === 'openUrl') {
        openSafeExternalUrl(handlerConfig.url)
        return
      }
      if (!handlerConfig.field) return
      if (handlerConfig.action === 'toggle') {
        const current = readSafeFieldPath(model, handlerConfig.field)
        assignSafeFieldPath(model, handlerConfig.field, !current)
        return
      }
      if (handlerConfig.action === 'reset') {
        assignSafeFieldPath(model, handlerConfig.field, handlerConfig.value ?? '')
        return
      }
      if (handlerConfig.action === 'set') {
        const rawValue = handlerConfig.value
        const resolved =
          typeof rawValue === 'string' && rawValue.startsWith('{{') && rawValue.endsWith('}}')
            ? evaluateSafeExpression(rawValue.slice(2, -2), model, undefined)
            : rawValue
        assignSafeFieldPath(model, handlerConfig.field, resolved)
      }
    }
  }

  if (typeof handlerConfig === 'string') {
    const trimmed = handlerConfig.trim()
    const parsed = parseSimpleAssignment(trimmed)
    if (!parsed) {
      console.error('已拦截不安全的插件事件处理表达式:', trimmed)
      return null
    }
    const { fieldPath, rhsExpr, paramName } = parsed
    return (...args: unknown[]) => {
      const [event] = args
      const evalContext: ExpressionContext = paramName ? { ...model, event, [paramName]: event } : { ...model, event }
      const nextValue = evaluateSafeExpression(rhsExpr, evalContext, EVAL_FAILED)
      if (nextValue === EVAL_FAILED) {
        return
      }
      assignSafeFieldPath(model, fieldPath, nextValue)
    }
  }

  return null
}
