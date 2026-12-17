import { Host } from '../behaviour/harness/host.ts'
const host = new Host('windows', { page: true })
await host.start()
const run = Bun.spawn(['node', 'dev/probe-windows.mjs', host.launchUrl, process.argv[2]!], { stdout: 'inherit', stderr: 'inherit' })
process.exitCode = await run.exited
await host.quit()
process.exit(process.exitCode)
