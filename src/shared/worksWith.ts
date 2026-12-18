/**
 * Which Kehikot apps a module release works with, in words — shared by the
 * server (`server/modules/appProtocols.ts` reads the apps, `server/modules/moduleReleases.ts`
 * says it per release), the Updates menu, "What's new", the modules list and
 * the MCP door. Pure: nothing here asks git or GitHub.
 *
 * ## How it is known
 *
 * A module release pins the protocol package in its `package.json`
 * (`kehikot-module-protocol` … `#v2.6.0`), and the official list may add a
 * floor (`protocol`): that is what the release NEEDS. Every Kehikot app release
 * tags the host commit it was built from (`app-v0.1.39` in Jalez/kehikko), and
 * that commit's `package.json` says which protocol package the app SHIPPED. So
 * the first app whose protocol meets the need is the first Kehikot the release
 * works with.
 *
 * ## Same major, and no further
 *
 * A module built against protocol 2.x is built against 2.x: when Kehikot moves
 * to protocol 3, nothing promises it still runs. The upper bound is said only
 * when an app on a higher major EXISTS — "Works with Kehikot 0.1.15 to 0.1.21
 * (0.1.22 moved to protocol 2)". Before that it is "and later": nobody knows
 * which app will be the first on 3.
 *
 * ## When it cannot be known
 *
 * Offline with nothing cached, or a repository with no app tags: then the
 * apps are unknown, and the sentence says the protocol it needs — "Needs
 * protocol 2.6 or later" — never a guessed app version.
 */

/** One Kehikot app release and the protocol package it shipped: `{ app: '0.1.39', protocol: '2.10.0' }`. */
export interface AppProtocol {
  app: string
  protocol: string
}

export type WorksWith =
  /** The first app that meets `need`; `until` when an app on a later major exists. */
  | { kind: 'from'; need: string; from: string; until: { last: string; next: string; major: number } | null; /** No app on record meets it, but the RUNNING Kehikot does: `from` is its version, or '' when that is not known. */ runningOnly?: true }
  /** No app released yet has the protocol it needs; `newest` is the newest app there is. */
  | { kind: 'unreleased'; need: string; newest: AppProtocol }
  /** Built for a protocol major no app shipped (older than every app on record). */
  | { kind: 'none'; need: string }
  /** The apps could not be read: only the protocol is known. */
  | { kind: 'unknown'; need: string }

