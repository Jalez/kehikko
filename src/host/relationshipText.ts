/**
 * Where the other end of a relationship is, right now.
 *
 * It qualifies every direct relationship, because the events bus deliberately
 * delivers across canvases — see `ModuleFrame.tsx`, which joins a module to the
 * bus whether or not its container is on the open kehikko, so that "near or far" is
 * the module's comparison rather than the host's rule. A counterpart on another
 * kehikko is therefore genuinely reachable, and one that is on no kehikko at
 * all genuinely is not: it has no frame, so there is nothing to post into.
 */
export type Reach =
  /** On the kehikko that is open. */
  | { where: 'here' }
  /** Placed, but on other kehikkos. Named, because "which one" is the question. */
  | { where: 'elsewhere'; kehikkos: string[] }
  /** Registered and answering, and on no kehikko. Nothing is framed to hear. */
  | { where: 'unplaced' }
  /** Registered and not answering. */
  | { where: 'silent' }

/** The module at the other end, when there is one to name. */
export interface Counterpart {
  id: string
  /** What it calls itself, or its id when the host never read a manifest. */
  name: string
  reach: Reach
}
export interface Relationship {
  kind: 'emits' | 'consumes' | 'selection' | 'passage' | 'location' | 'address' | 'containers' | 'navigation'
  /**
   * Which end of a context kind this module is.
   *
   * Only on `selection`, `passage` and `containers`, because only they have two ends to be.
   * `emits` and `consumes` say their direction in the kind itself, and
   * `navigation` genuinely has one end — moving the canvas is felt by whatever
   * is on it, and nothing declares that it follows the subject beyond the mode
   * scope it already declared.
   *
   * A separate field rather than five more kinds, so that everything that
   * reasons about WHAT travels — the icon, the noun in the sentence, the
   * argument for drawing a passage apart from a selection — keeps reading one
   * word, and only the two places that care about direction read two.
   */
  role?: 'sets' | 'reacts'
  /**
   * Whether the host itself carries something between two named programs.
   *
   * True only of the event kinds. The user asked about both direct and indirect
   * interaction and they must not look alike: "the host hands one module's
   * notification to another" and "this can move the canvas, which
   * everything on it feels" are claims of different strength.
   */
  direct: boolean
  /** The format, for the event kinds. */
  extension?: string
  /**
   * The other ends, when both halves were declared. Never empty when present.
   *
   * Populated for the event kinds, where the host carries the payload, and for
   * the context kinds, where it does not — see the header. `direct` is what
   * separates those two, not this.
   */
  with: Counterpart[]
  /**
   * How many OTHER modules on the open kehikko are told, for the indirect
   * kinds — that being the whole of what the host can say about who feels it.
   * The context goes to every frame on the canvas; `context.ts` is explicit
   * that this host does not compose a different one per container.
   */
  told: number
}

/**
 * The plain sentence for one relationship, for a tooltip.
 *
 * Here rather than in the component for the reason the derivation is here: the
 * wording is the claim. "Emits" and "consumes" are jargon and a badge is too
 * small for a sentence, so the sentence is the tooltip — and it is the thing
 * that must not overstate, which makes it worth testing.
 *
 * Nothing here says an event IS being delivered. The host carries one when both
 * ends have a frame, and this function is looking at a registry rather than at
 * the bus; what it states is what each side declared, and where the other side
 * is. Those two the host can vouch for.
 */
