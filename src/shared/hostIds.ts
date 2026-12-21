/**
 * The ids that are the host's own, and what of the Inbox is the host's word.
 *
 * Two different questions, never answered by one another:
 *
 *  - **May a module have this id?** (`isReservedId`) `kehikko` and every `kehikko.…` are refused to a
 *    module wherever an id comes in: a registration, the official list, an install, a report, a
 *    notice, an offer, a question's `to`. A refusal only; being so spelled earns nothing.
 *  - **Did the host write this entry?** (`isHostEntry`) Its stored `origin` is `host`, which only the
 *    host process's own call sets (`Inbox.report` and `Inbox.notice` with `'host'`). No route,
 *    manifest, module or agent can say it, and an id never stands for it. An entry from before it was
 *    stored is the host's once the host writes it again, and not before.
 *
 * A leaf: it imports nothing, so every half may import it. The lists are spelled here as their own
 * files spell them, held together by a test (`test/inbox-host-origin.test.ts`).
 */

/** The host's own id: what it speaks as. */
const HOST = 'kehikko'

/** The lists of the Inbox the host writes: exactly these. `Inbox` takes `'host'` for no other. */
export const MOVED_QUESTIONS = 'kehikko.questions'
export const HOST_LISTS = [MOVED_QUESTIONS, 'kehikko', 'kehikko.modules', 'kehikko.trackers', 'kehikko.notices', 'kehikko.settings', 'kehikko.whatsnew', 'kehikko.starts', 'kehikko.clearing', 'kehikko.orchestrator', 'kehikko.spaces', 'kehikko.worktrees', 'kehikko.tree', 'kehikko.restarts', 'kehikko.uninstalls', 'kehikko.batches', 'kehikko.connect', 'kehikko.decisions', 'kehikko.launch', 'kehikko.recovery'] as const
const LISTS: ReadonlySet<string> = new Set(HOST_LISTS)
export const isHostList = (module: string): boolean => LISTS.has(module)

/** An id as it would be read by anything that decodes, folds case or drops what is not seen. */
function plain(id: string): string {
  let out = id
  for (let i = 0; i < 4; i += 1) {
    let next = out
    try {
      next = decodeURIComponent(out)
    } catch {
      /* Not an encoding of anything: as it is. */
    }
    next = next.normalize('NFKC').replace(/[\p{C}\p{Z}\s]/gu, '').toLowerCase()
    if (next === out) break
    out = next
  }
  return out
}

/** Whether an id is kept for the host: `kehikko`, `kehikko.…`, and any other spelling of one. */
export function isReservedId(id: string): boolean {
  const read = plain(id)
  return read === HOST || read.startsWith(`${HOST}.`)
}

/** Why a module is refused under such an id, for a person. */
export const reservedSaid = (id: string): string =>
  `"${id.slice(0, 80)}" is refused: Kehikot keeps the name kehikko, and every name that begins with kehikko., for itself. Give the module another id.`

/** What is asked about; one whose origin is not said is not the host's. */
type Written = { module: string; origin?: string }

/** Whether the host process itself wrote an entry: the one thing its trust rests on. */
export const isMovedQuestion = (entry: Written): boolean => entry.origin === 'host' && entry.module === MOVED_QUESTIONS
export const isHostEntry = (entry: Written): boolean => entry.origin === 'host' && isHostList(entry.module)

/** Whether an entry is hidden by the person's "Use inbox" (`src/host/inboxUse.ts`): a muted module's, never one the host wrote. */
export const isMuted = (entry: Written, muted: ReadonlySet<string>): boolean => muted.has(entry.module) && !isHostEntry(entry)

/** Whether an entry stands under one of the host's ids and the host did not write it: kept, and nobody's word. */
export const isUnverified = (entry: Written): boolean => isReservedId(entry.module) && !isHostEntry(entry)

/** Who an unverified entry is said to be by: never a name it was filed with. */
export const unverifiedName = (entry: { module: string }): string => `Unverified (${entry.module})`

/* ---- a module NAMED as the app ---- */

/** Letters of other alphabets, and figures, that are drawn as one of the letters of the app's names. */
const DRAWN_AS: Readonly<Record<string, string>> = {
  к: 'k', κ: 'k', ĸ: 'k', ᴋ: 'k', қ: 'k',
  е: 'e', ε: 'e', є: 'e', ᴇ: 'e', '3': 'e',
  һ: 'h', ʜ: 'h', н: 'h',
  і: 'i', ı: 'i', ι: 'i', ɪ: 'i', l: 'i', '1': 'i', '|': 'i', '!': 'i',
  о: 'o', ο: 'o', ᴏ: 'o', '0': 'o',
  т: 't', τ: 't', ᴛ: 't', '7': 't', '†': 't',
}
/** What takes no ink, or only space: formats, controls, separators, fillers. */
const UNSEEN = /[\p{C}\p{Z}\s͏ᅟᅠ឴឵⠀ㅤﾠ]/gu

/** Whether a name reads as the app's own: "Kehikot" (or "Kehikko"), in any case, width, accent or look-alike letters, with anything unseen between. */
export function readsAsApp(name: string): boolean {
  const letters = [...name.replace(UNSEEN, '').replace(/[™®©]/gu, '').normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '')]
    .map((one) => DRAWN_AS[one] ?? one)
    .join('')
    .replace(/[^\p{L}\p{N}]/gu, '')
  return /^(?:the)?kehi(?:kot|kko)(?:app|host|itseif)?$/.test(letters)
}

