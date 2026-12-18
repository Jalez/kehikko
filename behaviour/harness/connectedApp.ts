/**
 * An app of the person's, in the scenario's project, that the connector skill (`skills/kehikot-connector/SKILL.md`)
 * connects: a small server that fails on one request. Its sender is the code of the skill's own text, as the host
 * serves it, so what runs here is what an agent copies.
 *
 * It is a program of its own, started with the environment its env file gives it and nothing this suite knows of the
 * host.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Subprocess } from 'bun'

import type { Host } from './host.ts'

const ENV_FILE = '.env.local'
/** What the app says to whoever met its error, connected or not. */
export const SORRY = 'Sorry, that did not work.'
/**
 * What the failing address carries after its "?", which must never reach Kehikot. Dashed, so no number the Inbox
 * item carries (a millisecond time, say) can contain it by chance: a bare `4111` was in one such time and failed the
 * scenario.
 */
export const CARD = '4111-1111-1111-1111'

/** The app in Bun: what fails, the hook an unhandled error ends in, and the page's route. */
const BUN_APP = `
import { relay, relayError } from './kehikot.ts'
import { kehikotRoute } from './kehikot-route.ts'
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(request) {
    const { pathname } = new URL(request.url)
    if (pathname === '/api/kehikot-relay') return kehikotRoute(request)
    if (pathname === '/try') return new Response(String(await relay({ kind: 'bug.runtime', title: 'Trying it out', test: true })))
    try {
      throw new Error('No price for /cart?card=${CARD}')
    } catch (error) {
      relayError(error, 'server', request.url)
      return new Response(${JSON.stringify(SORRY)}, { status: 500 })
    }
  },
})
console.log(server.port)
`

/** The same app in Python, with no page. */
const PYTHON_APP = `
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from kehikot import relay, relay_error

class App(BaseHTTPRequestHandler):
    def do_GET(self):
        status, said = 200, ""
        if self.path == "/try":
            said = str(relay("bug.runtime", "Trying it out", test=True)).lower()
        else:
            try:
                raise ValueError("No price for /cart?card=${CARD}")
            except ValueError as error:
                relay_error(error, route=self.path)
                status, said = 500, ${JSON.stringify(SORRY)}
        self.send_response(status)
        self.end_headers()
        self.wfile.write(said.encode())

    def log_message(self, *args):
        pass

server = ThreadingHTTPServer(("127.0.0.1", 0), App)
print(server.server_address[1], flush=True)
server.serve_forever()
`

/** A page of the app, as far as the page's sender sees one: a window, a document, and a frame with a window of its own. */
const PAGE = `
const origin = process.argv[2]
const page = (pathname) => Object.assign(new EventTarget(), { location: { pathname }, document: Object.assign(new EventTarget(), { querySelectorAll: () => [] }) })
class HTMLIFrameElement { contentWindow = page('/game') }
const window = page('/cart')
const frame = new HTMLIFrameElement()
window.document.querySelectorAll = () => [frame]
const sent = []
const asked = globalThis.fetch
Object.assign(globalThis, { window, document: window.document, HTMLIFrameElement, fetch: (path, init) => {
  const answer = asked(origin + path, { ...init, headers: { ...init.headers, origin } })
  sent.push(answer)
  return answer
} })
const { listenForKehikot } = await import('./kehikot-page.ts')
listenForKehikot()
const fails = (target, message) => target.dispatchEvent(Object.assign(new Event('error'), { error: new Error(message) }))
fails(window, 'The cart is empty')
fails(frame.contentWindow, 'The game lost its map')
console.log((await Promise.all(sent)).map((one) => one.status).join(' '))
`

const APPS = {
  Bun: { file: 'app.ts', text: BUN_APP, command: ['bun', 'app.ts'] },
  Python: { file: 'app.py', text: PYTHON_APP, command: ['python3', 'app.py'] },
} as const
export type Stack = keyof typeof APPS

export class ConnectedApp {
  private child: Subprocess<'ignore', 'pipe', 'inherit'> | null = null
  private origin = ''

  private constructor(
    private readonly host: Host,
    readonly stack: Stack,
  ) {}

  /** The app in the project, which is a git repository that ignores its env file. */
  static async inProject(host: Host, stack: Stack): Promise<ConnectedApp> {
    writeFileSync(join(host.project, '.gitignore'), `${ENV_FILE}\n`)
    writeFileSync(join(host.project, APPS[stack].file), APPS[stack].text)
    writeFileSync(join(host.project, 'page.ts'), PAGE)
    const made = Bun.spawn(['git', 'init', '-q', host.project], { stdout: 'ignore', stderr: 'inherit' })
    if ((await made.exited) !== 0) throw new Error('git init failed')
    return new ConnectedApp(host, stack)
  }

  readonly envFile = ENV_FILE

  /** The key Kehikot wrote to the env file, for a scenario to look for where it must not be. */
  key(): string {
    const key = this.env().KEHIKOT_CONNECT_KEY
    if (!key) throw new Error(`${ENV_FILE} holds no key`)
    return key
  }

  private env(): Record<string, string> {
    const lines = readFileSync(join(this.host.project, ENV_FILE), 'utf8').split('\n').filter(Boolean)
    return Object.fromEntries(lines.map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]))
  }

  /** Each sender in the skill's text, put in the app under the name its first line gives it. */
  addSender(skill: string): void {
    const blocks = [...skill.matchAll(/^```(?:ts|python)\n(?:\/\/|#) ([\w.-]+?):? [\s\S]*?^```$/gm)]
    if (!blocks.length) throw new Error('the skill has no sender in it')
    for (const [block, name] of blocks) writeFileSync(join(this.host.project, name!), block.slice(block.indexOf('\n') + 1, -3))
  }

  private run(command: readonly string[]): Subprocess<'ignore', 'pipe', 'inherit'> {
    const env = { PATH: process.env.PATH ?? '', HOME: join(this.host.root, 'home'), ...this.env() }
    return Bun.spawn([...command], { cwd: this.host.project, env, stdin: 'ignore', stdout: 'pipe', stderr: 'inherit' })
  }

  async start(): Promise<void> {
    this.child = this.run(APPS[this.stack].command)
    const { value } = await this.child.stdout.getReader().read()
    const port = new TextDecoder().decode(value).trim()
    if (!/^\d+$/.test(port)) throw new Error(`the app did not start: ${port}`)
    this.origin = `http://127.0.0.1:${port}`
  }

  /** Somebody opens what fails: what they are told. */
  async fails(): Promise<{ status: number; said: string }> {
    const answer = await fetch(`${this.origin}/cart?card=${CARD}`)
    return { status: answer.status, said: await answer.text() }
  }

  /** The agent tries the sender out; whether Kehikot took it. */
  async tries(): Promise<boolean> {
    return (await (await fetch(`${this.origin}/try`)).text()) === 'true'
  }

  /** A page of the app meets an error of its own, and one in a frame: what its own server answered to each. */
  async pageFails(): Promise<string> {
    const page = this.run(['bun', 'page.ts', this.origin])
    return (await new Response(page.stdout).text()).trim()
  }

  async stop(): Promise<void> {
    this.child?.kill('SIGTERM')
    await this.child?.exited
    this.child = null
  }
}