export function sentenceFor(name: string, relationship: Relationship): string {
  const { kind } = relationship

  if (kind === 'emits' || kind === 'consumes') return formatExchange(name, relationship)

  if (kind === 'navigation') {
    return relationship.told > 0
      ? `${name} can ask this kehikko to show a different space. The canvas moves its subject and tells every module on it — ${count(relationship.told)} beside this one right now — so everything here follows at once.`
      : `${name} can ask this kehikko to show a different space. The canvas would move its subject and tell every module on it; nothing else is on this one.`
  }

  /*
   * The receiving half, and the sentence works hard because the claim is weak.
   *
   * Both halves of it are things two modules wrote about themselves. The host
   * checked neither, carries nothing between them, and would broadcast the
   * context to this module whether or not it had said a word — so the sentence
   * says all three of those out loud rather than letting "X reacts to what Y
   * sets" be read as a wire between them.
   */
  if (relationship.role === 'reacts') {
    if (kind === 'address') {
      return `${name} says it shows pages, and ${names(relationship.with)} ${relationship.with.length === 1 ? 'says it can' : 'say they can'} hand it a web address to open. The address is in the context every module on the kehikko is told, stamped with who handed it over; what a module says about itself is all the host goes on, and it opens nothing outside the canvas.`
    }
    const noun = kind === 'passage' ? 'a passage' : kind === 'location' ? 'a place in a change’s code' : kind === 'containers' ? 'what the containers show' : 'a selection'
    const what =
      kind === 'passage'
        ? 'where in a document somebody is pointing'
        : kind === 'location'
          ? 'which line of a change somebody is pointing at'
          : kind === 'containers'
          ? 'what they are showing'
          : 'which references somebody has picked out'
    return `${name} says it reacts to ${noun}, and ${names(relationship.with)} ${relationship.with.length === 1 ? 'says it can say' : 'say they can say'} ${what}. Both are what the modules say about themselves — the host broadcasts the context to every module on the kehikko in any case, and it carries nothing between these two.`
  }

  const nounFor = kind === 'passage' ? 'a passage' : kind === 'location' ? 'a place in a change’s code' : kind === 'containers' ? 'what the containers show' : 'a selection'
  const reacting = relationship.with.length
    ? `${names(relationship.with)} ${relationship.with.length === 1 ? 'says it' : 'say they'} react${relationship.with.length === 1 ? 's' : ''} to ${nounFor}, in ${relationship.with.length === 1 ? 'its own manifest' : 'their own manifests'}.`
    : `None of them says in its manifest that it reacts to ${nounFor}, so this does not name one.`

  if (kind === 'containers') {
    return relationship.told > 0
      ? `${name} can say what its container is showing — which references, and which places in which documents — and the host puts it in the list of containers every module on this kehikko is told, beside whether the container is picked out, ${count(relationship.told)} beside this one right now. ${reacting}`
      : `${name} can say what its container is showing — which references, and which places in which documents — and the host puts it in the list of containers every module on the kehikko is told, beside whether the container is picked out; nothing else is on this one. ${reacting}`
  }

  if (kind === 'address') {
    const then =
      'A module that says it shows pages opens it there. With none on the kehikko the person is asked whether to open it in their own browser or to add one, and nothing is opened before they choose.'
    return relationship.told > 0
      ? `${name} can hand a web address to the canvas — a design document, a preview, a log — and the host puts it in the context every module on this kehikko is told, ${count(relationship.told)} beside this one right now. ${then} ${reacting}`
      : `${name} can hand a web address to the canvas — a design document, a preview, a log — and the host puts it in the context every module on the kehikko is told; nothing else is on this one. ${then} ${reacting}`
  }

  if (kind === 'location') {
    return relationship.told > 0
      ? `${name} can say which line of a change somebody is pointing at — the change, the file, the lines, and whether to look there or comment there — and the host puts it in the context every module on this kehikko is told, ${count(relationship.told)} beside this one right now, for as long as the change stays picked out. ${reacting}`
      : `${name} can say which line of a change somebody is pointing at — the change, the file, the lines, and whether to look there or comment there — and the host puts it in the context every module on the kehikko is told, for as long as the change stays picked out; nothing else is on this one. ${reacting}`
  }

  if (kind === 'passage') {
    return relationship.told > 0
      ? `${name} can say where in a document somebody is pointing — which file, which page, which bytes, and what they said — and the host puts it in the context every module on this kehikko is told, ${count(relationship.told)} beside this one right now. ${reacting}`
      : `${name} can say where in a document somebody is pointing — which file, which page, which bytes, and what they said — and the host puts it in the context every module on the kehikko is told; nothing else is on this one. ${reacting}`
  }

  return relationship.told > 0
    ? `${name} can say which references somebody has picked out, and the host puts them in the context every module on this kehikko is told — ${count(relationship.told)} beside this one right now. ${reacting}`
    : `${name} can say which references somebody has picked out, and the host puts them in the context every module on the kehikko is told; nothing else is on this one. ${reacting}`
}

function names(others: readonly Counterpart[]): string {
  if (others.length === 1) return others[0]?.name ?? ''
  const all = others.map((one) => one.name)
  const last = all.pop()
  return `${all.join(', ')} and ${last}`
}

function count(n: number): string {
  return n === 1 ? 'one module' : `${n} modules`
}

/**
 * Where the other ends are, as one clause.
 *
 * It is the honest half of a direct badge. An event that has nowhere to land
 * because the counterpart is on no kehikko is a relationship that exists on
 * paper and is carrying nothing, and saying otherwise would be the error this
 * whole file is written against.
 */
function whereClause(others: readonly Counterpart[]): string {
  if (others.length !== 1) {
    const reachable = others.filter((one) => one.reach.where === 'here' || one.reach.where === 'elsewhere')
    if (!reachable.length) return 'None of them is on a kehikko right now, so nothing is being carried.'
    return `${reachable.length} of them ${reachable.length === 1 ? 'is' : 'are'} on a kehikko right now.`
  }
  const only = others[0]
  if (!only) return ''
  const reach = only.reach
  switch (reach.where) {
  case 'here':
    return `${only.name} is on this kehikko.`
  case 'elsewhere':
    return `${only.name} is on ${kehikkoList(reach.kehikkos)} rather than this one — the host carries events across kehikkos, so it hears from here.`
  case 'unplaced':
    return `${only.name} is registered and on no kehikko, so it has no page to be handed one and nothing is being carried.`
  default:
    return `${only.name} is not answering, so nothing is reaching it.`
  }
}

function kehikkoList(kehikkos: readonly string[]): string {
  const quoted = kehikkos.map((one) => `“${one}”`)
  if (quoted.length === 1) return `the kehikko ${quoted[0] ?? ''}`
  const last = quoted.pop()
  return `the kehikkos ${quoted.join(', ')} and ${last}`
}

function formatExchange(name: string, relationship: Relationship): string {
  const { kind, extension } = relationship
  const others = relationship.with
  const list = names(others)
  const opening =
    kind === 'emits'
      ? `${name} says it sends ${extension}, and ${list} ${others.length === 1 ? 'says it shows' : 'say they show'} that format. The host carries it between them.`
      : `${name} says it shows ${extension}, and ${list} ${others.length === 1 ? 'says it sends' : 'say they send'} that format. The host carries it between them.`
  return `${opening} ${whereClause(others)}`
}
