/*
 * What wakes each thread of a process, and how often (Linux, root: `sudo strace`). The count of wakes
 * (`procs.mjs`) says how many; this says which: every blocking system call a thread returned from, with the
 * timeout it had asked for and whether it timed out (a timer) or was answered (a socket, a pipe, another thread).
 *
 *     WAKE_TRACE=60 ENGINES=http RUNS=1 node dev/perf/bench.mjs      # after the idle window, 60 s of each process
 *     node dev/perf/wakeTrace.mjs <seconds> <out dir> <name>=<pid> … # any processes
 *
 * Tracing slows what it traces, so it runs after the measured window, never in it. `wakes.json` and `wakes.md` in the
 * out dir: rows of `{ process, thread, call, perMin }`; `sockets.txt` beside them is what was connected meanwhile.
 */
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** The calls a sleeping thread sleeps in. */
const BLOCKING = 'epoll_wait,epoll_pwait,epoll_pwait2,poll,ppoll,select,pselect6,futex,nanosleep,clock_nanosleep,wait4,read,recvfrom,recvmsg'
/** A call back sooner than this did not sleep: it found its answer waiting. */
const SLEPT_S = 0.00005

/** One strace line (`-ff -r -T`) as `{ call, how }`, or null when it was not a sleep. */
export function wakeOf(line) {
  const match = /^\s*[\d.:]+\s+(\w+)\((.*)\)\s+=\s+(-?\d+|\?)(.*?)(?:<([\d.]+)>)?$/.exec(line)
  if (!match) return null
  const [, call, args, result, rest, took] = match
  if (!(Number(took) > SLEPT_S)) return null
  /* A timeout as asked: `{tv_sec=3, tv_nsec=…}` or the last number of epoll_wait's arguments, rounded to 100 ms. */
  const spec = /tv_sec=(\d+)(?:, tv_nsec=(\d+))?/.exec(args)
  const plain = /^epoll_p?wait$/.test(call) ? /(-?\d+)(?:, NULL, \d+)?$/.exec(args)?.[1] : null
  const ms = spec ? Number(spec[1]) * 1000 + Number(spec[2] ?? 0) / 1e6 : plain !== null && plain !== undefined ? Number(plain) : null
  const timedOut = /ETIMEDOUT/.test(rest) || (result === '0' && /poll|select|sleep/.test(call))
  if (call === 'futex' && /_WAKE/.test(args)) return null
  return { call, how: timedOut ? `timed out after ${Math.round(Number(took) * 10) / 10} s` : 'answered', asked: ms === null || ms < 0 ? 'no timeout' : `timeout ${Math.round(ms / 100) / 10} s` }
}

const commOf = (pid, tid) => {
  try {
    return tid === String(pid) ? 'main' : readFileSync(`/proc/${pid}/task/${tid}/comm`, 'utf8').trim()
  } catch {
    return 'gone'
  }
}

/** Every process of `pids` (`{ name: pid }`) traced at once for `seconds`. */
export async function trace(pids, seconds, out) {
  mkdirSync(out, { recursive: true })
  const threads = {}
  for (const [name, pid] of Object.entries(pids)) for (const tid of readdirSync(`/proc/${pid}/task`)) threads[`${name}.${tid}`] = commOf(pid, tid)
  await Promise.all(
    Object.entries(pids).map(
      ([name, pid]) =>
        new Promise((done) => {
          const child = spawn('sudo', ['timeout', '-s', 'INT', String(seconds), 'strace', '-ff', '-ttt', '-T', '-s', '120', '-e', `trace=${BLOCKING},write,writev,sendto,sendmsg`, '-o', join(out, name), '-p', String(pid)], { stdio: ['ignore', 'ignore', 'inherit'] })
          child.on('exit', done)
          child.on('error', done)
        }),
    ),
  )
  try {
    writeFileSync(join(out, 'sockets.txt'), execFileSync('sudo', ['ss', '-tnpa'], { encoding: 'utf8' }))
    execFileSync('sudo', ['chmod', '-R', 'a+r', out])
  } catch {}
  const counts = new Map()
  for (const file of readdirSync(out)) {
    const thread = threads[file] ?? (/\.\d+$/.test(file) ? 'started later' : null)
    if (!thread) continue
    const process = file.replace(/\.\d+$/, '')
    for (const line of readFileSync(join(out, file), 'utf8').split('\n')) {
      const woke = wakeOf(line)
      if (!woke) continue
      const key = JSON.stringify([process, `${thread} (${file.split('.').pop()})`, `${woke.call}, ${woke.asked}: ${woke.how}`])
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
  }
  const rows = [...counts].map(([key, n]) => {
    const [process, thread, call] = JSON.parse(key)
    return { process, thread, call, perMin: Math.round((n / seconds) * 600) / 10 }
  })
  rows.sort((a, b) => b.perMin - a.perMin)
  writeFileSync(join(out, 'wakes.json'), JSON.stringify({ seconds, threads, rows }, null, 1))
  writeFileSync(join(out, 'wakes.md'), ['| process | thread | woke from | /min |', '|---|---|---|---:|', ...rows.map((row) => `| ${row.process} | ${row.thread} | ${row.call} | ${row.perMin} |`), ''].join('\n'))
  return rows
}

if (import.meta.main ?? process.argv[1]?.endsWith('wakeTrace.mjs')) {
  const [seconds, out, ...named] = process.argv.slice(2)
  if (named.length) await trace(Object.fromEntries(named.map((one) => one.split('=')).map(([name, pid]) => [name, Number(pid)])), Number(seconds), out)
}
