/**
 * At most `size` of something at a time, the rest in the order they asked.
 *
 * The one limiter for work this host fans out over the network or over child
 * processes — GitHub calls, a `git` per installed copy — so a press that names
 * nine modules is nine answers arriving as each is ready, and not nine
 * processes fighting for the machine at once, nor nine waiting in a line.
 * (`Slots` in `jobSteps.ts` is the same idea for jobs a person sees queued.)
 */
export function atOnce(size: number) {
  let running = 0
  const waiting: Array<() => void> = []
  /* A slot given back goes straight to the first waiting, so nobody arriving in between takes it. */
  const next = () => {
    const go = waiting.shift()
    if (go) go()
    else running--
  }
  return async function run<T>(work: () => Promise<T>): Promise<T> {
    if (running >= size) await new Promise<void>((go) => waiting.push(go))
    else running++
    try {
      return await work()
    } finally {
      next()
    }
  }
}

/** `each` over `items`, at most `size` at a time; the answers in the order of `items`. */
export async function mapAtOnce<T, R>(items: readonly T[], size: number, each: (item: T) => Promise<R>): Promise<R[]> {
  const run = atOnce(size)
  return Promise.all(items.map((item) => run(() => each(item))))
}
