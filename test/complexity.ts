import ts from 'typescript'

/**
 * How hard each function of the source is to read: its cognitive complexity and its length, read
 * with the TypeScript parser. Every function is counted in its own right, and what a nested one
 * scores is part of what holds it too, one level deeper.
 *
 * The score goes up by one for each `if`, loop, `switch`, `catch` and `? :`, and by one more for
 * every level it is nested; by one for an `else` and an `else if`; and by one for each run of the
 * same `&&`, `||` or `??`.
 *
 * `judge` holds the scores to a limit and to the baseline of what was over it already.
 */

/** One function as it stands in the source. */
export interface Measured {
  file: string
  /** Its declared name, after the names of the functions and the class it is in: `placeDesk > route`, `Conversation.receive`. */
  name: string
  line: number
  lines: number
  /** How many functions it is inside of; 0 for a top-level one and for a method of a top-level class. */
  depth: number
  score: number
}

/** One function that was over the limit when the guard came, and the score it may not exceed. */
export interface Allowed {
  file: string
  name: string
  score: number
}

type Fn = ts.FunctionDeclaration | ts.MethodDeclaration | ts.ArrowFunction | ts.FunctionExpression | ts.ConstructorDeclaration | ts.AccessorDeclaration

const isFn = (node: ts.Node): node is Fn =>
  ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node) || ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isConstructorDeclaration(node) || ts.isAccessor(node)

const isLogical = (node: ts.Node): node is ts.BinaryExpression =>
  ts.isBinaryExpression(node) && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(node.operatorToken.kind)

const isNesting = (node: ts.Node): boolean =>
  ts.isSwitchStatement(node) || ts.isIterationStatement(node, false) || ts.isCatchClause(node) || ts.isConditionalExpression(node)

/** One for each run of the same operator in a chain. What is in parentheses is a chain of its own. */
function runsOf(chain: ts.BinaryExpression): number {
  const ops: ts.SyntaxKind[] = []
  const flat = (node: ts.Node): void => {
    if (!isLogical(node)) return
    flat(node.left)
    ops.push(node.operatorToken.kind)
    flat(node.right)
  }
  flat(chain)
  return ops.filter((op, i) => op !== ops[i - 1]).length
}

/** The cognitive complexity of one function, the ones inside it included. */
export function scoreOf(fn: ts.Node): number {
  let score = 0
  const inside = (node: ts.Node, nesting: number): void => node.forEachChild((child) => walk(child, nesting))
  const walk = (node: ts.Node, nesting: number): void => {
    if (ts.isIfStatement(node)) return branch(node, nesting)
    if (isFn(node)) return inside(node, nesting + 1)
    if (isNesting(node)) {
      score += 1 + nesting
      return inside(node, nesting + 1)
    }
    if (isLogical(node) && !isLogical(node.parent)) score += runsOf(node)
    inside(node, nesting)
  }
  const branch = (node: ts.IfStatement, nesting: number): void => {
    const elseIf = ts.isIfStatement(node.parent) && node.parent.elseStatement === node
    score += elseIf ? 1 : 1 + nesting
    walk(node.expression, nesting)
    walk(node.thenStatement, nesting + 1)
    if (!node.elseStatement) return
    if (ts.isIfStatement(node.elseStatement)) return walk(node.elseStatement, nesting)
    score += 1
    walk(node.elseStatement, nesting + 1)
  }
  inside(fn, 0)
  return score
}

/** A name or an expression as one short line. */
const short = (node: ts.Node) => node.getText().replace(/\s+/g, ' ').slice(0, 40)

/** What a function stands in, past what says nothing of its name: parentheses, `as`, `satisfies`, `!`. */
function holderOf(node: ts.Node): ts.Node {
  let at = node.parent
  while (ts.isParenthesizedExpression(at) || ts.isAsExpression(at) || ts.isSatisfiesExpression(at) || ts.isNonNullExpression(at)) at = at.parent
  return at
}

