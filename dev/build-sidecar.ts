/**
 * Compile the host into one binary, with the page inside it, for the desktop app.
 *
 *   bun run build:sidecar [--target bun-darwin-arm64|bun-darwin-x64|…] [--out <path>]
 *
 * `--target` defaults to this machine, `--out` to `dist-sidecar/kehikko-host`.
 *
 * This is the ONLY place a built page exists, and it exists only inside the
 * binary. Development never serves one — see `run.sh` on the stale `dist` that
 * cost hours — so the page is built into a temporary directory, compiled in,
 * and the directory is removed. Nothing is left in the tree for a dev server to
 * find.
 *
 * How the page gets in: an entry module is generated beside the built files.
 * It imports each one `with { type: 'file' }`, which `bun build --compile`
 * embeds, hands the map to `server/page/page.ts`'s `embed`, and only then loads
 * `server/server.ts`. The server sees a page and knows it is bundled.
 *
 * The entry also hands over what changed for agents (`embedForAgents`), assembled here from
 * `FOR_AGENTS.md` and `for-agents/` (`server/agents/forAgents.ts`). Its numbers are counted in the
 * git history, so a shallow clone stops this script.
 *
 * ## The Bun inside it
 *
 * The binary IS a Bun — the one this script runs on — and the host builds
 * installed modules with it (`buildBun` in `server/modules/moduleBuilds.ts`). A
 * ready-built module needs `READY_BUILT_BUN` or later, so an older Bun is
 * refused here rather than shipped.
 *
 * ## Names kept, and a source map inside
 *
 * Minified for syntax only (`SIDECAR_FLAGS`), with the source map embedded: a CPU profile the host takes of itself
 * ("Record performance", `server/base/perfRecorder.ts`) and every stack trace in its log then name the function and
 * its source file and line (`server/base/spaceStore.ts:612`), not a mangled name on line 1 of the bundle. Measured on
 * Bun 1.4: names AND files only with whitespace kept; `--minify` (or `--minify-whitespace`) with a source map still
 * says bundle positions. It costs about 4 MB of an 87 MB binary.
 */
const SIDECAR_FLAGS = ['--minify-syntax', '--sourcemap'] as const
import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'

import * as asBunFile from '../server/base/asBun.ts'
import * as forAgentsFile from '../server/agents/forAgents.ts'
import { assembleForAgents } from '../server/agents/forAgents.ts'
import { olderBun, READY_BUILT_BUN } from '../server/modules/moduleBuilds.ts'
import { protocolFacts, protocolSaidWrongly } from './protocol-said.ts'

const ROOT = resolve(import.meta.dir, '..')

function usage(message: string): never {
  console.error(`build:sidecar: ${message}`)
  console.error('usage: bun run build:sidecar [--target <bun target>] [--out <path>]')
  process.exit(2)
}

function parse(argv: string[]): { target: string | null; out: string } {
  let target: string | null = null
  let out = join(ROOT, 'dist-sidecar', 'kehikko-host')
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    const [flag, inline] = arg.includes('=') ? [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)] : [arg, null]
    const value = () => {
      const v = inline ?? argv[++i]
      if (!v) usage(`${flag} needs a value`)
      return v
    }
    if (flag === '--target') target = value()
    else if (flag === '--out') out = resolve(process.cwd(), value())
    else usage(`unknown argument ${arg}`)
  }
  if (target !== null && !/^bun-[a-z0-9-]+$/.test(target)) usage(`${target} is not a bun target (e.g. bun-darwin-arm64)`)
  return { target, out }
}

function run(argv: string[]): void {
  console.error(`$ ${argv.join(' ')}`)
  const ran = Bun.spawnSync(argv, { cwd: ROOT, stdout: 'inherit', stderr: 'inherit', env: process.env })
  if (ran.exitCode !== 0) {
    console.error(`build:sidecar: ${argv.slice(0, 3).join(' ')} failed (${ran.exitCode})`)
    process.exit(ran.exitCode || 1)
  }
}

function filesUnder(dir: string): string[] {
  const found: string[] = []
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) found.push(...filesUnder(path))
    else found.push(path)
  }
  return found.sort()
}