/**
 * A module's name as a person is told it: its registered name; "<name> (module <id>)" when that reads
 * as the app's own (`readsAsApp`), with what takes no ink left out; its id when it has none to read.
 */
export function moduleSaid(module: string, name: string | null | undefined): string {
  const said = name ?? ''
  if (!said.replace(UNSEEN, '')) return module
  return readsAsApp(said) ? `${said.replace(/[\p{C}͏ᅟᅠ឴឵⠀ㅤﾠ]/gu, '').trim()} (module ${module})` : said
}

/**
 * The questions of the host's own that are answered from the Inbox: the list, the item's id, and by
 * which way. Exactly these; a new one is added here. `answer` is `POST /host/inbox/answer` (the retired
 * modules' Uninstall / Not now); `adopt` is a tracker item's adopt, adopt with, don't track and undo
 * (`adoptRoutes.ts`); `keep` is a proposed notice's Keep and Decline (`noticeRoutes.ts`). In
 * `kehikko.clearing` (`server/inbox/clearing.ts`): an agent's proposal to clear items is answered (Clear
 * them / Keep them), and what a conversation closed or a proposal cleared is taken back with `undo`
 * (`POST /host/inbox/clearing/undo`). In `kehikko.orchestrator`: what a parent space's conversation did
 * (`act:<n>`, `src/shared/orchestrator.ts`) is taken back with `undo` (`POST /host/orchestrator/take-back`).
 */
export type HostAct = 'answer' | 'adopt' | 'keep' | 'undo'
const HOST_QUESTIONS: readonly { list: (typeof HOST_LISTS)[number]; item: RegExp; by: HostAct }[] = [
  { list: 'kehikko.decisions', item: /^decision:[^:]+:[^:]*:.+$/, by: 'answer' },
  { list: 'kehikko.modules', item: /^retired-installed$/, by: 'answer' },
  { list: 'kehikko.trackers', item: /./, by: 'adopt' },
  { list: 'kehikko.notices', item: /^notice:[1-9]\d{0,14}:[1-9]\d{0,14}$/, by: 'keep' },
  { list: 'kehikko.clearing', item: /^proposal:[1-9]\d{0,14}$/, by: 'answer' },
  /* A quiet worktree's line: Keep, Finish or Remove folder (`server/projects/checkoutCare.ts`). */
  { list: 'kehikko.worktrees', item: /^quiet:\d+$/, by: 'answer' },
  /* The one-time offer to remove finished spaces' merged worktrees: Remove the merged ones / Not now (`checkoutCare.ts`). */
  { list: 'kehikko.worktrees', item: /^tidy:offer$/, by: 'answer' },
  { list: 'kehikko.clearing', item: /^(?:closed|cleared):[1-9]\d{0,14}$/, by: 'undo' },
  /* A parent space's act (`parentActItem`): Take back. An answer (`answer:<n>`) has none. */
  { list: 'kehikko.orchestrator', item: /^act:[1-9]\d{0,14}$/, by: 'undo' },
  /* A space an agent finished (`finish_space`): Reopen or Keep it finished (`src/shared/spaceLifecycle.ts`). */
  { list: 'kehikko.spaces', item: /^finished:[1-9]\d{0,14}$/, by: 'answer' },
  /* A project that waits for its move into the tree of spaces (git tracks its .kehikot, or its move was refused): Move it / Try again, or Not now (`server/inbox/treeOffer.ts`). */
  { list: 'kehikko.tree', item: /^move-to-tree$/, by: 'answer' },
  /* An agent's ask to restart a module, and a module agents' restarts did not bring back: Restart it / Not now (`server/modules/agentRestarts.ts`). */
  { list: 'kehikko.restarts', item: /^(?:ask|failed):[1-9]\d{0,14}$/, by: 'answer' },
  /* A module that keeps failing to come back by itself: Try now / Open the log (`server/modules/recoveryInbox.ts`). */
  { list: 'kehikko.recovery', item: /^down:[A-Za-z0-9._@-]{1,200}$/, by: 'answer' },
  /* A module an agent uninstalled on the person's word: Reinstall / Keep it uninstalled (`server/modules/agentUninstalls.ts`). */
  { list: 'kehikko.uninstalls', item: /^uninstalled:[1-9]\d{0,14}$/, by: 'answer' },
  /* An app an agent connected: Revoke / Keep it (`server/connect/madeByAgents.ts`). */
  { list: 'kehikko.connect', item: /^connected:[a-z0-9][a-z0-9-]{0,39}$/, by: 'answer' },
  /* Several refs moved to a space, or no longer tracked, in one act (protocol 2.172.0, `server/inbox/batches.ts`): Undo. */
  { list: 'kehikko.batches', item: /^batch:[1-9]\d{0,14}$/, by: 'undo' },
]

/** Whether the host wrote this entry AND it is one of its questions, answered that way. */
export const isHostQuestion = (entry: Written & { id: string }, by: HostAct): boolean =>
  isHostEntry(entry) && HOST_QUESTIONS.some((one) => one.by === by && one.list === entry.module && one.item.test(entry.id))