/** The name a value is declared or assigned under, given what it stands in; null when it is under none. */
function declaredIn(holder: ts.Node): string | null {
  if (ts.isVariableDeclaration(holder) || ts.isPropertyAssignment(holder) || ts.isPropertyDeclaration(holder) || ts.isJsxAttribute(holder)) return short(holder.name)
  if (ts.isBinaryExpression(holder) && holder.operatorToken.kind === ts.SyntaxKind.EqualsToken) return short(holder.left)
  if (ts.isJsxExpression(holder)) return declaredIn(holder.parent)
  return null
}

/** What is called, without the source of a chain before it: `rows.map(…)`, and `.then(…)` of a longer one. */
function calledAs(call: ts.CallExpression | ts.NewExpression): string {
  const callee = call.expression
  if (!ts.isPropertyAccessExpression(callee)) return `${short(callee)}(…)`
  let at: ts.Node = callee
  while (ts.isPropertyAccessExpression(at)) at = at.expression
  return ts.isIdentifier(at) || at.kind === ts.SyntaxKind.ThisKeyword ? `${short(callee)}(…)` : `.${short(callee.name)}(…)`
}

/** A function's or class's own name, or the one it is declared under, itself or through one call (`const pick = useCallback(…)`). */
function ownName(node: Fn | ts.ClassLikeDeclaration): string {
  if (ts.isConstructorDeclaration(node)) return 'constructor'
  if (node.name) return short(node.name)
  const holder = holderOf(node)
  if (!ts.isCallExpression(holder) && !ts.isNewExpression(holder)) return declaredIn(holder) ?? '<anonymous>'
  const passed = holder.arguments?.some((argument) => argument.pos <= node.pos && node.end <= argument.end) ?? false
  return declaredIn(holderOf(holder)) ?? (passed ? calledAs(holder) : '<anonymous>')
}

/** Every function of one file, in the order written. */
export function measure(file: string, text: string): Measured[] {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const lineAt = (pos: number) => sf.getLineAndCharacterOfPosition(pos).line + 1
  const found: Measured[] = []
  const visit = (node: ts.Node, within: string, depth: number): void => {
    if (ts.isClassLike(node)) return node.forEachChild((child) => visit(child, `${within}${ownName(node)}.`, depth))
    if (!isFn(node)) return node.forEachChild((child) => visit(child, within, depth))
    const name = within + ownName(node)
    const line = lineAt(node.getStart(sf))
    found.push({ file, name, line, lines: lineAt(node.end) - line + 1, depth, score: scoreOf(node) })
    node.forEachChild((child) => visit(child, `${name} > `, depth + 1))
  }
  visit(sf, '', 0)
  return found
}

/** The order of the baseline: by file, then name, the highest score first. Not by locale, so every machine agrees. */
function inOrder(a: Allowed, b: Allowed): number {
  if (a.file !== b.file) return a.file < b.file ? -1 : 1
  if (a.name !== b.name) return a.name < b.name ? -1 : 1
  return b.score - a.score
}

/** One entry as the baseline writes it, a line of its own: a raised score is one changed line in a review. */
export const entryLine = ({ file, name, score }: Allowed) => JSON.stringify({ file, name, score })

/** The whole baseline file. */
export const baselineText = (entries: readonly Allowed[]) => `[\n${[...entries].sort(inOrder).map((one) => `  ${entryLine(one)}`).join(',\n')}\n]\n`

export interface Judgement {
  /** What fails the guard, each a sentence to act on. */
  failures: string[]
  /** What may be tidied: scores that fell, functions that moved. */
  notes: string[]
}

interface Pair {
  now: Measured
  was: Allowed
}

const BASELINE = 'test/complexity-baseline.json'
const SPLIT = 'Split it: move a branch, a loop body or a nested function into a named function of its own, or return early instead of nesting.'
const DELIBERATELY = `${BASELINE} is not the way round this: an entry is added or raised only by a deliberate edit, with its reason in the pull request.`

