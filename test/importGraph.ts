import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import ts from 'typescript'

/**
 * Every import in this repository's programs, read with the TypeScript parser: `import` and
 * `export … from` (type-only ones too), `import()`, `require()`, `import x = require()` and the
 * `import('…').T` of a type. `Bun.Transpiler.scanImports` drops what a type import names, and a
 * type is as much a dependency as a value is: it says which file has to be read to read this one.
 */

export const ROOT = resolve(import.meta.dir, '..')

export interface Import {
  /** The file it is in, from the repository's root. */
  from: string
  /** The specifier as written. */
  spec: string
  /** The file it names, from the root; null for a package. */
  to: string | null
}

const SOURCE = /\.(ts|tsx)$/

/** The TypeScript files under `dir` (from the root), from the root. */
export function sources(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(join(ROOT, dir))) {
    const path = `${dir}/${name}`
    if (statSync(join(ROOT, path)).isDirectory()) out.push(...sources(path))
    else if (SOURCE.test(name) && !name.endsWith('.d.ts')) out.push(path)
  }
  return out.sort()
}

/** Every specifier a file imports, in the order written. */
export function specifiers(file: string, text: string): string[] {
  const out: string[] = []
  const add = (node: ts.Node | undefined) => {
    if (node && ts.isStringLiteralLike(node)) out.push(node.text)
  }
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) add(node.moduleSpecifier)
    else if (ts.isExternalModuleReference(node)) add(node.expression)
    else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) add(node.argument.literal)
    else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) add(node.arguments[0])
    ts.forEachChild(node, visit)
  }
  visit(ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS))
  return out
}

/** Where a specifier points, from the root, when it is one of ours: relative, or `@/` for `src/` (tsconfig `paths`). */
export function named(from: string, spec: string): string | null {
  const path = spec.startsWith('@/') ? join(ROOT, 'src', spec.slice(2)) : spec.startsWith('.') ? resolve(ROOT, dirname(from), spec) : null
  return path === null ? null : relative(ROOT, path).split(sep).join('/')
}

/** The file on disk a specifier names, extension or `index` filled in as the bundler would; the bare path when there is none. */
export function onDisk(from: string, spec: string): string | null {
  const base = named(from, spec)
  if (base === null) return null
  for (const path of [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`]) {
    if (existsSync(join(ROOT, path)) && statSync(join(ROOT, path)).isFile()) return path
  }
  return base
}

export function importsOf(
  files: readonly string[],
  read: (file: string) => string = (file) => readFileSync(join(ROOT, file), 'utf8'),
  find: (from: string, spec: string) => string | null = onDisk,
): Import[] {
  return files.flatMap((from) => specifiers(from, read(from)).map((spec) => ({ from, spec, to: find(from, spec) })))
}

/** Each file and the files of ours it imports. */
export function graphOf(imports: readonly Import[]): Map<string, string[]> {
  const graph = new Map<string, Set<string>>()
  for (const one of imports) {
    if (one.to === null) continue
    if (!graph.has(one.from)) graph.set(one.from, new Set())
    graph.get(one.from)!.add(one.to)
  }
  return new Map([...graph].map(([from, to]) => [from, [...to]]))
}

/** The strongly connected components of more than one file, and the files that import themselves (Tarjan). */
export function cyclesOf(graph: ReadonlyMap<string, readonly string[]>): string[][] {
  let next = 0
  const index = new Map<string, number>()
  const low = new Map<string, number>()
  const stack: string[] = []
  const onStack = new Set<string>()
  const found: string[][] = []
  const visit = (v: string) => {
    index.set(v, next)
    low.set(v, next)
    next += 1
    stack.push(v)
    onStack.add(v)
    for (const w of graph.get(v) ?? []) {
      if (!index.has(w)) {
        visit(w)
        low.set(v, Math.min(low.get(v)!, low.get(w)!))
      } else if (onStack.has(w)) low.set(v, Math.min(low.get(v)!, index.get(w)!))
    }
    if (low.get(v) !== index.get(v)) return
    const component: string[] = []
    let w: string
    do {
      w = stack.pop()!
      onStack.delete(w)
      component.push(w)
    } while (w !== v)
    if (component.length > 1 || (graph.get(v) ?? []).includes(v)) found.push(component.sort())
  }
  for (const v of graph.keys()) if (!index.has(v)) visit(v)
  return found
}