const { target, out } = parse(process.argv.slice(2))
if (olderBun(Bun.version, READY_BUILT_BUN)) {
  console.error(`build:sidecar: this is Bun ${Bun.version}; the host is compiled with Bun ${READY_BUILT_BUN} or later, which it builds ready-built modules with. Update bun and run this again.`)
  process.exit(1)
}
/* The protocol the host will SAY is the one it is built with: a release that says an older one refuses modules its
   version promises (Kehikot 0.28.2, "needs Kehikot 0.28.2 or later (you have 0.28.2)"). See dev/protocol-said.ts. */
const protocolWrong = protocolSaidWrongly(protocolFacts(ROOT))
if (protocolWrong) {
  console.error(`build:sidecar: ${protocolWrong}`)
  process.exit(1)
}
console.error(`build:sidecar: compiling with Bun ${Bun.version} (ready-built modules need ${READY_BUILT_BUN} or later)`)
let forAgents: string
try {
  forAgents = await assembleForAgents(ROOT)
} catch (error) {
  console.error(`build:sidecar: what changed for agents could not be assembled: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
}
const work = mkdtempSync(join(tmpdir(), 'kehikko-sidecar-'))

try {
  const page = join(work, 'page')
  run([process.execPath, 'x', 'vite', 'build', '--outDir', page, '--emptyOutDir'])

  const files = filesUnder(page)
  if (!files.some((file) => relative(page, file) === 'index.html')) {
    console.error('build:sidecar: vite build produced no index.html')
    process.exit(1)
  }

  const notes = join(work, 'FOR_AGENTS.md')
  writeFileSync(notes, forAgents)

  /* The entry below imports these by name, in a string that no check reads: a name gone from its file
     would only fail the compile, late. Each is asked for here, and the files count as used whole. */
  const named: [Record<string, unknown>, string, string[]][] = [
    [asBunFile, 'server/base/asBun.ts', ['asBun', 'beBun']],
    [forAgentsFile, 'server/agents/forAgents.ts', ['embedForAgents']],
  ]
  for (const [file, path, names] of named) {
    for (const name of names) {
      if (typeof file[name] !== 'function') {
        console.error(`build:sidecar: ${path} has no ${name}, which the binary's entry imports`)
        process.exit(1)
      }
    }
  }

  const lines = [
    /* First: the binary given arguments is being asked to run a script, not to be a host
       (`server/base/asBun.ts`). It never reaches the server below. */
    `import { asBun, beBun } from ${JSON.stringify(join(ROOT, 'server', 'base', 'asBun.ts'))}`,
    `{ const args = asBun(process.argv, Bun.main); if (args) beBun(args) }`,
    `import { embed } from ${JSON.stringify(join(ROOT, 'server', 'page', 'page.ts'))}`,
    `import { embedForAgents } from ${JSON.stringify(join(ROOT, 'server', 'agents', 'forAgents.ts'))}`,
    `import forAgents from ${JSON.stringify(notes)} with { type: 'text' }`,
    'embedForAgents(forAgents)',
    ...files.map((file, i) => `import f${i} from ${JSON.stringify(file)} with { type: 'file' }`),
    'embed(new Map<string, string>([',
    ...files.map((file, i) => `  [${JSON.stringify('/' + relative(page, file).split(sep).join('/'))}, f${i}],`),
    ']))',
    /* The module host is this binary too (`server/supervisor/shared.ts`): told so (KEHIKOT_MODULE_HOST), it is that and not a host. */
    `if (process.env.KEHIKOT_MODULE_HOST || process.env.KEHIKOT_MODULE_HOST_SOCKET) await import(${JSON.stringify(join(ROOT, 'server', 'moduleHost', 'main.ts'))})`,
    `else await import(${JSON.stringify(join(ROOT, 'server', 'server.ts'))})`,
    '',
  ]
  const entry = join(work, 'sidecar-entry.ts')
  writeFileSync(entry, lines.join('\n'))

  mkdirSync(dirname(out), { recursive: true })
  run([
    process.execPath,
    'build',
    '--compile',
    ...SIDECAR_FLAGS,
    ...(target ? ['--target', target] : []),
    '--outfile',
    out,
    entry,
  ])
  /* The map is inside the binary; the copy Bun also writes beside it is nobody's. */
  rmSync(`${out}.map`, { force: true })
  console.error(`build:sidecar: ${out} (${files.length} page files embedded${target ? `, ${target}` : ''})`)
} finally {
  rmSync(work, { recursive: true, force: true })
}