const placeOf = ({ file, name }: Allowed) => `${file}\n${name}`
const lastName = ({ name }: Allowed) => name.split(' > ').pop()

/**
 * Each entry with the function it is about. Two of one name in one file (two anonymous callbacks,
 * say) are told apart by rank, the highest score with the highest entry. A function that moved to
 * another file is the same one when it can be no other: the only one over the limit of its name
 * without an entry, and the only entry of that name whose own file has no such function any more.
 */
function matched(over: readonly Measured[], baseline: readonly Allowed[], here: ReadonlySet<string>): Pair[] {
  const highest = (a: Allowed, b: Allowed) => b.score - a.score
  const entries = Map.groupBy([...baseline].sort(highest), placeOf)
  const pairs: Pair[] = []
  const without: Measured[] = []
  for (const now of [...over].sort(highest)) {
    const was = entries.get(placeOf(now))?.shift()
    if (was) pairs.push({ now, was })
    else without.push(now)
  }
  const gone = Map.groupBy([...entries.values()].flat().filter((one) => !here.has(placeOf(one))), (one) => one.name)
  for (const [name, functions] of Map.groupBy(without, (one) => one.name)) {
    const left = gone.get(name) ?? []
    if (functions.length === 1 && left.length === 1) pairs.push({ now: functions[0]!, was: left[0]! })
  }
  return pairs
}

/** The functions as they stand, held to the limit and the baseline. */
export function judge(functions: readonly Measured[], baseline: readonly Allowed[], limit: number): Judgement {
  const here = new Set(functions.map(placeOf))
  const over = functions.filter((one) => one.score > limit)
  const pairs = matched(over, baseline, here)
  const paired = new Set<Allowed>(pairs.flatMap(({ now, was }) => [now, was]))
  const stale = baseline.filter((one) => !paired.has(one))
  const gone = stale.filter((one) => !here.has(placeOf(one)))
  const at = ({ name, file, line, lines }: Measured) => `${name} (${file}:${line}, ${lines} lines)`

  const grownText = ({ now, was }: Pair) => `${at(now)} scores ${now.score}; the limit is ${limit}, and the baseline holds this one to ${was.score}. ${SPLIT} ${DELIBERATELY}`
  const freshText = (now: Measured) => {
    const before = gone.filter((one) => one.file === now.file || lastName(one) === lastName(now)).map((one) => `${one.name} (${one.file}, ${one.score})`)
    const renamed = before.length ? ` If it is ${before.join(' or ')} renamed, rename that entry and leave its score.` : ''
    return `${at(now)} scores ${now.score}; the limit is ${limit}, and it is not on the baseline. ${SPLIT} ${DELIBERATELY}${renamed}`
  }
  const staleText = (was: Allowed) => {
    const why = gone.includes(was) ? `there is no such function in ${was.file} now` : `it is not over the limit of ${limit} now`
    return `${was.name} (${was.file}) is on the baseline at ${was.score}, and ${why}. Delete its entry from ${BASELINE}, so the list only shrinks${gone.includes(was) ? ' (or rename it, if the function was renamed)' : ''}.`
  }
  return {
    failures: [
      ...pairs.filter(({ now, was }) => now.score > was.score).map(grownText),
      ...over.filter((one) => !paired.has(one)).map(freshText),
      ...stale.map(staleText),
    ],
    notes: [
      ...pairs.filter(({ now, was }) => now.file !== was.file).map(({ now, was }) => `${now.name} moved from ${was.file} to ${now.file}; its baseline entry can follow it.`),
      ...pairs.filter(({ now, was }) => now.score < was.score).map(({ now, was }) => `${at(now)} scores ${now.score}; its baseline can be lowered from ${was.score}: ${entryLine(now)}`),
    ],
  }
}
