import type { TrafficCall } from 'kehikot-module-protocol'

import type { FnTime, SyncFs } from './cpuProfile.ts'
import { heapSaid } from './loopStalls.ts'
import type { ProjectSize } from './projectSize.ts'
import type { TimerRow } from './timerBooks.ts'

/**
 * What a performance recording found, as numbers (`summary.json`) and as text a person pastes into an issue
 * (`summary.md`). Pure: the recorder (`perfRecorder.ts`) gathers, this says.
 *
 * Nothing here holds what a person wrote: routes are the host's own words for them (`routeReason`), traffic is
 * counted by who and why, never by path or body, and a project is counts and bytes under its top-level folders.
 */

/** How many functions each table names. */
export const TOP_FUNCTIONS = 30

export interface Timing {
  count: number
  p50: number
  p95: number
  max: number
  total: number
}

export interface StallSeen {
  /** When the loop was free again, ms after the recording began. */
  atMs: number
  ms: number
  /** What the stall line said the host was doing. */
  doing: string
  /** What ran most while it was held, outermost frame first; null when the profile had no sample in it. */
  stack: string[] | null
  /** How many profile samples fell in it, and the share of them the top stack ended in. */
  samples?: number
  share?: number
  /** The JS heap used, MB, at the stall watcher's tick before and after: a drop says garbage collection. */
  heapMb?: { before: number; after: number }
  /** Objects on the heap just after it. */
  objects?: number
}

export interface ProcessCpu {
  /** `host`, or a module's id. */
  name: string
  pid: number
  /** CPU seconds the process itself used over the window, when it could be read. */
  cpuS: number | null
  /** The same with every process under it (an agent program it runs, a dev server's workers). */
  treeCpuS: number | null
  /** Whether a CPU profile of it was taken, and its file in the folder. */
  profile: string | null
  /** Why not, when there is none. */
  why?: string
}

export interface PerfSummary {
  version: 1
  /** When the window began, ISO, and how long it ran. */
  startedAt: string
  windowMs: number
  stoppedEarly: boolean
  facts: Record<string, string | number | boolean | null>
  host: {
    cpuMs: number
    /** Of one core over the window. */
    core: number
    profile: { busyMs: number; samples: number; intervalUs: number; bySelf: FnTime[]; byTotal: FnTime[]; syncFs: SyncFs[] } | null
    profileWhy?: string
  }
  processes: ProcessCpu[]
  routes: Record<string, Timing>
  stalls: StallSeen[]
  watcher: { events: number; byFolder: Record<string, number>; storeReads: Record<string, number> }
  calls: {
    hostToModule: Record<string, Timing>
    moduleToHost: Record<string, Timing>
    /** Outside this computer, and the programs the host ran for it (git, gh, glab): count, bytes and time. */
    outside: Record<string, Timing & { bytesIn: number; bytesOut: number }>
  }
  memory: { rssMb: { start: number; max: number; end: number }; heapUsedMb: { start: number; max: number; end: number }; heapTypes: { type: string; count: number }[] }
  /** The timers that ran and their callbacks' synchronous time (`timerBooks.ts`); `installed` false when intervals were not listed. */
  timers?: { installed: boolean; rows: TimerRow[] }
  /** Heap growth between one answered request and the next, filed under the later one's route: approximate. */
  allocation?: Record<string, { mb: number; count: number }>
  projects: (ProjectSize & { name: string })[]
}

/** Each stall: how long, when, what the log said, the heap across it, and what the profile sampled in it. */
function stallLines(stalls: readonly StallSeen[], profiled: boolean): string[] {
  const lines: string[] = []
  const gc = stalls.filter((one) => heapSaid(one.heapMb).includes('garbage')).length
  if (stalls.length && stalls.some((one) => one.heapMb)) lines.push(`${gc} of ${stalls.length} with the heap shrinking across them (likely garbage collection).`, '')
  for (const one of stalls.slice(0, 40)) {
    const objects = one.objects !== undefined ? `, ${one.objects} objects after` : ''
    lines.push(`- **${one.ms} ms** at +${(one.atMs / 1000).toFixed(1)} s — ${one.doing}${heapSaid(one.heapMb)}${objects}`)
    if (one.stack) {
      const sampled = one.samples ? ` (${one.samples} samples, ${Math.round((one.share ?? 0) * 100)}% in this stack)` : ''
      lines.push(`  - most sampled${sampled}: ${compactStack(one.stack).join(' → ')}`)
    } else if (profiled) lines.push('  - no profile sample fell in it (often garbage collection or a native wait; see the heap above)')
  }
  return lines
}

