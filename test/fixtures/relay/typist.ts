/**
 * A person typing into a module's terminal, on a thread of its own (a real one is the page): opens
 * `url`, says `ready`, then sends a keystroke every `everyMs` for `forMs` and times each echo. Says
 * `{ latencies }` (ms per keystroke, in order) when done. The clock is the shared wall clock
 * (`performance.timeOrigin + performance.now()`), so the main thread can say when it was blocked.
 */
const channel = globalThis as unknown as { postMessage(message: unknown): void; onmessage: ((event: MessageEvent<{ url: string; everyMs: number; forMs: number }>) => void) | null }

const now = () => performance.timeOrigin + performance.now()

channel.onmessage = (event) => {
  const { url, everyMs, forMs } = event.data
  const socket = new WebSocket(url)
  const sent = new Map<number, number>()
  const typed: Array<{ at: number; ms: number }> = []
  socket.onmessage = (message) => {
    const n = Number(message.data)
    const at = sent.get(n)
    if (at === undefined) return
    sent.delete(n)
    typed.push({ at, ms: now() - at })
  }
  socket.onerror = () => channel.postMessage({ error: 'the socket failed' })
  socket.onopen = () => {
    channel.postMessage({ ready: true })
    let n = 0
    const began = now()
    const timer = setInterval(() => {
      if (now() - began > forMs) {
        clearInterval(timer)
        /* What is still out is waited for, up to three seconds: a relay that holds an echo shows it. */
        const until = now() + 3_000
        const wait = setInterval(() => {
          if (sent.size === 0 || now() > until) {
            clearInterval(wait)
            for (const at of sent.values()) typed.push({ at, ms: Infinity })
            socket.close()
            channel.postMessage({ typed })
          }
        }, 5)
        return
      }
      n += 1
      sent.set(n, now())
      socket.send(String(n))
    }, everyMs)
  }
}
