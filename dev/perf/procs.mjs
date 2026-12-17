/*
 * What each process of a scratch host costs: CPU time and resident memory, read from the system, for the
 * host itself, each module (every process whose working folder is in its installed copy, and what those
 * started), and the browser the driver started. macOS (`ps`, `lsof`) and Linux (`/proc`) alike.
 *
 *     const before = sample({ host: pid, installs, browserRoot: process.pid })
 *     … wait …
 *     const after = sample(…)
 *     usage(before, after)   // { host: { cpu: %, rss: MB }, modules: { id: … }, browser: … }
 *
 * CPU is the time the processes ran between the two samples over the wall time between them, as a
 * percentage of one core (100 = one core busy the whole time). Wakes, on Linux only, are the voluntary context
 * switches of every thread between the two samples (a process that slept and was woken: a timer, a socket, a poll), a minute; on
 * macOS they are null (its count of wakeups needs root).
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync, readlinkSync } from 'node:fs'
import { sep } from 'node:path'

const LINUX = process.platform === 'linux'
/** The row the module host's process is said under (`MODULE_HOST_ID` in `server/supervisor/shared.ts`). */
export const MODULE_HOST = 'kehikot.module-host'
const TICK = LINUX ? Number(execFileSync('getconf', ['CLK_TCK'], { encoding: 'utf8' }).trim()) || 100 : 100
const PAGE_KB = LINUX ? Number(execFileSync('getconf', ['PAGESIZE'], { encoding: 'utf8' }).trim()) / 1024 || 4 : 4

/** `[[dd-]hh:]mm:ss[.cc]` as milliseconds. */
function cpuMs(text) {
  const [days, rest] = text.includes('-') ? text.split('-') : ['0', text]
  const parts = rest.split(':').map(Number)
  while (parts.length < 3) parts.unshift(0)
  const [h, m, s] = parts
  return Math.round(((Number(days) * 24 + h) * 3600 + m * 60 + s) * 1000)
}

/**
 * A process's wakes so far (Linux): the voluntary context switches of EVERY thread of it, summed over
 * `/proc/<pid>/task/*\/status`. `/proc/<pid>/status` counts the main thread only, and Bun's own threads (its
 * allocator's scavenger, the GC's heap helpers) wake 1.5–3× as often again. Null when it cannot be read.
 * `threads` keeps each thread's own count, so two readings are compared thread by thread (`usage`).
 */
function wakesOf(pid) {
  let total = 0
  let read = false
  const threads = {}
  const names = {}
  try {
    for (const task of readdirSync(`/proc/${pid}/task`)) {
      try {
        const count = Number(/^voluntary_ctxt_switches:\s*(\d+)/m.exec(readFileSync(`/proc/${pid}/task/${task}/status`, 'utf8'))?.[1] ?? NaN)
        if (Number.isFinite(count)) {
          total += count
          threads[task] = count
          read = true
          names[task] = task === String(pid) ? 'main' : readFileSync(`/proc/${pid}/task/${task}/comm`, 'utf8').trim()
        }
      } catch {}
    }
  } catch {}
  return read ? { total, threads, names } : null
}