/** The timers that ran, the costliest first. */
function timerLines(timers: PerfSummary['timers']): string[] {
  if (!timers) return []
  const lines = ['## Timers', '']
  if (!timers.installed) lines.push('Intervals made before the recording are not listed in this host.', '')
  if (!timers.rows.length) return [...lines, 'None ran.', '']
  lines.push('Each callback’s synchronous time; what it started after an `await` is in the profile.', '')
  lines.push('| made by | kind | every ms | live | fires | total ms | max ms |', '|---|---|---:|---:|---:|---:|---:|')
  for (const one of timers.rows.slice(0, 30)) lines.push(`| ${cell(one.site)} | ${one.kind} | ${one.everyMs} | ${one.live} | ${one.fires} | ${one.totalMs} | ${one.maxMs} |`)
  lines.push('')
  return lines
}

/** Heap growth by route, the most first. */
function allocationLines(allocation: PerfSummary['allocation']): string[] {
  const rows = Object.entries(allocation ?? {}).filter(([, one]) => one.mb >= 0.1)
  if (!rows.length) return []
  const lines = ['## Heap growth by route (approximate)', '', 'Growth of the JS heap between one answered request and the next, filed under the later one.', '']
  lines.push('| what | count | MB |', '|---|---:|---:|')
  for (const [key, one] of rows.slice(0, 20)) lines.push(`| ${cell(key)} | ${one.count} | ${one.mb} |`)
  lines.push('')
  return lines
}

export function timing(values: readonly number[]): Timing {
  if (!values.length) return { count: 0, p50: 0, p95: 0, max: 0, total: 0 }
  const sorted = [...values].sort((a, b) => a - b)
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))]!
  return { count: sorted.length, p50: Math.round(at(0.5)), p95: Math.round(at(0.95)), max: Math.round(sorted.at(-1)!), total: Math.round(sorted.reduce((sum, one) => sum + one, 0)) }
}

/** Traffic rows of the window, sorted into the summary's tables. `moduleOf` names a loopback port's module. */
export function trafficTables(
  rows: readonly TrafficCall[],
  hostBy: string,
  moduleOf: (host: string) => string | null,
): { routes: Record<string, Timing>; hostToModule: Record<string, Timing>; moduleToHost: Record<string, Timing>; outside: PerfSummary['calls']['outside'] } {
  const routes = new Map<string, number[]>()
  const toModule = new Map<string, number[]>()
  const fromModule = new Map<string, number[]>()
  const outside = new Map<string, { ms: number[]; bytesIn: number; bytesOut: number }>()
  const push = (into: Map<string, number[]>, key: string, ms: number) => {
    const list = into.get(key) ?? []
    list.push(ms)
    into.set(key, list)
  }
  for (const row of rows) {
    const ms = row.ms ?? 0
    const reason = row.reason ?? '(no reason given)'
    if (row.side === 'in') {
      push(routes, `${row.kind} ${reason}`, ms)
      if (row.by && row.by !== hostBy) push(fromModule, `${row.by}: ${reason}`, ms)
      continue
    }
    if (row.side !== 'out' || row.reported !== 'host') continue
    const loopback = /^(?:127\.0\.0\.1|localhost|\[::1\]|[a-z0-9-]+\.kehikot\.localhost)(?::\d+)?$/i.test(row.host)
    if (loopback) {
      push(toModule, `${moduleOf(row.host) ?? 'this computer'}: ${reason}`, ms)
      continue
    }
    const key = `${row.kind} ${row.host || '(no host)'}`
    const kept = outside.get(key) ?? { ms: [], bytesIn: 0, bytesOut: 0 }
    kept.ms.push(ms)
    kept.bytesIn += row.bytesIn ?? 0
    kept.bytesOut += row.bytesOut ?? 0
    outside.set(key, kept)
  }
  const table = (from: Map<string, number[]>) => Object.fromEntries([...from].map(([key, list]) => [key, timing(list)] as const).sort((a, b) => b[1].total - a[1].total))
  return {
    routes: table(routes),
    hostToModule: table(toModule),
    moduleToHost: table(fromModule),
    outside: Object.fromEntries(
      [...outside].map(([key, one]) => [key, { ...timing(one.ms), bytesIn: one.bytesIn, bytesOut: one.bytesOut }] as const).sort((a, b) => b[1].count - a[1].count),
    ),
  }
}

