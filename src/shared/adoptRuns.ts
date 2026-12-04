/**
 * Adopting tracker items with ONE agent conversation (an "adoption run"): the rules, pure, shared by the
 * server (`server/agents/adoptRuns.ts` keeps the record, `server/agents/adoption.ts` acts on it) and the
 * page (the dialog, and the card that stays while the work goes on: `src/canvas/AdoptCard.tsx`).
 *
 * ## One record, the server's
 *
 * A run is kept in `frame.sqlite` from the person's press until they close its card: which items, which
 * agent and conversation, what it proposed for each, what the person adopted or took out, and whether it
 * was stopped. The dialog and the card are drawn from it alone, so closing the dialog, reloading the page
 * or restarting the app loses nothing, and nothing is kept only in the page.
 *
 * ## What the card says (`cardOf`)
 *
 * One function, table-tested, from the run as the server tells it: its state, a short line, and the
 * presses it offers. "Needs you" is never stored: the server derives it each time from the Inbox's open
 * `attention` item of that conversation (`needs`).
 */

export type RunPhase = 'starting' | 'working' | 'stopped' | 'failed' | 'done'
export type RunItemState = 'waiting' | 'proposed' | 'adopted' | 'out'

/** What the agent proposed for one item, with its space in words (`said`). */
export interface RunProposal {
  epic: string
  parts: string[]
  conversations: string[]
  why: string
  /** The space in words, "Results › Charts"; the id when the project has no such space now. */
  said: string
  /** False when the project has no such space now: not offered as a press. */
  real: boolean
}

export interface RunItemView {
  id: string
  ref: string
  title: string
  state: RunItemState
  proposal: RunProposal | null
  /** What the last act on it said ("Added to Results"); empty before one. */
  said: string
  /** The space it was adopted into, in words, once adopted. */
  into?: string
}

/** One adoption run as the page is told it (`GET /host/adoptions`). Every string is text. */
export interface AdoptRunView {
  id: number
  project: number
  projectName: string
  agent: { module: string; name: string }
  phase: RunPhase
  /** Why it failed, or how it was stopped, in words. */
  why: string
  /** The agent module's own page for the conversation (`agent.tasks`'s `view`), when it has one. */
  view: string | null
  /** The kehikko the conversation is kept on, by name, and by its key (what an adoption from the card names). */
  where: string | null
  kehikko: string | null
  items: RunItemView[]
  /** What the conversation asks of the person now, from the Inbox (never stored); null when nothing. */
  needs: string | null
  /** The ids its agent module gives the conversation (what `start` answered, and its own once reported): what its Inbox items name as `session`. */
  sessions: string[]
  at: number
  ended: number | null
}

/** Whether a run is still going: its agent may propose, and Stop means something. */
export const runLive = (phase: RunPhase): boolean => phase === 'starting' || phase === 'working'

/** Whether every item of a run is settled: adopted or taken out. */
export const allSettled = (items: readonly Pick<RunItemView, 'state'>[]): boolean => items.every((one) => one.state === 'adopted' || one.state === 'out')

/** How long an ended run's card stays (adopted with Undo, stopped, failed) before it goes by itself. */
export const CARD_LINGER_MS = 60_000

/** How many runs a page is told at most: the newest. */
export const RUNS_SHOWN = 8

export type CardState = 'starting' | 'working' | 'needs-you' | 'proposed' | 'adopted' | 'stopped' | 'failed'
export type CardAction = 'open' | 'stop' | 'confirm' | 'undo' | 'close'

export interface Card {
  state: CardState
  /** The state in a word or two, drawn beside its mark: never colour alone. */
  badge: string
  line: string
  actions: CardAction[]
}

export const CARD_BADGE: Readonly<Record<CardState, string>> = {
  starting: 'Starting',
  working: 'Working',
  'needs-you': 'Needs you',
  proposed: 'Proposed',
  adopted: 'Adopted',
  stopped: 'Stopped',
  failed: 'Failed',
}

/** The words of each press on the card. */
export const CARD_SAID: Readonly<Record<CardAction, string>> = {
  open: 'Open',
  stop: 'Stop',
  confirm: 'Confirm',
  undo: 'Undo',
  close: 'Close',
}

/** "!7", or "5 items". */
export const itemsSaid = (items: readonly Pick<RunItemView, 'ref'>[]): string => (items.length === 1 ? items[0]!.ref : `${items.length} items`)

/** Names in a line: "A", "A and B", "A, B and 2 more". */
function namesSaid(names: readonly string[]): string {
  if (names.length <= 2) return names.join(' and ')
  return `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`
}

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)

/** The items still in a run: not taken out. */
const kept = (run: Pick<AdoptRunView, 'items'>) => run.items.filter((one) => one.state !== 'out')

/** The proposals the person can confirm now: proposed, of a space the project has. */
export const confirmable = (run: Pick<AdoptRunView, 'items'>): RunItemView[] => run.items.filter((one) => one.state === 'proposed' && one.proposal?.real === true)

/**
 * The card for one run: starting, working, needs you, proposed (Confirm), adopted (Undo), stopped,
 * failed. Needs you comes first while it is live: a question waits on the person whatever else is so.
 */
