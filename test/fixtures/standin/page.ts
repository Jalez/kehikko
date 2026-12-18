/**
 * The stand-in's page script (`server.ts` bundles it): greet the host, say
 * which epic it was told, count presses of the button, and keep one header
 * toggle whose state the driver reads off `body[data-flag]`.
 */
import { applyTheme, ask, connect, keepInView, onServerStanding, SERVER_DOWN, watchServer } from 'kehikot-module-protocol/client'

const { id, origins, jump, activity, footer, filters, over, inbox, starts, reads, agentAfter, cover } = (window as unknown as { __standin: { id: string; origins: string[]; jump: Record<string, unknown> | null; activity: unknown[] | null; footer: unknown[] | null; filters?: unknown[] | null; over?: boolean; inbox?: boolean; starts?: Record<string, unknown> | null; reads?: number; agentAfter: number; cover?: boolean } }).__standin

/* A terminal-like page (`reveal: 'over'`): what a pty would be told is every size this page sees, so
   it counts them — a `ResizeObserver` on its screen and the window's `resize` — for a driver to read
   off `window.__standinResizes`. The first observation is the page's own first layout, not a resize. */
const probe = window as unknown as { __standinResizes: number; __standinCovered: { top: number; bottom: number }[] }
probe.__standinResizes = 0
probe.__standinCovered = []
if (over) {
  const screen = document.getElementById('screen')!
  let first = true
  new ResizeObserver(() => {
    if (first) first = false
    else probe.__standinResizes += 1
  }).observe(screen)
  window.addEventListener('resize', () => void (probe.__standinResizes += 1))
}
/* What the host's rows cover: the last line moves out from under them, with a transform, never a resize. */
const keepLast = (covered: { top: number; bottom: number }) => {
  probe.__standinCovered.push(covered)
  const lines = document.getElementById('lines')
  const last = document.getElementById('last')
  if (!lines || !last) return
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
  lines.style.transition = reduce ? 'none' : 'transform 140ms ease'
  const shift = keepInView(covered, window.innerHeight, last.getBoundingClientRect().bottom - (new DOMMatrix(getComputedStyle(lines).transform).m42 || 0))
  lines.style.transform = shift ? `translateY(${shift}px)` : ''
}
/* Every key this page hears, and whether something took it before the bubble phase ended, for a driver to read
   off `window.__standinKeys`: a find key pressed in the page is judged on what reached it. */
const keys: { key: string; ctrl: boolean; meta: boolean; taken: boolean }[] = []
;(window as unknown as { __standinKeys: typeof keys }).__standinKeys = keys
window.addEventListener('keydown', (event) => {
  setTimeout(() => keys.push({ key: event.key, ctrl: event.ctrlKey, meta: event.metaKey, taken: event.defaultPrevented }))
})

let flag = false
let presses = 0

document.getElementById('press')!.addEventListener('click', () => {
  presses += 1
  document.getElementById('pressed')!.textContent = String(presses)
})

/* What it was told, drawn large: the frames of a switch show which epic a page is on. */
const told = (context: { epic?: string | null; scope?: string; theme?: 'light' | 'dark'; show?: { subject: string; id: string; at?: string } | null; filters?: unknown }) => {
  /* What it was told to narrow to (`filters`), for a driver to read. */
  if (filters && context.filters) document.body.dataset.filters = JSON.stringify(context.filters)
  /* What it was asked to show (protocol 2.28.0), for a driver to read: only a module that says `shows` is told. */
  if (context.show) document.body.dataset.shown = `${context.show.subject}:${context.show.id}`
  /* In the host's theme, as a real module is: a switch is judged on what a person sees. */
  if (context.theme) applyTheme(context.theme)
  const said = context.scope === 'project' ? 'all epics' : (context.epic ?? 'no epic')
  document.getElementById('told')!.textContent = said
  /* When it was told, on the clock every page on this computer shares: a driver measures the
     host's hand-over from the press to here, not from its own polling of the page. */
  ;((window as unknown as { __toldLog?: [string, number][] }).__toldLog ??= []).push([said, Date.now()])
}

const header = () => [{ kind: 'toggle' as const, id: 'flag', label: 'Flag', checked: flag, agents: true }]
const connection = connect(
  id,
  {
    onHello: (context, _state, facts) => {
      document.getElementById('greeted')!.textContent = 'greeted'
      document.body.dataset.greeted = 'greeted'
      if (filters) connection.filters(filters as Parameters<typeof connection.filters>[0])
      told(context)
      connection.header(header())
      if (inbox) void rows()
      if (reads) {
        readAll(context)
        /* Agents at work (`reads` of them): what each is doing, said again every second, a little different each time.
           From `agentAfter` on, past every page's load (`LOAD_MS` in the drive), so what a load asks is counted
           without the news another page's agents make. */
        let n = 0
        const items = () => Array.from({ length: reads }, (_, k) => ({ id: k ? `work-${k + 1}` : 'work', state: 'working', label: `working ${n}`, since: Date.now() }))
        setTimeout(() => setInterval(() => void connection.request('activity.set', { items: (n += 1, items()) }).catch(() => {}), 1000), agentAfter)
      }
      /* Its footer (protocol 2.38.0), only where the host says it draws one. */
      if (footer && facts?.footer === true) connection.footer(footer as Parameters<typeof connection.footer>[0])
    },
    onContext: (context) => {
      told(context)
      if (reads) readAll(context)
    },
    onCovered: (covered) => keepLast(covered),
    /* The Inbox (`STANDIN_INBOX`): read again when it changed, and the host's Next opened at once. */
    onInbox: ({ kind, next }) => {
      if (!inbox) return
      if (kind === 'next' && next) void connection.request('inbox.open', next)
      else void rows()
    },
    onPress: ({ item, place }) => {
      if (place === 'footer') {
        document.body.dataset.footerPressed = item
        return
      }
      if (item !== 'flag') return 'no such item'
      flag = !flag
      document.body.dataset.flag = String(flag)
      connection.header(header())
    },
  },
  { origins },
)
connection.listen()