/** The watcher's path, said without any space's or file's name: `spaces/<depth 2>/modules/notes`, `host`, `claude`. */
export function watchedFolder(name: string | null): string {
  if (name === null) return '(an event that named no path)'
  const parts = name.split(/[\\/]/).filter(Boolean)
  const top = parts[0] ?? '(top level)'
  if (parts.length === 1) return '(a file at the top of .kehikot)'
  if (top === 'spaces') {
    let depth = 0
    for (let n = 0; n < parts.length; n++) {
      if (parts[n] === 'spaces') depth++
      if (parts[n] === 'modules') return `spaces/<depth ${depth}>/modules/${parts[n + 1] ?? '?'}`
    }
    return `spaces/<depth ${depth}> (a space's folder)`
  }
  if (top === 'modules') return `modules/${parts[1] ?? '?'}`
  return top
}

/**
 * A stack short enough for a line: each frame once (recursion folded), then where it came from (the outermost four)
 * and what ran (the innermost seven) when it is longer than that.
 */
export function compactStack(stack: readonly string[]): string[] {
  const once = [...new Set(stack)]
  return once.length <= 12 ? once : [...once.slice(0, 4), '…', ...once.slice(-7)]
}

const mb = (bytes: number) => (bytes / 1024 / 1024).toFixed(1)
const pct = (share: number) => `${(share * 100).toFixed(1)}%`
const cell = (text: string) => text.replace(/\|/g, '\\|').replace(/\n/g, ' ')

function fnTable(rows: readonly FnTime[], by: 'self' | 'total', windowMs: number): string[] {
  const out = [`| # | function | where | ${by} ms | % of busy | % of window |`, '|---:|---|---|---:|---:|---:|']
  rows.slice(0, TOP_FUNCTIONS).forEach((one, n) => {
    const ms = by === 'self' ? one.selfMs : one.totalMs
    out.push(`| ${n + 1} | ${cell(one.fn)} | ${cell(one.where)} | ${ms.toFixed(0)} | ${pct(by === 'self' ? one.selfShare : one.totalShare)} | ${pct(ms / Math.max(1, windowMs))} |`)
  })
  return out
}

function timingTable(title: string, rows: Record<string, Timing>, most = 40): string[] {
  const entries = Object.entries(rows)
  if (!entries.length) return [`### ${title}`, '', 'None in the window.', '']
  const out = [`### ${title}`, '', '| what | count | p50 ms | p95 ms | max ms | total ms |', '|---|---:|---:|---:|---:|---:|']
  for (const [key, one] of entries.slice(0, most)) out.push(`| ${cell(key)} | ${one.count} | ${one.p50} | ${one.p95} | ${one.max} | ${one.total} |`)
  if (entries.length > most) out.push(`| … ${entries.length - most} more in summary.json | | | | | |`)
  out.push('')
  return out
}

