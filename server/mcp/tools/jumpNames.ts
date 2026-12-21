import { LIMITS, spaceWords as placeSpaceWords } from 'kehikot-module-protocol'

import { spaceArgOf } from '../../../src/shared/spaceAddress.ts'
import { type Canvas } from '../../projects/canvases.ts'
import { type Project } from '../../projects/projects.ts'
import { listWords, missingSaid, same, trimmedPath } from '../words.ts'

export function targetSpaceWords(askedEpic: string | undefined, epic: string | null, parts: string[] | undefined, space: string[] | undefined): string | null {
  if (space && !space.length) return 'Root, the whole project'
  if (askedEpic !== undefined && epic !== null) {
    const words = placeSpaceWords({ epic, parts: parts ?? [], space: space ?? null })
    return parts !== undefined && parts.length === 0 && !space ? `${words} (the whole space, no sub-spaces picked)` : words
  }
  if (parts === undefined) return null
  return parts.length ? `sub-space${parts.length === 1 ? '' : 's'} ${parts.join(', ')}` : 'the whole space (no sub-spaces picked)'
}

/** A place an agent named, resolved strictly against this host: what `jump` sends and `offer_jump` files. */

/** The target arguments as given, each read and bounded; undefined for one left out. */
export interface TargetArgs {
  askedProject: string | undefined
  askedKehikko: string | undefined
  askedEpic: string | undefined
  askedSpace: ReturnType<typeof spaceArgOf>
  askedParts: string[] | undefined
  step: number | null
}

/** One named target, trimmed: undefined when left out, null when it is not a name. */
function nameOf(value: unknown): string | undefined | null {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string' || !value.trim() || value.length > 512) return null
  return value.trim()
}

/** The target arguments `jump` and `offer_jump` share, read and bounded before anything is looked up; or why not. */
export function targetArgsOf(args: Record<string, unknown>, verb: string): TargetArgs | { why: string } {
  const askedProject = nameOf(args.project)
  const askedKehikko = nameOf(args.kehikko)
  const askedEpic = nameOf(args.epic)
  if (askedProject === null) return { why: 'project, when given, is a project’s name, folder or id, as my_place prints it.' }
  if (askedKehikko === null) return { why: 'kehikko, when given, is a kehikko’s name or key, as read_canvas prints it.' }
  if (askedEpic === null) return { why: 'epic (older name of a top-level space), when given, is a top-level space’s id, e.g. "share-links". space takes a space at any depth.' }
  const askedSpace = spaceArgOf(args)
  if (askedSpace === null) return { why: 'space, when given, is a path of space ids (["auth", "login"] or "auth/login") or one id, as read_canvas prints them; [] or "/" is Root, the whole project.' }
  let askedParts: string[] | undefined
  if (args.parts !== undefined && args.parts !== null) {
    if (!Array.isArray(args.parts) || args.parts.length > 64 || !args.parts.every((one) => typeof one === 'string' && one.trim() && one.length <= 200)) {
      return { why: 'parts (older name of direct sub-spaces), when given, is a list of ids or names of the top-level space’s direct sub-spaces, e.g. ["auth"]; [] picks none. space takes a space at any depth.' }
    }
    askedParts = [...new Set((args.parts as string[]).map((one) => one.trim()))]
  }
  const step = args.step
  if (step !== undefined && step !== null && (typeof step !== 'number' || !Number.isInteger(step) || step < 1 || step > 999)) {
    return { why: 'step, when given, is the step’s 1-based number in the top-level space’s steps, a whole number from 1, e.g. step: 7.' }
  }
  if (askedProject === undefined && askedKehikko === undefined && askedEpic === undefined && askedParts === undefined && step == null && !askedSpace) {
    return { why: `${verb} needs somewhere to go: a project, kehikko, space or step — any of them, and what is left out stays.` }
  }
  return { askedProject, askedKehikko, askedEpic, askedSpace, askedParts, step: step == null ? null : (step as number) }
}

