/**
 * Reading a CPU profile (`.cpuprofile`, the Chrome DevTools format the inspector's `Profiler.stop` returns) into
 * what a person can read without tools: which functions burned the time, by their own time and with what they
 * called, and what was running in a given moment (a stall). Pure: a profile in, numbers out.
 *
 * ## How a sample's time is counted
 *
 * The profiler samples the JavaScript thread about once a millisecond while it runs, and not at all while the loop
 * waits, so the gap before the first sample after an idle second is that second. Each sample is given the time since
 * the one before it, capped at `CAP_FACTOR` × the typical gap (and never under `CAP_FLOOR_US`): idle is not counted
 * as the work that ended it. Native calls (`readdirSync`, `statSync`, `JSON.parse`) are frames of their own, so a
 * synchronous walk of the disk is named with the function that made it (`syncFs`).
 *
 * ## Privacy
 *
 * A frame is a function's name and where its code is: this app's own source paths, relative (`tidyUrl`), or a
 * package under `node_modules`. Any other absolute path keeps only its last two segments, so a home folder never
 * appears. `tidyProfile` rewrites a profile's URLs the same way before it is written to disk.
 */

export interface CallFrame {
  functionName: string
  url: string
  /** 0-based. */
  lineNumber: number
  columnNumber: number
  scriptId?: string
}

export interface ProfileNode {
  id: number
  callFrame: CallFrame
  hitCount?: number
  children?: number[]
  positionTicks?: unknown
}

export interface CpuProfile {
  nodes: ProfileNode[]
  /** Microseconds, on the profiler's own clock. */
  startTime: number
  endTime: number
  samples: number[]
  /** Microseconds since the sample before (the first: since `startTime`). */
  timeDeltas: number[]
}

export interface FnTime {
  /** The function's name, or `(anonymous)`. */
  fn: string
  /** Where its code is: `server/base/x.ts:12`, `node_modules/zod`, or `(native)`. */
  where: string
  selfMs: number
  totalMs: number
  /** Of the busy time sampled, 0–1. */
  selfShare: number
  totalShare: number
}

export interface SyncFs {
  /** The native call: `readdirSync`, `statSync`, … */
  op: string
  /** The nearest frame of this app's own code that made it. */
  caller: string
  ms: number
}

export interface ProfileReading {
  /** Time the thread was sampled running, ms. */
  busyMs: number
  /** From the first sample's clock to the last, ms. */
  spanMs: number
  samples: number
  /** The typical gap between samples while busy, µs. */
  intervalUs: number
  /** Every function, by its own time, longest first. */
  bySelf: FnTime[]
  /** Every function, by its time with what it called, longest first. */
  byTotal: FnTime[]
  /** Synchronous disk and process calls, by the code that made them, longest first. */
  syncFs: SyncFs[]
  /**
   * What ran most between two moments on the profile's own clock (µs), as a stack from the outermost frame in:
   * null when no sample fell between them.
   */
  stackBetween(fromUs: number, toUs: number): { stack: string[]; share: number; samples: number } | null
}

const CAP_FACTOR = 5
const CAP_FLOOR_US = 10_000

/** Native calls that touch the disk or start a program synchronously: named with their caller (`syncFs`). */
const SYNC_CALL = /^(?:[a-z][A-Za-z]*Sync|spawnSync|execSync|execFileSync)$/

const HIDDEN = new Set(['(root)', '(program)', '(idle)', '(garbage collector)'])

/**
 * A frame's location, safe to share: relative under `appRoot` (this app's own source), `node_modules/<package>/…`,
 * a compiled binary's own module path as it is, or the last two segments of any other path.
 */