/** The summary as text, for `summary.md` and "Copy summary". */
export function summaryText(summary: PerfSummary): string {
  const lines: string[] = []
  const s = (summary.windowMs / 1000).toFixed(0)
  lines.push(`# Kehikot performance recording, ${summary.startedAt}`)
  lines.push('')
  lines.push(`${s} s${summary.stoppedEarly ? ' (stopped early)' : ''}. ${Object.entries(summary.facts).map(([k, v]) => `${k}: ${v}`).join(' · ')}`)
  lines.push('')
  lines.push('No file contents, issue titles, message text or names of spaces are in this recording.')
  lines.push('')
  lines.push('## CPU by process')
  lines.push('')
  lines.push(`Host: ${(summary.host.cpuMs / 1000).toFixed(1)} CPU s = ${pct(summary.host.core)} of a core.`)
  lines.push('')
  lines.push('| process | pid | CPU s | with its children, CPU s | profile |')
  lines.push('|---|---:|---:|---:|---|')
  for (const one of summary.processes) {
    lines.push(`| ${cell(one.name)} | ${one.pid} | ${one.cpuS === null ? '?' : one.cpuS.toFixed(1)} | ${one.treeCpuS === null ? '?' : one.treeCpuS.toFixed(1)} | ${one.profile ?? cell(one.why ?? 'none')} |`)
  }
  lines.push('')
  const profile = summary.host.profile
  if (profile) {
    lines.push(`## Host: top ${TOP_FUNCTIONS} functions by self time`)
    lines.push('')
    lines.push(`${(profile.busyMs / 1000).toFixed(1)} s of the ${s} s the host's thread was sampled busy (${profile.samples} samples, every ~${(profile.intervalUs / 1000).toFixed(1)} ms).`)
    lines.push('')
    lines.push(...fnTable(profile.bySelf, 'self', summary.windowMs))
    lines.push('')
    lines.push(`## Host: top ${TOP_FUNCTIONS} functions by total time (with what they called)`)
    lines.push('')
    lines.push(...fnTable(profile.byTotal, 'total', summary.windowMs))
    lines.push('')
    lines.push('## Host: synchronous disk and process calls, by the code that made them')
    lines.push('')
    if (!profile.syncFs.length) lines.push('None sampled.')
    else {
      lines.push('| call | made by | ms |')
      lines.push('|---|---|---:|')
      for (const one of profile.syncFs.slice(0, 25)) lines.push(`| ${cell(one.op)} | ${cell(one.caller)} | ${one.ms.toFixed(0)} |`)
    }
    lines.push('')
  } else {
    lines.push('## Host profile')
    lines.push('')
    lines.push(`No CPU profile: ${summary.host.profileWhy ?? 'unknown'}.`)
    lines.push('')
  }
  lines.push(`## Stalls over 100 ms (${summary.stalls.length})`)
  lines.push('')
  if (!summary.stalls.length) lines.push('None.')
  lines.push(...stallLines(summary.stalls, summary.host.profile !== null))
  lines.push('')
  lines.push(...timerLines(summary.timers))
  lines.push('## Requests the host answered')
  lines.push('')
  lines.push(...timingTable('By route', summary.routes))
  lines.push(...timingTable('Host → module', summary.calls.hostToModule))
  lines.push(...timingTable('Module → host', summary.calls.moduleToHost))
  const outside = Object.entries(summary.calls.outside)
  lines.push('### Outside this computer (trackers, git)')
  lines.push('')
  if (!outside.length) lines.push('None in the window.')
  else {
    lines.push('| what | count | p50 ms | max ms | bytes in | bytes out |')
    lines.push('|---|---:|---:|---:|---:|---:|')
    for (const [key, one] of outside.slice(0, 20)) lines.push(`| ${cell(key)} | ${one.count} | ${one.p50} | ${one.max} | ${one.bytesIn} | ${one.bytesOut} |`)
  }
  lines.push('')
  lines.push(`## Watcher: ${summary.watcher.events} events on .kehikot`)
  lines.push('')
  const folders = Object.entries(summary.watcher.byFolder).sort((a, b) => b[1] - a[1])
  if (folders.length) {
    lines.push('| folder | events |')
    lines.push('|---|---:|')
    for (const [folder, count] of folders.slice(0, 25)) lines.push(`| ${cell(folder)} | ${count} |`)
    lines.push('')
  }
  const reads = Object.entries(summary.watcher.storeReads).filter(([, v]) => v > 0)
  lines.push(reads.length ? `The tree of spaces in that time: ${reads.map(([k, v]) => `${k} ${v}`).join(', ')} (reloads: the whole tree read again; patches: one folder or file).` : 'The tree of spaces was not read from disk in that time.')
  lines.push('')
  lines.push('## Memory')
  lines.push('')
  const m = summary.memory
  lines.push(`RSS ${m.rssMb.start} → max ${m.rssMb.max} → ${m.rssMb.end} MB; JS heap used ${m.heapUsedMb.start} → max ${m.heapUsedMb.max} → ${m.heapUsedMb.end} MB.`)
  if (m.heapTypes.length) lines.push(`Most objects on the heap: ${m.heapTypes.slice(0, 12).map((one) => `${one.type} ${one.count}`).join(', ')}.`)
  lines.push('')
  lines.push(...allocationLines(summary.allocation))
  lines.push('## Projects')
  lines.push('')
  for (const one of summary.projects) {
    lines.push(`- **${one.name}**: ${one.spaces} spaces, ${one.epics} epics, ${one.files} files, ${mb(one.bytes)} MB in .kehikot; tracker reading ${mb(one.trackerBytes)} MB in ${one.trackerFiles} file(s)${one.cut ? ' (walk cut short)' : ''}.`)
    const folders = Object.entries(one.byFolder).sort((a, b) => b[1].bytes - a[1].bytes)
    lines.push(`  - by folder: ${folders.slice(0, 15).map(([name, size]) => `${name} ${mb(size.bytes)} MB / ${size.files} files`).join(', ')}`)
  }
  if (!summary.projects.length) lines.push('No project was open.')
  lines.push('')
  return lines.join('\n')
}
