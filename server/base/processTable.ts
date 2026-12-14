import { LIMITS } from 'kehikot-module-protocol'

import { untraced } from './trafficContext.ts'

/**
 * Reading this computer's process table and listening ports with macOS's own tools (`ps`, `lsof`),
 * for the caller lookup (`callers.ts`) and the sampler (`trafficProcesses.ts`) alike. Its own file so
 * that neither of those imports the other for it.
 */

export interface Proc {
  pid: number
  ppid: number
  pgid: number
  name: string
}

/** `ps -A -o pid=,ppid=,pgid=,ucomm=`. */
export function parsePs(text: string): Proc[] {
  const out: Proc[] = []
  for (const line of text.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*?)\s*$/.exec(line)
    if (match) out.push({ pid: Number(match[1]), ppid: Number(match[2]), pgid: Number(match[3]), name: (match[4] ?? '').slice(0, LIMITS.TRAFFIC_KIND) })
  }
  return out
}

/**
 * The programs a process is running: everything under it, and with `group` (it leads a process group
 * of its own) everything else in that group. Null when the process is not in the table.
 */
export function programsUnder(procs: readonly Proc[], pid: number, group: boolean): Proc[] | null {
  const root = procs.find((one) => one.pid === pid)
  if (!root) return null
  const under = new Set<number>([pid])
  /* A table is in no order: walk until nothing more is found under what was found. */
  for (let before = 0; before !== under.size; ) {
    before = under.size
    for (const one of procs) if (under.has(one.ppid) || (group && one.pgid === root.pgid)) under.add(one.pid)
  }
  return procs.filter((one) => one.pid !== pid && under.has(one.pid))
}

/** `lsof -nP -iTCP -sTCP:LISTEN -F pn`: which pid listens on each port. */
export function parseListeners(text: string): Map<number, number> {
  const out = new Map<number, number>()
  let pid = 0
  for (const line of text.split('\n')) {
    if (line.startsWith('p')) pid = Number(line.slice(1))
    else if (line.startsWith('n') && pid) {
      const port = Number(line.slice(line.lastIndexOf(':') + 1))
      if (Number.isInteger(port) && port > 0 && !out.has(port)) out.set(port, pid)
    }
  }
  return out
}

/**
 * Run a program and get what it printed, or null when it failed. With `printed`, what it printed is
 * kept even when it exits with an error: `lsof -a -p <pids>` exits 1 when any one of the pids has no
 * socket, which in a list of a hundred always one has.
 */
export async function runQuiet(argv: string[], how: { printed?: boolean } = {}): Promise<string | null> {
  return untraced(async () => {
    try {
      const child = Bun.spawn(argv, { stdout: 'pipe', stderr: 'ignore', stdin: 'ignore' })
      const timer = setTimeout(() => child.kill(), 5000)
      const [text, code] = await Promise.all([new Response(child.stdout).text(), child.exited])
      clearTimeout(timer)
      return code === 0 || (how.printed && text) ? text : null
    } catch {
      return null
    }
  })
}