const TRIPLE = /^(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/

function triple(version: string): [number, number, number] | null {
  const m = TRIPLE.exec(version)
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null
}

/** Negative when `a` is older than `b`; versions that do not read sort first. */
export function compareVersions(a: string, b: string): number {
  const x = triple(a) ?? [-1, -1, -1]
  const y = triple(b) ?? [-1, -1, -1]
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! - y[i]!
  return 0
}

/** Whether protocol `have` runs a release that needs `need`: the same major, and not older. */
export function satisfies(need: string, have: string): boolean {
  const n = triple(need)
  const h = triple(have)
  if (!n || !h || n[0] !== h[0]) return false
  return compareVersions(have, need) >= 0
}

/** `2.6.0` → `2.6`; `2.6.1` stays. What a person is told a protocol is. */
export function protocolSaid(version: string): string {
  const t = triple(version)
  if (!t) return version
  return t[2] === 0 ? `${t[0]}.${t[1]}` : version
}

/** The higher of two protocol needs, either of which may be missing. */
export function higherNeed(a: string | null | undefined, b: string | null | undefined): string | null {
  if (!a) return b ?? null
  if (!b) return a
  return compareVersions(a, b) >= 0 ? a : b
}

/** Oldest app first, one row per app, only versions that read. */
export function appsInOrder(apps: readonly AppProtocol[]): AppProtocol[] {
  const seen = new Map<string, AppProtocol>()
  for (const one of apps) if (triple(one.app) && triple(one.protocol)) seen.set(one.app, one)
  return [...seen.values()].sort((a, b) => compareVersions(a.app, b.app))
}

/**
 * The running Kehikot is always part of the answer, whatever the app tags read
 * so far say (they are read at most daily, so the newest releases may not be in
 * them yet): when it meets `need`, the release works with it, and it is never
 * said to need a newer one. `have` is its protocol pin and, where known, its
 * app version. A reading that already names an app is left as it is.
 */
export function withRunningHost(works: WorksWith, have: { app?: string | null; protocol?: string | null } = {}): WorksWith {
  if (works.kind === 'from' || !have.protocol || !satisfies(works.need, have.protocol)) return works
  return { kind: 'from', need: works.need, from: have.app && triple(have.app) ? have.app : '', until: null, runningOnly: true }
}

/** Which apps a release that needs `need` works with. `apps` null or empty: not known. */
export function worksWith(need: string, apps: readonly AppProtocol[] | null): WorksWith {
  const major = triple(need)?.[0]
  if (!apps || apps.length === 0 || major === undefined) return { kind: 'unknown', need }
  const ordered = appsInOrder(apps)
  if (ordered.length === 0) return { kind: 'unknown', need }
  const first = ordered.find((one) => satisfies(need, one.protocol))
  if (!first) {
    const newest = ordered[ordered.length - 1]!
    /* Every app is on an older major, or on this one and older: it needs one not released yet. */
    if (triple(newest.protocol)![0] <= major) return { kind: 'unreleased', need, newest }
    return { kind: 'none', need }
  }
  const at = ordered.indexOf(first)
  const next = ordered.slice(at + 1).find((one) => triple(one.protocol)![0] > major)
  if (!next) return { kind: 'from', need, from: first.app, until: null }
  const last = ordered[ordered.indexOf(next) - 1]!
  return { kind: 'from', need, from: first.app, until: { last: last.app, next: next.app, major: triple(next.protocol)![0] } }
}

/**
 * The sentence, in app versions only: "Works with Kehikot 0.1.39 and later",
 * "Works with Kehikot 0.1.15 to 0.1.21 (not 0.1.22 and later)", "Needs a
 * Kehikot newer than 0.1.41", or, when the apps are not known, "Needs a newer
 * Kehikot". The protocol behind it is `worksWithDetail`, for a tooltip.
 */
export function worksWithSaid(works: WorksWith): string {
  switch (works.kind) {
    case 'from':
      if (!works.until) return works.runningOnly && !works.from ? 'Works with this Kehikot and later' : `Works with Kehikot ${works.from} and later`
      return `Works with Kehikot ${works.from === works.until.last ? works.from : `${works.from} to ${works.until.last}`} (not ${works.until.next} and later)`
    case 'unreleased':
      return `Needs a Kehikot newer than ${works.newest.app}`
    case 'none':
      return 'Needs a Kehikot newer than any release so far'
    case 'unknown':
      return 'Needs a newer Kehikot'
  }
}

/**
 * The module-protocol detail behind `worksWithSaid`, for a tooltip only: "module
 * protocol 2.6 or later", "module protocol 1.4 or later; 0.1.22 moved to module
 * protocol 2". A person reads app versions; this is for whoever wants the why.
 */
export function worksWithDetail(works: WorksWith): string {
  const need = `module protocol ${protocolSaid(works.need)} or later`
  return works.kind === 'from' && works.until ? `${need}; ${works.until.next} moved to module protocol ${works.until.major}` : need
}

/**
 * The app is new enough, yet the release is refused: this Kehikot's protocol is older than its version promises
 * (Kehikot 0.28.2 said module protocol 2.197 while built to have 2.202). Naming the app then reads "needs Kehikot
 * 0.28.2 or later (you have 0.28.2)", which nobody can act on: the protocol is what is missing, so say that.
 */
export function protocolIsWhatIsMissing(works: WorksWith | null, have: { app?: string | null }): boolean {
  return works?.kind === 'from' && Boolean(works.from) && Boolean(have.app) && compareVersions(have.app!, works.from) >= 0
}

/** "needs module protocol 2.202 or later; this Kehikot has module protocol 2.197" — the protocol, when the app is not what is missing. */
export function protocolMissingSaid(need: string, has: string | null | undefined): string {
  return `needs module protocol ${protocolSaid(need)} or later${has ? `; this Kehikot has module protocol ${protocolSaid(has)}` : ''}`
}

/**
 * A release this Kehikot cannot run, said with the app versions: "1.7.0 needs
 * Kehikot 0.1.41 or later; you have 0.1.40." `app` is the running app's
 * version when this page is inside the desktop app; without it, the host's
 * protocol is what there is to compare: "…; this Kehikot has protocol 2.10."
 */
export function needsKehikotSaid(version: string, works: WorksWith, have: { app?: string | null; protocol?: string | null } = {}): string {
  if (protocolIsWhatIsMissing(works, have)) return `${version} ${protocolMissingSaid(works.need, have.protocol)}.`
  const youHave = have.app ? `you have ${have.app}` : have.protocol ? `this Kehikot has module protocol ${protocolSaid(have.protocol)}` : null
  const tail = youHave ? `; ${youHave}.` : '.'
  switch (works.kind) {
    case 'from':
      return `${version} needs Kehikot ${works.from} or later${tail}`
    case 'unreleased':
      return `${version} needs a Kehikot newer than ${works.newest.app} (module protocol ${protocolSaid(works.need)} or later)${tail}`
    case 'none':
    case 'unknown':
      return `${version} needs a newer Kehikot (module protocol ${protocolSaid(works.need)} or later)${tail}`
  }
}

/** The first Kehikot app whose protocol meets `need`, or null when no app on record does (or none are known). */
export function firstAppWith(need: string, apps: readonly AppProtocol[] | null | undefined): string | null {
  if (!apps || !triple(need)) return null
  return appsInOrder(apps).find((one) => satisfies(need, one.protocol))?.app ?? null
}

/**
 * What a person is told they must update to, leading with the app:
 * "Kehikot 0.1.110 or later", or "a newer Kehikot" when no app on record has
 * the protocol (or the apps are not known). Never a protocol number.
 */
export function needsAppSaid(need: string, apps: readonly AppProtocol[] | null | undefined): string {
  const app = firstAppWith(need, apps)
  return app ? `Kehikot ${app} or later` : 'a newer Kehikot'
}

/** The module-protocol detail behind it, for a tooltip or a details line: "module protocol 2.50 needed; this Kehikot has 2.49". */
export function protocolDetailSaid(need: string, has?: string | null): string {
  return `module protocol ${protocolSaid(need)} needed${has ? `; this Kehikot has ${protocolSaid(has)}` : ''}`
}

const PROTOCOL_MENTION = /\b(?:the )?(?:module[ -])?protocol v?(\d{1,6}\.\d{1,6}(?:\.\d{1,6})?)\+?(?:( or (?:later|newer|above))|\b)/gi

/**
 * A display transform for a module's release notes, which agents write: a line
 * that says "protocol 2.50" is shown as the app that first shipped it,
 * "Kehikot 0.1.110 or later". A mention no app on record meets is left as
 * written; the notes themselves are never rewritten.
 */
export function appVersionsIn(text: string, apps: readonly AppProtocol[] | null | undefined): string {
  if (!apps || apps.length === 0) return text
  return text.replace(PROTOCOL_MENTION, (whole, need: string) => {
    const app = firstAppWith(need.split('.').length === 2 ? `${need}.0` : need, apps)
    return app ? `Kehikot ${app} or later` : whole
  })
}

/**
 * An install refused for want of a newer app, in app versions: "Notes needs Kehikot 0.1.110 or later."
 * The protocol behind it is for a tooltip (`protocolDetailSaid`), never this sentence.
 */
export function installRefusedSaid(name: string, newer: { protocol: string; has: string; app?: string }): string {
  return `${name} needs ${newer.app ? `Kehikot ${newer.app} or later` : 'a newer Kehikot than this one'}.`
}