export function tidyUrl(url: string, appRoot: string | null = null): string {
  if (!url) return ''
  let path = url.startsWith('file://') ? decodeURIComponent(url.slice('file://'.length)) : url
  /* A compiled binary names its embedded modules under `/$bunfs/root/`: the app's own, as it was bundled. */
  const bunfs = path.indexOf('$bunfs/root/')
  if (bunfs >= 0) return path.slice(bunfs + '$bunfs/root/'.length) || 'bundle'
  const modules = path.lastIndexOf('/node_modules/')
  if (modules >= 0) return path.slice(modules + 1)
  if (appRoot) {
    const root = appRoot.endsWith('/') ? appRoot : `${appRoot}/`
    if (path.startsWith(root)) return path.slice(root.length)
  }
  if (!path.startsWith('/') && !/^[A-Za-z]:[\\/]/.test(path)) return path
  path = path.replace(/\\/g, '/')
  return path.split('/').filter(Boolean).slice(-2).join('/')
}

/** A frame said once: `name (where:line)`, or the name alone for a native one. */
export function frameSaid(frame: CallFrame, appRoot: string | null = null): { fn: string; where: string } {
  const fn = frame.functionName || '(anonymous)'
  const url = tidyUrl(frame.url, appRoot)
  if (!url) return { fn, where: '(native)' }
  return { fn, where: frame.lineNumber >= 0 ? `${url}:${frame.lineNumber + 1}` : url }
}

/** A copy of a profile whose URLs are tidied (`tidyUrl`): what is written to disk. */
export function tidyProfile(profile: CpuProfile, appRoot: string | null = null): CpuProfile {
  return { ...profile, nodes: profile.nodes.map((node) => ({ ...node, callFrame: { ...node.callFrame, url: tidyUrl(node.callFrame.url, appRoot) } })) }
}

function median(values: readonly number[]): number {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]!
}

/** Read a profile: see the file's comment for how time is counted. */
export function readProfile(profile: CpuProfile, appRoot: string | null = null): ProfileReading {
  const { sayNode, stackOf } = profileStacks(profile, appRoot)
  const deltas = profile.timeDeltas ?? []
  const samples = profile.samples ?? []
  /* The typical gap while busy: the median of the gaps, which idle gaps (few and long) do not move. */
  const intervalUs = median(deltas.filter((one) => one > 0))
  const cap = Math.max(CAP_FLOOR_US, intervalUs * CAP_FACTOR)

  const self = new Map<string, number>()
  const total = new Map<string, number>()
  const names = new Map<string, { fn: string; where: string }>()
  const fs = new Map<string, SyncFs>()
  const times: number[] = new Array(samples.length)
  const weights: number[] = new Array(samples.length)
  let clock = profile.startTime
  let busy = 0
  for (let i = 0; i < samples.length; i++) {
    const delta = deltas[i] ?? 0
    clock += delta
    times[i] = clock
    const weight = Math.min(Math.max(0, delta), cap)
    weights[i] = weight
    const id = samples[i]!
    const leaf = sayNode(id)
    if (leaf.hidden) continue
    busy += weight
    names.set(leaf.key, leaf)
    self.set(leaf.key, (self.get(leaf.key) ?? 0) + weight)
    const stack = stackOf(id)
    const counted = new Set<string>()
    for (const one of stack) {
      const frame = sayNode(one)
      if (counted.has(frame.key)) continue
      counted.add(frame.key)
      names.set(frame.key, frame)
      total.set(frame.key, (total.get(frame.key) ?? 0) + weight)
    }
    if (leaf.native && SYNC_CALL.test(leaf.fn)) {
      const caller = codeCaller(stack.map(sayNode))
      const key = `${leaf.fn}\u0000${caller}`
      const kept = fs.get(key) ?? { op: leaf.fn, caller, ms: 0 }
      kept.ms += weight / 1000
      fs.set(key, kept)
    }
  }

  const busyMs = busy / 1000
  const rows = (from: Map<string, number>): FnTime[] => fnRows(from === self ? 'self' : 'total', { names, self, total, busy })

  return {
    busyMs: round(busyMs),
    spanMs: round((profile.endTime - profile.startTime) / 1000),
    samples: samples.length,
    intervalUs: Math.round(intervalUs),
    bySelf: rows(self),
    byTotal: rows(total),
    syncFs: [...fs.values()].map((one) => ({ ...one, ms: round(one.ms) })).sort((a, b) => b.ms - a.ms),
    stackBetween(fromUs, toUs) {
      const count = new Map<number, number>()
      let all = 0
      for (let i = 0; i < samples.length; i++) {
        if (times[i]! < fromUs || times[i]! > toUs) continue
        const id = samples[i]!
        if (sayNode(id).hidden) continue
        all++
        count.set(id, (count.get(id) ?? 0) + 1)
      }
      if (!all) return null
      /* The stack most samples ended in; ties to the deeper one, which says more. */
      const [top, hits] = [...count].sort((a, b) => b[1] - a[1] || stackOf(b[0]).length - stackOf(a[0]).length)[0]!
      const stack = stackOf(top).map((id) => {
        const frame = sayNode(id)
        return frame.where === '(native)' ? frame.fn : `${frame.fn} (${frame.where})`
      })
      return { stack, share: round(hits / all, 3), samples: all }
    },
  }
}

