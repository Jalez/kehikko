/**
 * A turn to start a program: one turn of the event loop for each, in the order they asked.
 *
 * Starting a program holds the thread until the system has made it: a few milliseconds, tens of them on a busy
 * computer. One is nothing. A host's start asked for dozens in one go — a `git ls-remote` for each installed module
 * when its held release checks were let go and again when the page checked for updates, every module an agent came
 * back to — and nobody was answered until the last was started (`dev/perf/start-holds.ts` measures it).
 *
 * The first to ask goes at once, so a press waits for nothing. The rest go one a turn, and what came in meanwhile is
 * answered between them. No timer: nothing here runs when nobody asks.
 */
export function startTurns(nextTurn: (go: () => void) => void = (go) => void setImmediate(go)): () => Promise<void> {
  const waiting: Array<() => void> = []
  let taken = false
  const pass = () => {
    const go = waiting.shift()
    if (!go) {
      taken = false
      return
    }
    go()
    nextTurn(pass)
  }
  return async () => {
    if (taken) return new Promise<void>((go) => void waiting.push(go))
    taken = true
    nextTurn(pass)
  }
}

/** The one line of turns this process has. Awaited right before the program is started. */
export const startTurn = startTurns()
