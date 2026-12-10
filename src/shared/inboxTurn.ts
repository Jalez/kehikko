import { isLive, type Entry } from './inbox.ts'

/**
 * Whether a list's writes (`applyList`'s `puts`, over what was `had`) moved more than words: an entry opened or
 * closed, changed state, session or place, or came back from what the person saw or dismissed (a new `entered`).
 * What reads which conversations are where — the parents' view, the spaces' map, whose turn a step is — reads only
 * those; an agent's label, detail or priority changing every second is no news to it (#548, `Inbox.onTurned`).
 */
export function turnedBy(had: readonly Entry[], puts: readonly Entry[]): boolean {
  const before = new Map(had.map((one) => [one.id, one]))
  return puts.some((next) => {
    const was = before.get(next.id)
    return (
      !was ||
      was.closed !== next.closed ||
      was.state !== next.state ||
      isLive(was) !== isLive(next) ||
      was.session !== next.session ||
      JSON.stringify(was.place ?? null) !== JSON.stringify(next.place ?? null)
    )
  })
}