/** The nearest frame below the leaf that is code, not another native call: whoever asked for the disk. Stack outermost first. */
function codeCaller(stack: readonly { fn: string; where: string; native: boolean }[]): string {
  for (let n = stack.length - 2; n >= 0; n--) {
    const frame = stack[n]!
    if (!frame.native) return `${frame.fn} (${frame.where})`
  }
  return '(top level)'
}

/** The functions' rows, by self or total time, with their shares of the busy time. */
function fnRows(
  by: 'self' | 'total',
  books: { names: Map<string, { fn: string; where: string }>; self: Map<string, number>; total: Map<string, number>; busy: number },
): FnTime[] {
  const { names, self, total, busy } = books
  return [...(by === 'self' ? self : total).keys()]
    .map((key) => {
      const name = names.get(key)!
      const selfUs = self.get(key) ?? 0
      const totalUs = total.get(key) ?? 0
      return {
        fn: name.fn,
        where: name.where,
        selfMs: round(selfUs / 1000),
        totalMs: round(totalUs / 1000),
        selfShare: busy ? round(selfUs / busy, 4) : 0,
        totalShare: busy ? round(totalUs / busy, 4) : 0,
      }
    })
    .sort((a, b) => (by === 'self' ? b.selfMs - a.selfMs : b.totalMs - a.totalMs))
}

function round(value: number, places = 1): number {
  const scale = 10 ** places
  return Math.round(value * scale) / scale
}

function profileStacks(profile: CpuProfile, appRoot: string | null) {
  const byId = new Map<number, ProfileNode>()
  const parent = new Map<number, number>()
  for (const node of profile.nodes) byId.set(node.id, node)
  for (const node of profile.nodes) for (const child of node.children ?? []) parent.set(child, node.id)

  const said = new Map<number, { key: string; fn: string; where: string; hidden: boolean; native: boolean }>()
  const sayNode = (id: number) => {
    let one = said.get(id)
    if (!one) {
      const frame = byId.get(id)?.callFrame ?? { functionName: '(unknown)', url: '', lineNumber: -1, columnNumber: -1 }
      const { fn, where } = frameSaid(frame, appRoot)
      one = { key: `${fn}\u0000${where}`, fn, where, hidden: HIDDEN.has(frame.functionName), native: !frame.url }
      said.set(id, one)
    }
    return one
  }
  /* A node's stack, outermost first, without the profiler's own frames; kept per node, as many samples share one. */
  const stacks = new Map<number, number[]>()
  const stackOf = (id: number): number[] => {
    let stack = stacks.get(id)
    if (!stack) {
      const up: number[] = []
      for (let at: number | undefined = id; at !== undefined; at = parent.get(at)) if (!sayNode(at).hidden) up.push(at)
      stack = up.reverse()
      stacks.set(id, stack)
    }
    return stack
  }

  return { sayNode, stackOf }
}