export function cardOf(run: Pick<AdoptRunView, 'agent' | 'phase' | 'why' | 'items' | 'needs'>): Card {
  const name = run.agent.name || run.agent.module
  const card = (state: CardState, line: string, actions: CardAction[]): Card => ({ state, badge: CARD_BADGE[state], line, actions })
  const adopted = run.items.filter((one) => one.state === 'adopted')
  if (run.phase === 'failed') return card('failed', run.why || `${name} could not start. Nothing was adopted.`, ['open', 'close'])
  if (run.phase === 'stopped') {
    const before = adopted.length ? ` ${adopted.length === 1 ? `${adopted[0]!.ref} was` : `${adopted.length} items were`} adopted before.` : ' Nothing was adopted.'
    return card('stopped', `Stopped.${before}${run.why ? ` ${run.why}` : ''}`, ['close'])
  }
  if (run.phase === 'done') {
    if (!adopted.length) return card('stopped', 'Nothing stays adopted.', ['close'])
    const spaces = [...new Set(adopted.map((one) => one.into ?? one.proposal?.said ?? '').filter(Boolean))]
    const into = spaces.length ? ` into ${namesSaid(spaces)}` : ''
    return card('adopted', `Adopted ${itemsSaid(adopted)}${into}.`, ['undo', 'close'])
  }
  if (run.needs) return card('needs-you', `${name} asks: ${clip(run.needs, 120)}`, ['open', 'stop'])
  const proposed = confirmable(run)
  if (proposed.length) {
    const left = run.items.filter((one) => one.state === 'waiting' || one.state === 'proposed')
    const spaces = [...new Set(proposed.map((one) => one.proposal!.said))]
    const line =
      proposed.length === left.length && spaces.length === 1 ? `${name} proposes ${spaces[0]}` : `${name} proposes spaces for ${proposed.length} of ${left.length} ${left.length === 1 ? 'item' : 'items'}`
    return card('proposed', line, ['confirm', 'open', 'stop'])
  }
  const items = kept(run)
  const done = adopted.length ? ` · ${adopted.length} adopted` : ''
  if (run.phase === 'starting') return card('starting', `Starting ${name} to adopt ${itemsSaid(items)}…`, ['open', 'stop'])
  return card('working', `Adopting ${itemsSaid(items)} with ${name}…${done}`, ['open', 'stop'])
}

/** Whether a run's card is shown now: live, or ended within `CARD_LINGER_MS` and not closed by the person. */
export const cardShown = (run: { phase: RunPhase; ended: number | null; dismissed?: boolean }, now: number): boolean =>
  !run.dismissed && (runLive(run.phase) || (run.ended !== null && now - run.ended <= CARD_LINGER_MS))

/**
 * The prompt one agent is started with to place SEVERAL tracker items (`adoptPrompt` is one item's): each
 * item, that it may put related ones in one space, and that a stop is to be obeyed. Kept short; the agent
 * reads the rest with the tools.
 */
export function adoptManyPrompt(input: { project: string; kehikko: string | null; items: readonly { ref: string; title: string; url: string; repo: string; host: string }[] }): string {
  const lines = input.items.map((item) => `- ${item.ref}${item.host && item.repo ? ` in ${item.host}/${item.repo}` : ''}: “${item.title}”${item.url ? ` ${item.url}` : ''}`)
  return [
    `Please adopt these ${input.items.length} tracker items into spaces of the Kehikot project at ${input.project}:`,
    ...lines,
    '',
    'Adopting means choosing the space (at any depth) each item belongs to, and the earlier conversations that worked on it, so they are filed together. No space names them yet. Related items may go into one space.',
    '',
    `Use Kehikot’s tools, passing project: "${input.project}"${input.kehikko ? ` (this kehikko is "${input.kehikko}")` : ''}:`,
    '- my_place and read_canvas for the project’s spaces;',
    '- read_inbox and read_tracker (with the refs above) for the items and their activity;',
    '- your own session history for conversations that worked on them (a ref, URL or branch);',
    '- then propose_adoption once for EACH item: its ref exactly as above, the space (epic and parts), the conversations’ session ids and a one-sentence why.',
    '',
    'propose_adoption only proposes: the person confirms each in Kehikot. Do not edit Kehikot’s files yourself. If you are told the adoption was stopped, stop: propose nothing more.',
  ].join('\n')
}

/** What the conversation is told when the person stops the adoption: a message in it, through the host's delivery. */
export const stopMessage = (refs: readonly string[]): string =>
  `The person stopped this adoption (${refs.join(', ')}). Stop now: propose nothing more and change nothing. Any proposal from here on is ignored.`

/** What the conversation is told when the person takes one item out. */
export const outMessage = (ref: string): string => `The person took ${ref} out of this adoption. Propose nothing for it.`

/** What a stopped run says about its conversation: no provider offers a stop, so it is left, and told. */
export const STOPPED_SAID = {
  told: (name: string) => `${name}’s conversation was told to stop, and is left in its container.`,
  untold: (name: string, why: string) => `${name}’s conversation could not be told to stop (${why}); nothing more it proposes is taken.`,
  none: 'No conversation had started.',
} as const

/** What `propose_adoption` answers for an item no live adoption holds any more. */
export const PROPOSE_SAID = {
  stopped: (ref: string) => `The adoption of ${ref} was stopped by the person. Nothing was proposed; propose nothing more.`,
  out: (ref: string) => `The person took ${ref} out of this adoption. Nothing was proposed.`,
  other: (ref: string, name: string) => `${ref} is being adopted in another conversation Kehikot started with ${name}; only that conversation proposes for it. Nothing was proposed.`,
} as const

/**
 * What one Adopt… adopts (`inbox.adoptWith` on an item): every item waiting to be adopted in that project,
 * newest first — the Inbox's one row of them — with the pressed one among them even when the list read
 * before it came. One item alone is that item.
 */
export function batchOf(waiting: readonly { id: string; entered: number }[], pressed: string): string[] {
  const ids = [...waiting].sort((a, b) => b.entered - a.entered).map((one) => one.id)
  return ids.includes(pressed) ? ids : [pressed, ...ids]
}