/** Every process: pid, parent, CPU ms so far, resident KB, working folder (or null), wakes so far (Linux). */
function table() {
  const rows = new Map()
  if (LINUX) {
    for (const name of readdirSync('/proc')) {
      if (!/^\d+$/.test(name)) continue
      try {
        const stat = readFileSync(`/proc/${name}/stat`, 'utf8')
        const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
        const ppid = Number(fields[1])
        const cpu = ((Number(fields[11]) + Number(fields[12])) * 1000) / TICK
        const rss = Number(fields[21]) * PAGE_KB
        let cwd = null
        try {
          cwd = readlinkSync(`/proc/${name}/cwd`)
        } catch {}
        let command = ''
        try {
          command = readFileSync(`/proc/${name}/cmdline`, 'utf8').split('\0').join(' ').slice(0, 300)
        } catch {}
        /* When it started, in ms since boot (`starttime`, field 22): a process started between two readings woke only inside them. */
        const startedMs = (Number(fields[19]) * 1000) / TICK
        const woke = wakesOf(name)
        rows.set(Number(name), { pid: Number(name), ppid, cpu, rss, cwd, command, wakes: woke?.total ?? null, threads: woke?.threads ?? null, names: woke?.names ?? null, startedMs })
      } catch {}
    }
    return rows
  }
  const listed = execFileSync('ps', ['-axo', 'pid=,ppid=,rss=,time=,command='], { encoding: 'utf8' })
  for (const line of listed.split('\n')) {
    const [pid, ppid, rss, time, ...command] = line.trim().split(/\s+/)
    if (!pid) continue
    rows.set(Number(pid), { pid: Number(pid), ppid: Number(ppid), cpu: cpuMs(time), rss: Number(rss), cwd: null, command: command.join(' '), wakes: null, threads: null, names: null, startedMs: null })
  }
  let cwds = ''
  try {
    cwds = execFileSync('lsof', ['-a', '-d', 'cwd', '-Fpn'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  } catch (error) {
    cwds = typeof error?.stdout === 'string' ? error.stdout : ''
  }
  let pid = 0
  for (const line of cwds.split('\n')) {
    if (line.startsWith('p')) pid = Number(line.slice(1))
    else if (line.startsWith('n') && rows.has(pid)) rows.get(pid).cwd = line.slice(1)
  }
  return rows
}

/** Ms since the machine started (`/proc/uptime`), as `starttime` counts; null off Linux. */
function sinceBoot() {
  if (!LINUX) return null
  try {
    return Number(readFileSync('/proc/uptime', 'utf8').split(' ')[0]) * 1000
  } catch {
    return null
  }
}

/** `root` and every process under it. */
function subtree(rows, root) {
  const kids = new Map()
  for (const row of rows.values()) {
    if (!kids.has(row.ppid)) kids.set(row.ppid, [])
    kids.get(row.ppid).push(row.pid)
  }
  const out = new Set()
  const walk = (pid) => {
    if (out.has(pid) || !rows.has(pid)) return
    out.add(pid)
    for (const kid of kids.get(pid) ?? []) walk(kid)
  }
  walk(root)
  return out
}

/** What a browser process is, from its command line: the renderer, GPU, network or utility process, or the browser. */
function kindOf(command) {
  const type = /--type=([a-z-]+)/.exec(command)?.[1]
  if (type) return type === 'utility' ? `utility ${/--utility-sub-type=([\w.]+)/.exec(command)?.[1] ?? ''}`.trim() : type
  if (/WebKitWebProcess|com\.apple\.WebKit\.WebContent/.test(command)) return 'web content'
  if (/WebKitNetworkProcess|com\.apple\.WebKit\.Networking/.test(command)) return 'network'
  if (/WebKitGPUProcess|com\.apple\.WebKit\.GPU/.test(command)) return 'gpu'
  return command.split(' ')[0].split('/').pop() || '?'
}

/**
 * One reading. `host`: the host's pid. `installs`: the folder installed copies are in (each module is
 * `<installs>/<id>`). `browserRoot`: the pid whose other children are the browser (this process).
 */
export function sample({ host, installs, browserRoot = process.pid, exclude = [], browserAlso = null }) {
  const rows = table()
  const at = Date.now()
  const bootMs = sinceBoot()
  const hostTree = subtree(rows, host)
  const modules = {}
  for (const row of rows.values()) {
    if (!row.cwd || !row.cwd.startsWith(installs + sep)) continue
    const id = row.cwd.slice(installs.length + 1).split(sep)[0]
    ;(modules[id] ??= new Set())
    for (const pid of subtree(rows, row.pid)) modules[id].add(pid)
  }
  /* The module host (`server/moduleHost/`): the host's own program started again under it, running every official
     module as a Worker. Its working folder is not an installed copy, so it is its own row, with what it started. */
  const program = (row) => (row?.command ?? '').split(' ')[0]
  for (const row of rows.values()) {
    if (row.ppid !== host || !program(row) || program(row) !== program(rows.get(host))) continue
    ;(modules[MODULE_HOST] ??= new Set())
    for (const pid of subtree(rows, row.pid)) modules[MODULE_HOST].add(pid)
  }
  const others = new Set(exclude.flatMap((pid) => [...subtree(rows, pid)]))
  const inModules = new Set(Object.values(modules).flatMap((pids) => [...pids]))
  /* `browserAlso`: a pattern for browser processes that are nobody's child (WKWebView's WebKit services). */
  const services = browserAlso ? [...rows.values()].filter((row) => row.command && browserAlso.test(row.command)).map((row) => row.pid) : []
  const browser = new Set([...services, ...subtree(rows, browserRoot)].filter((pid) => pid !== browserRoot && !hostTree.has(pid) && !others.has(pid) && !inModules.has(pid)))
  const sum = (pids) => {
    let cpu = 0
    let rss = 0
    let wakes = LINUX ? 0 : null
    for (const pid of pids) {
      const row = rows.get(pid)
      if (!row) continue
      cpu += row.cpu
      rss += row.rss
      if (wakes !== null && row.wakes !== null) wakes += row.wakes
    }
    return { cpu, rss, wakes, pids: [...pids], each: [...pids].map((pid) => rows.get(pid)).filter(Boolean).map((row) => ({ pid: row.pid, cpu: row.cpu, wakes: row.wakes, threads: row.threads, names: row.names, startedMs: row.startedMs, kind: kindOf(row.command ?? '') })) }
  }
  return {
    at,
    bootMs,
    host: sum([host]),
    modules: Object.fromEntries(Object.entries(modules).map(([id, pids]) => [id, sum(pids)])),
    browser: sum(browser),
  }
}

/** CPU (% of one core), memory (MB, at the second reading) and, on Linux, wakes a minute between two readings. */
export function usage(before, after) {
  const wall = after.at - before.at
  /* Wakes between the readings, thread by thread: of a thread in both, the difference; of one started after the first
     reading, all of its wakes. A process started after the first reading counts all of its own. A thread or process that
     ended between them is not counted. Summed over threads first and then subtracted, a thread that ended took its
     whole count out of the second sum: the difference went below zero, was read as 0, and one run in three said the
     module host (a thread per Worker) did not wake at all. */
  const wokeBetween = (a, b) => {
    if (!a || !b || a.wakes === null || b.wakes === null) return null
    let woke = 0
    for (const now of b.each ?? []) {
      if (now.wakes === null) continue
      const was = (a.each ?? []).find((one) => one.pid === now.pid)
      if (was && was.threads && now.threads) {
        for (const [tid, count] of Object.entries(now.threads)) woke += Math.max(0, count - (was.threads[tid] ?? 0))
      } else if (was && was.wakes !== null) woke += Math.max(0, now.wakes - was.wakes)
      else if (!was && before.bootMs !== null && now.startedMs !== null && now.startedMs >= before.bootMs) woke += now.wakes
    }
    return (woke / wall) * 60_000
  }
  /* The same wakes by thread, named as the system names them (`main`, Bun's `HTTP Client`, its GC's helpers), a minute. */
  const byThread = (a, b) => {
    if (!a || !b || b.wakes === null) return null
    const out = {}
    for (const now of b.each ?? []) {
      const was = (a.each ?? []).find((one) => one.pid === now.pid)
      if (!was?.threads || !now.threads) continue
      for (const [tid, count] of Object.entries(now.threads)) {
        const woke = ((count - (was.threads[tid] ?? 0)) / wall) * 60_000
        const name = now.names?.[tid] ?? '?'
        if (woke > 0) (out[name] ??= []).push(Math.round(woke))
      }
    }
    return out
  }
  /* Processes of a row started after the first reading: a module that was started again while nobody did anything. */
  const startedBetween = (a, b) => (b?.each ?? []).filter((now) => !(a?.each ?? []).some((one) => one.pid === now.pid)).length
  const one = (a, b) => ({ cpu: b && a ? Math.max(0, ((b.cpu - a.cpu) / wall) * 100) : null, rss: b ? b.rss / 1024 : null, wakesPerMin: wokeBetween(a, b), wakesByThread: byThread(a, b), processes: b?.pids.length ?? 0, startedBetween: startedBetween(a, b) })
  /* Each kind of browser process's share of the CPU between the readings. */
  const kinds = {}
  for (const now of after.browser.each ?? []) {
    const was = (before.browser.each ?? []).find((one) => one.pid === now.pid)
    if (!was) continue
    kinds[now.kind] = (kinds[now.kind] ?? 0) + ((now.cpu - was.cpu) / wall) * 100
  }
  return {
    wallMs: wall,
    host: one(before.host, after.host),
    modules: Object.fromEntries(Object.keys(after.modules).map((id) => [id, one(before.modules[id], after.modules[id])])),
    browser: one(before.browser, after.browser),
    browserKinds: Object.fromEntries(Object.entries(kinds).map(([kind, cpu]) => [kind, Math.round(cpu * 10) / 10])),
  }
}