/** The one of `many` an exact name picks, case aside — none when two share it. */
function onlyNamed<T>(many: readonly T[], named: (one: T) => boolean): T | undefined {
  const all = many.filter(named)
  return all.length === 1 ? all[0] : undefined
}

/** Each name, strictly: a project's id, its folder, or its exact name — never a prefix or a guess. */
export function projectNamed(projects: readonly Project[], asked: string): Project | { why: string } {
  const found =
    projects.find((one) => one.uid === asked)
    ?? projects.find((one) => trimmedPath(one.path) === trimmedPath(asked))
    ?? onlyNamed(projects, (one) => same(one.name, asked))
  if (!found) {
    const two = projects.filter((one) => same(one.name, asked)).length > 1
    return {
      why: `${two ? `More than one project is called ${asked}; name it by its folder.` : `This host has no project ${asked}.`} Its projects: ${listWords(
        projects.map((one) => `${one.name} (${one.path})`),
      )}.`,
    }
  }
  if (found.missing) return { why: missingSaid(found) }
  return found
}

/** A kehikko of the project by its key, id or exact name. */
export function kehikkoNamed(kehikot: readonly Canvas[], project: Pick<Project, 'name'>, asked: string): Canvas | { why: string } {
  const found = kehikot.find((c) => c.key === asked) ?? kehikot.find((c) => String(c.id) === asked) ?? onlyNamed(kehikot, (c) => same(c.name, asked))
  return found ?? { why: `${project.name} has no kehikko ${asked}. Its kehikot: ${listWords(kehikot.map((c) => `${c.name} (key ${c.key})`))}.` }
}

/** A top-level space by its slug or exact title, as its slug. */
export function epicNamed(epics: readonly { slug: string; title?: string | null }[], project: Pick<Project, 'name'>, asked: string): string | { why: string } {
  const found = epics.find((one) => one.slug === asked) ?? onlyNamed(epics, (one) => !!one.title && same(one.title, asked))
  if (found) return found.slug
  return { why: `${project.name} has no top-level space ${asked}. Its top-level spaces: ${listWords(epics.map((one) => (one.title ? `${one.slug} (${one.title})` : one.slug)))}.` }
}

/** Direct sub-spaces of `epic` by id or heading, as ids; every one has to be there. */
export function partsNamed(held: readonly { id: string; heading?: string | null }[], epic: string, asked: readonly string[]): string[] | { why: string } {
  const parts: string[] = []
  const unknown: string[] = []
  for (const one of asked) {
    const found = held.find((part) => part.id === one) ?? held.find((part) => part.heading && same(part.heading, one))
    if (found) parts.push(found.id)
    else unknown.push(one)
  }
  if (unknown.length) {
    return { why: `${epic} has no sub-space ${unknown.join(', ')}. Its direct sub-spaces: ${listWords(held.map((part) => (part.heading ? `${part.heading} (${part.id})` : part.id)))}.` }
  }
  return parts
}

/**
 * A step of `epic` by its 1-based number, with its title. `steps` null is steps kept where this host
 * cannot read them — a paper's sections: walked anyway, and the containers say (`unchecked`).
 */
export function stepNamed(steps: readonly { title?: unknown }[] | null, epic: string, step: number): { title: string | undefined; unchecked: boolean } | { why: string } {
  if (!steps) return { title: undefined, unchecked: true }
  if (!steps.length) return { why: `Nobody has written steps for ${epic} yet, so there is no step ${step}.` }
  if (step > steps.length) {
    const listed = steps.map((one, i) => `${i + 1} ${typeof one.title === 'string' ? one.title : ''}`.trim())
    return { why: `${epic} has ${steps.length} step${steps.length === 1 ? '' : 's'}, so there is no step ${step}. Its steps: ${listWords(listed)}.` }
  }
  const found = steps[step - 1]?.title
  return { title: typeof found === 'string' && found.trim() ? found.trim().slice(0, LIMITS.TITLE) : undefined, unchecked: false }
}
