import { useState, type ReactNode } from 'react'

import { ModuleList } from '@/canvas/Modules.tsx'
import { useModuleNotes } from '@/canvas/ReleaseNotesControls.tsx'
import { UpdatesContext, type UpdatesEngine } from '@/canvas/Updates.tsx'
import { TooltipProvider } from '@/components/ui/tooltip.tsx'
import type { Outcome } from '@/host/updates.ts'
import type { Presence, RegistryView } from '@/host/registry.ts'
import type { ModuleRelease } from '@/shared/moduleReleases.ts'

/*
 * The module list ("Kehikko modules") with one module's update in each of its states, from a stand-in
 * update engine: what the DOM test (`test/module-update-notes-dom.test.tsx`) and the screenshot page
 * (`dev/visual/module-updates.tsx`) both draw. "What's new" opens the real notes dialog
 * (`useModuleNotes`), which reads `/host/release-notes` through whatever `fetch` the caller set.
 * `useStandInEngine` is the engine alone, for a list of several modules (`moduleRowsStandIn.tsx`).
 */

export const REPO = 'owner/kehikko-example'
export const ID = 'kehikot.example'

/** A release reading that moves from `installed` to the first of `notes` (newest first). */
export function offered(installed: string, notes: string[]): ModuleRelease {
  return { follows: 'release', installed, newest: notes[0]!, target: notes[0]!, notes, needsNewer: null, repo: REPO, error: null }
}

/** A release reading that is on `installed` and has nothing newer. */
export function level(installed: string): ModuleRelease {
  return { follows: 'release', installed, newest: installed, target: null, notes: [installed], needsNewer: null, repo: REPO, error: null }
}

export const RESTARTED: Outcome = { kind: 'updated', note: 'Updated and restarted; anything it was running was ended.', restart: null, installFailed: null }

/** A module's checkout as the update engine reads it, on `release`. */
export const checkout = (release: ModuleRelease, id = ID, name = 'Example') => ({
  id,
  name,
  dir: `/installed/${id}`,
  branch: null,
  commit: 'bb57b0c',
  dirty: false,
  upstream: release.target,
  behind: release.target ? 1 : 0,
  ahead: 0,
  incoming: [],
  fetchFailed: null,
  blocked: release.target ? null : 'already up to date',
  release,
})

type Checkout = ReturnType<typeof checkout>

const AT = 'http://127.0.0.1:7870'
const registry = {
  presences: [
    { id: ID, name: 'Example', at: AT, condition: 'ready', reached: true, line: 'Example answers.' } as Presence,
    { id: 'kehikot.paper', name: 'Paper', at: AT, condition: 'ready', reached: true, line: 'Paper answers.' } as Presence,
  ],
  sweep: { dir: '/x', rejected: [] },
} as unknown as RegistryView

export interface StandIn {
  release: ModuleRelease
  outcome?: Outcome
  /** Up to date and not just updated: the module is only in the engine's `level`, as the engine has a module at rest. */
  atRest?: boolean
  /** Called as the list closes on just-updated badges. */
  onSeen?(ids: readonly string[]): void
}

/** The list, with the one engine stand-in its rows read. */
export function StandInList({ release, outcome, atRest = false, onSeen }: StandIn): ReactNode {
  const one = checkout(release)
  const engine = useStandInEngine(
    atRest ? { attention: [], ready: [], outcomes: {}, level: [one], onSeen } : { attention: [one], ready: outcome ? [] : [one], outcomes: outcome ? { [ID]: outcome } : {}, onSeen },
  )
  return (
    <TooltipProvider>
      <UpdatesContext.Provider value={engine}>
        <ModuleList registry={registry} onCanvas={new Set()} onPlace={() => {}} onUnplace={() => {}} />
      </UpdatesContext.Provider>
    </TooltipProvider>
  )
}

/**
 * An update engine stand-in: `attention` (the modules with an update, offered or just finished), `ready`
 * (those it is offered for) and `outcomes` (how each finished one went).
 */
export function useStandInEngine({
  attention,
  ready,
  outcomes,
  level = [],
  onSeen,
}: {
  attention: Checkout[]
  ready: Checkout[]
  outcomes: Record<string, Outcome>
  /** The modules at rest: up to date, nothing to say but their version, in their open row. */
  level?: Checkout[]
  onSeen?(ids: readonly string[]): void
}): UpdatesEngine {
  const notes = useModuleNotes()
  const [, again] = useState(0)
  return {
    attention,
    ready,
    level,
    outcomes,
    updating: null,
    mine: () => false,
    updateAll: async () => {},
    setAsked: () => {},
    asked: null,
    pins: {},
    told: {},
    steps: {},
    check: { checked: new Date(), previews: {}, protocol: null, restartable: false },
    retryingIds: [],
    cancel: () => {},
    retry: async () => {},
    armed: null,
    restartAnyway: async () => {},
    restartApp: async () => {},
    showModuleNotes: (_id: string, name: string, shown: ModuleRelease, opener: HTMLElement) => {
      notes.show({ repo: shown.repo!, name, tags: shown.notes, works: {}, opener })
      again((n) => n + 1)
    },
    app: null,
    endsAll: null,
    skipped: [],
    everything: ready.length,
    unfetchedOnes: [],
    checkAll: () => {},
    now: new Date(),
    phase: { kind: 'idle' },
    notice: null,
    lastFailed: null,
    moduleNotes: notes,
    updatesSeen: (ids: readonly string[]) => onSeen?.(ids),
  } as unknown as UpdatesEngine
}

/** The notes of a release as `/host/release-notes` answers them: the 1.63.12 release's own words for that tag. */
export function notesBody(tag: string): string {
  if (tag === 'v1.63.12') {
    return [
      "### What's new",
      '- **It no longer stops answering on a busy computer.** The list of conversations and each session’s updates are answered from memory.',
      '- **Try again shows that it is trying.** Pressing Try again now says "Trying…" until the new answer arrives.',
      '- **A slow moment is explained in the log.** When it is held up, its log says for how long.',
      '',
      'Works with Kehikot 0.7.83 and later.',
    ].join('\n')
  }
  if (tag === 'v1.63.20') {
    /* A long headline from before the headline rule, and a long detail: both wrap, neither is cut. */
    return [
      '#### New',
      '',
      '- **A conversation that was already open can now use a module that was installed or updated after it started.** It no longer has to be closed and started again: the module’s tools are offered to it at its next turn, and its log says when they arrived.',
      '- **Space runs chart.** Each space’s runs, drawn over time, in its own tab.',
      '',
      '#### Fixed',
      '',
      '- **Held port on restart.**',
    ].join('\n')
  }
  return `### What's new\n- **What ${tag} brings.** In more words.`
}

/** A `/host/release-notes` answer for `url`, as the host gives it. */
export function notesAnswer(url: string): Response {
  const tag = new URL(url, 'http://x').searchParams.get('tag') ?? ''
  return new Response(JSON.stringify({ repo: REPO, tag, name: `Example ${tag.slice(1)}`, body: notesBody(tag), url: `https://github.com/${REPO}/releases/tag/${tag}`, publishedAt: null, prerelease: false }), {
    headers: { 'content-type': 'application/json' },
  })
}
