import { meetingSkill } from '../../src/shared/connections.ts'
import { LIMITS, isKehikkoBound, oneLine, skillsThatLoad, type AbsentModule, type Guard, type ModuleSkill, type PlacedGuard, GUARD_LIMITS } from 'kehikot-module-protocol'

import { asRead, type ReadManifest } from '../../src/shared/providers.ts'

import { type Canvas } from '../projects/canvases.ts'

/** A registered module as a session is told of it: what the host knows of it whether or not it answers. */
export interface ModuleAbout {
  id: string
  /** What it calls itself; null when the host never learnt. */
  name: string | null
  /** Its own one line of what it is for, when it has one. */
  summary?: string
  /** What it says to agents on a kehikko it is on (`agentSays`, protocol 2.36.0), when it says anything. */
  agentSays?: string
  /** What it says to agents on a kehikko it is NOT on (`absentSays`, protocol 2.36.0), when it says anything. */
  absentSays?: string
  /** The shell commands it guards in agent sessions on a kehikko it is placed on (`guards`, protocol 2.61.0). */
  guards?: readonly Guard[]
  /** Whether it is on the official list this host vouches for: only such a module is heard where it is absent. */
  official?: boolean
  /** The skills it declares (protocol 2.5.0); empty for one that is not answering. */
  skills: readonly Pick<ModuleSkill, 'name' | 'needs'>[]
  /**
   * What its manifest says that a skill's needs are matched against (protocol 2.21.0): `reacts`,
   * `declares.uses`, `declares.provides`, `declares.agentSessions`, `mcp.subjects` and `build`.
   * Absent for one that is not answering: it meets only a need that names its id.
   */
  manifest?: Omit<ReadManifest, 'id'>
}

/** One container on a session's kehikko, as `POST /host/place` lists it. */
export interface ModuleOn {
  module: string
  name: string
  /** The module's one line, clipped; empty when it has none. Its words, to be read as text. */
  summary: string
  /** What it says to agents (`agentSays`, protocol 2.36.0), clipped; absent when it says nothing. */
  says?: string
  /** The name its MCP door has in the session's config (one of `doors`), or null for a module with none. */
  door: string | null
  /**
   * The skills it offers that can work on this kehikko: every need a skill lists is met by a
   * container's manifest here (`skillsThatLoad`, protocol 2.44.0 — the same rule the module that
   * loads skills runs). Kehikko-bound ones only for a session started by a module that loads skills
   * (`loadsSkillsHere`): that is where such a skill is routed. What CAN load now, not what a session
   * holds: the module that runs it knows that, and says apart what its session lacks (`holds` in the
   * protocol's notes, 2.44.0).
   */
  skills: string[]
}

const SUMMARY_MAX = 200

/**
 * The containers on a session's kehikko, in the order the canvas is read (top to bottom, then left
 * to right, as `read_canvas` lists them), each with its name, its one line, its door's name in the
 * session's config and the skills it offers there. A module the host has never seen answer is
 * still listed — the container is there — by its id, with no door and no skills.
 */
export function modulesOn(
  canvas: (Pick<Canvas, 'placements'> & Partial<Pick<Canvas, 'connections'>>) | null,
  about: readonly ModuleAbout[],
  doors: readonly { module: string; name: string }[],
  /** Whether the module the session is for loads kehikko-bound skills into it. */
  loadsBound = true,
): ModuleOn[] {
  if (!canvas) return []
  const known = new Map(about.map((one) => [one.id, one]))
  /* What is on the kehikko, as a skill's needs are matched against it: each container's manifest, read with the pre-2.21 table. */
  const on = [...new Set(canvas.placements.map((p) => p.i))].map((id) => asRead({ ...(known.get(id)?.manifest ?? {}), id }))
  const seen = new Set<string>()
  const out: ModuleOn[] = []
  for (const p of [...canvas.placements].sort((a, b) => a.y - b.y || a.x - b.x)) {
    if (seen.has(p.i)) continue
    seen.add(p.i)
    const one = known.get(p.i)
    const says = oneLine(one?.agentSays, SUMMARY_MAX)
    out.push({
      module: p.i,
      name: oneLine(one?.name, 80) || p.i,
      summary: oneLine(one?.summary, SUMMARY_MAX),
      ...(says ? { says } : {}),
      door: doors.find((door) => door.module === p.i)?.name ?? null,
      skills: (one?.skills ?? [])
        /* A need is met only by a module whose connection to this skill the person left on here
           (`meetingSkill`, `src/shared/connections.ts`): one switched off is as if it were not here. */
        .filter(
          (skill) =>
            (loadsBound || !isKehikkoBound(skill)) &&
            skillsThatLoad([skill], meetingSkill(canvas.connections, p.i, skill.name, on)).load.length === 1,
        )
        .map((skill) => skill.name),
    })
  }
  return out
}

/**
 * The modules installed here that are NOT on a session's kehikko and say something to sessions
 * there (`absentSays`, protocol 2.36.0), in the order the host knows them. Only a module on the
 * official list: an absent line reaches sessions on every kehikko of every project, where nobody
 * placed the module, so it is heard only from a module this host vouches for. Never the module the
 * session is for, never one on the kehikko, and nothing for a place with no kehikko. Each line is
 * one line of text, clipped (`oneLine`); at most `LIMITS.ABSENT_MODULES`.
 */
export function absentFrom(canvas: Pick<Canvas, 'placements'> | null, about: readonly ModuleAbout[], asker: string): AbsentModule[] {
  if (!canvas) return []
  const on = new Set(canvas.placements.map((p) => p.i))
  const out: AbsentModule[] = []
  for (const one of about) {
    if (one.id === asker || on.has(one.id) || !one.official) continue
    const says = oneLine(one.absentSays, SUMMARY_MAX)
    if (!says) continue
    out.push({ module: one.id, name: oneLine(one.name, 80) || one.id, says })
    if (out.length >= LIMITS.ABSENT_MODULES) break
  }
  return out
}

/**
 * The guards of the modules PLACED on a session's kehikko (protocol 2.61.0), in the order the canvas
 * is read, each with its module's id and name: what the module that runs the session holds every
 * shell command to. Only placed modules — one installed but not on the kehikko guards nothing — and
 * nothing for a place with no kehikko. At most `GUARD_LIMITS.PLACED`.
 */
export function guardsOn(canvas: Pick<Canvas, 'placements'> | null, about: readonly ModuleAbout[]): PlacedGuard[] {
  if (!canvas) return []
  const known = new Map(about.map((one) => [one.id, one]))
  const out: PlacedGuard[] = []
  const seen = new Set<string>()
  for (const p of [...canvas.placements].sort((a, b) => a.y - b.y || a.x - b.x)) {
    if (seen.has(p.i)) continue
    seen.add(p.i)
    const one = known.get(p.i)
    for (const guard of one?.guards ?? []) {
      if (out.length >= GUARD_LIMITS.PLACED) return out
      out.push({ module: p.i, name: oneLine(one?.name, 80) || p.i, guard })
    }
  }
  return out
}
