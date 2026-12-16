/* A module that misbehaves on request, without the protocol: it never answers kehikot.stop.
   GET /throw, /exit, /block, /leak — each fault the module host must keep inside this Worker; /burn spends 300 ms of its thread's CPU. */
const held: Uint8Array[] = []
Bun.serve({
  hostname: '127.0.0.1',
  port: Number(process.env.PORT),
  fetch(request) {
    const path = new URL(request.url).pathname
    if (path === '/throw') setTimeout(() => { throw new Error('faulty threw on purpose') }, 10)
    else if (path === '/exit') setTimeout(() => process.exit(7), 10)
    else if (path === '/block') setTimeout(() => { for (;;) {} }, 10)
    else if (path === '/burn') {
      /* By the thread's own CPU, not the wall clock: on a loaded machine 300 ms of wall time can be far less
         CPU, and the beat test asserts the CPU this burn adds. */
      const cpu = () => {
        const used = process.threadCpuUsage()
        return (used.user + used.system) / 1000
      }
      const from = cpu()
      while (cpu() - from < 300) {}
    } else if (path === '/leak') for (let i = 0; i < 64; i += 1) held.push(new Uint8Array(1024 * 1024).fill(i))
    return new Response(path === '/leak' ? `holding ${held.length} MB` : 'ok')
  },
})
console.log('faulty is up')