/** A button per item of the Inbox, whose press goes to it (`inbox.open`). */
async function rows() {
  type Row = { module: string; id: string; label: string; project?: number; adoptable?: boolean; after?: { said: string } }
  const read = (await connection.request('inbox.read', {})) as { items: Row[]; elsewhere: { project: { id: number }; items: Row[] }[] }
  const all = [...read.items, ...read.elsewhere.flatMap((one) => one.items.map((item) => ({ ...item, project: one.project.id })))]
  document.getElementById('inbox')!.replaceChildren(
    ...all.flatMap((item) => {
      const button = document.createElement('button')
      button.dataset.item = item.id
      button.textContent = item.label
      button.addEventListener('click', () => {
        void connection.request('inbox.open', { module: item.module, id: item.id, ...(typeof item.project === 'number' ? { project: item.project } : {}) })
      })
      if (!item.adoptable) return [button]
      /* An item no space names: "Adopt", the host's dialog (`dev/adopt.drive.mjs`). */
      const adopt = document.createElement('button')
      adopt.dataset.adopt = item.id
      adopt.textContent = 'Adopt'
      adopt.addEventListener('click', () => {
        void connection.request('inbox.adoptWith', { module: item.module, id: item.id, ...(typeof item.project === 'number' ? { project: item.project } : {}) }).then((got) => {
          document.body.dataset.adopted = JSON.stringify(got)
        })
      })
      const line = document.createElement('span')
      line.dataset.after = item.id
      line.textContent = item.after?.said ?? ''
      return [button, adopt, line]
    }),
  )
}

/* A start: a person's click asks the host to have an agent started; `?` on the body says what it answered. */
const askStart = (title?: string) =>
  connection.request('services.call', { service: 'agent.tasks', op: 'start', body: { ...starts, ...(title ? { title } : {}) } }).then(
    (answer) => {
      const said = answer as { outcome: string; why: string }
      document.body.dataset.asked = said.outcome
      document.getElementById('asked')!.textContent = `${said.outcome} ${said.why}`
    },
    (error: unknown) => {
      document.body.dataset.asked = 'failed'
      document.getElementById('asked')!.textContent = String(error)
    },
  )
document.getElementById('start')?.addEventListener('click', () => void askStart())
/* With no press: what a page that asks by itself gets. */
;(window as unknown as { __askStart: typeof askStart }).__askStart = askStart

/* The jump: a person's click asks the host to go there (`view.goto`), and the answer is drawn. */
document.getElementById('jump')?.addEventListener('click', () => {
  if (!jump) return
  /* That the press reached the page, whatever the host then answers. */
  document.body.dataset.jumpPressed = 'pressed'
  void connection.request('view.goto', jump).then(
    (answer) => {
      const outcome = (answer as { outcome?: string; why?: string } | null)?.outcome ?? 'unknown'
      document.body.dataset.jumped = outcome
      document.getElementById('jumped')!.textContent = `${outcome} ${(answer as { why?: string } | null)?.why ?? ''}`
    },
    (error: unknown) => {
      document.body.dataset.jumped = 'failed'
      document.getElementById('jumped')!.textContent = String(error)
    },
  )
})

/* The report: a press says what is going on (`activity.set`), so the Inbox has news (stamped now: the first list is a baseline unless it says it is newer than the page). */
document.getElementById('report')?.addEventListener('click', () => {
  document.body.dataset.reportPressed = 'pressed'
  if (activity) void connection.request('activity.set', { items: (activity as object[]).map((item) => ({ ...item, since: Date.now() })) }).then((got) => void (document.body.dataset.reported = JSON.stringify(got)), (error: unknown) => void (document.body.dataset.reported = String(error)))
})

/*
 * `STANDIN_READS`: read what a module showing steps and spaces reads, again only when what the host says it
 * keeps moved (`context.content`), never on a timer, as the protocol asks. A host that tells news when nothing
 * changed has this read again and answered the same, which the scratch run counts (#548).
 */
let lastContent = ''
function readAll(context: { content?: unknown }) {
  const content = JSON.stringify(context.content ?? null)
  if (content === lastContent) return
  lastContent = content
  void (async () => {
    const epics = ((await connection.request('epics.list', {}).catch(() => ({ epics: [] }))) as { epics: { slug: string }[] }).epics
    for (const one of epics) await connection.request('steps.status', { epic: one.slug }).catch(() => null)
    await connection.request('spaces.tree', {}).catch(() => null)
    await connection.request('spaces.states', {}).catch(() => null)
  })()
}

/* `STANDIN_COVER`: its own server read through `ask` every second, as a module's page reads, and what the protocol says
   of that server's standing, with the cover's own words while it is down. Every standing it was told, in order, for a
   driver (`window.__standinStandings`): a blip it rode out never says `down`. */
if (cover) {
  const said = window as unknown as { __standinStandings: string[] }
  said.__standinStandings = []
  watchServer({ every: 1000 })
  onServerStanding((standing) => {
    said.__standinStandings.push(standing)
    document.getElementById('standing')!.textContent = standing
    document.getElementById('cover')!.textContent = standing === 'down' ? SERVER_DOWN : ''
  })
  setInterval(() => {
    void ask<{ served: number; born: number }>('/api/served')
      .then((read) => {
        if (read.ok) document.getElementById('served')!.textContent = `${read.body.born}/${read.body.served}`
      })
      .catch(() => {})
  }, 1000)
}
