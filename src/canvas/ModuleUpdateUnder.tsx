import { useEffect, useRef } from 'react'

import { Badge } from '@/components/ui/badge.tsx'
import { isCheckout } from '@/host/updates.ts'
import { updatedTip } from '@/host/updateModel.ts'
import { summaryTags } from '@/host/updateSummaries.ts'
import { hasNotes, releaseVersion, type ModuleRelease } from '@/shared/moduleReleases.ts'
import { Hint } from './Hint.tsx'
import { changeSaid, ModuleUpdateDetail, updateKindOf } from './ModuleUpdates.tsx'
import { UpdateGist } from './UpdateGist.tsx'
import { WhatsNew } from './UpdateRow.tsx'
import type { UpdatesEngine } from './useUpdatesEngine.tsx'

/*
 * A module's update INSIDE its own row of the module list ("Kehikko modules", `Modules.tsx`): the row
 * draws it in its `under` slot, so it is part of that row's list item — never a sibling item between
 * two rows. What it says, by `updateKindOf`:
 *
 *  - plain: the version change, what it is at a glance (`UpdateGist`), and "What's new";
 *  - updated: nothing here. The row's green border and the "What's new" badge on its first line
 *    (`UpdatedBadge`) are all of it: the badge opens the notes, its tooltip says the version it went to;
 *  - detail: the whole update row (`ModuleUpdateDetail`).
 */

function releaseOf(engine: UpdatesEngine, id: string): ModuleRelease | undefined {
  const one = engine.attention.find((it) => it.id === id)
  return one && isCheckout(one) ? one.release : undefined
}

/** Under a module's name, inside its row: its update, as `updateKindOf` says it. */
export function ModuleUpdateUnder({ engine, id, name }: { engine: UpdatesEngine | null; id: string; name: string }) {
  const kind = engine ? updateKindOf(engine, id) : null
  if (!engine || !kind) return null
  if (kind === 'detail') {
    return (
      <div data-inline-update-detail="" className="pt-1">
        <ModuleUpdateDetail engine={engine} id={id} />
      </div>
    )
  }
  /* Just updated: the badge on the row's first line says it all, so it costs the row no line. */
  if (kind === 'updated') return null
  const release = releaseOf(engine, id)
  const said = changeSaid(engine, id)
  if (!said) return null
  /* What the gist reads: the releases the offered update moves through. */
  const tags = summaryTags(release)
  /* The version change and "What's new" on one line, the gist on the next at the row's full width:
     beside them it would be cut to nothing in a narrow list. */
  return (
    <div className="text-muted-foreground min-w-0 text-[11px]" data-inline-update-change="" data-kind={kind}>
      <div className="flex min-w-0 items-center gap-1.5">
        <span className="min-w-0 truncate">{said}</span>
        {hasNotes(release) ? <WhatsNew release={release} onShow={(opener) => engine.showModuleNotes(id, name, release, opener)} /> : null}
      </div>
      {release && tags.length ? (
        <div className="flex min-w-0">
          <UpdateGist repo={release.repo} tags={tags} />
        </div>
      ) : null}
    </div>
  )
}

/** A module that was just updated, as its row says it. Null otherwise. */
export interface JustUpdated {
  /** The tooltip: what happened, with the version it went to ("Updated to 1.63.12 and restarted; …"). */
  tip: string
  /** The version it went to ("1.63.12"), when it follows releases. */
  version: string | null
  /** Open the notes of the release it moved to, from `opener`; null when there are none to open. */
  notes: ((opener: HTMLElement) => void) | null
}

/** A module that was just updated: the version it moved to, the tooltip's sentence, and its notes. Null otherwise. */
export function justUpdated(engine: UpdatesEngine | null, id: string, name: string): JustUpdated | null {
  if (!engine || updateKindOf(engine, id) !== 'updated') return null
  const outcome = engine.outcomes[id]
  if (outcome?.kind !== 'updated') return null
  const release = releaseOf(engine, id)
  const version = release?.installed ? releaseVersion(release.installed) : null
  const notes = release && hasNotes(release) ? (opener: HTMLElement) => engine.showModuleNotes(id, name, release, opener) : null
  return { tip: updatedTip(outcome.note, version), version, notes }
}

const BADGE = 'border-success/50 text-success px-1.5 py-0 text-[10px] font-normal'

/**
 * A just-updated module's badge, on the row's first line where "Deprecated" goes and in its form, in the
 * success colour — the words beside the row's green border, so the border is never the only signal.
 * "What's new", a button that opens the notes of the release it moved to; its tooltip says the version it
 * went to. A module with no notes to open (it follows a branch) says "Updated" instead, with the same tooltip.
 */
export function UpdatedBadge({ name, updated }: { name: string; updated: JustUpdated }) {
  const { tip, version, notes } = updated
  if (!notes) {
    return (
      <Hint label={tip} side="top">
        <Badge variant="outline" tabIndex={0} aria-label={`Updated. ${tip}`} data-module-updated="" className={`${BADGE} cursor-default`}>
          Updated
        </Badge>
      </Hint>
    )
  }
  return (
    <Hint label={tip} side="top">
      <Badge asChild variant="outline" className={`${BADGE} hover:bg-success/10 focus-visible:ring-ring cursor-pointer outline-none focus-visible:ring-2`}>
        <button
          type="button"
          data-module-updated=""
          data-module-whats-new=""
          aria-label={version ? `What's new in ${name} ${version}` : `What's new in ${name}`}
          onClick={(event) => {
            event.preventDefault()
            event.stopPropagation()
            notes(event.currentTarget)
          }}
        >
          What's new
        </button>
      </Badge>
    </Hint>
  )
}

/**
 * The just-updated badges ("What's new", and the green border with them) stay until the person has seen them: the module list closing on one is that.
 * Each then drops (`updatesSeen`), so the next open shows the module at rest. One rule, whichever way the update came.
 */
export function useUpdatedBadgesSeen(engine: UpdatesEngine | null): void {
  const shown = useRef(new Set<string>())
  const seen = useRef<UpdatesEngine['updatesSeen'] | null>(null)
  const closing = useRef<ReturnType<typeof setTimeout> | null>(null)
  seen.current = engine?.updatesSeen ?? null
  if (engine) for (const one of engine.attention) if (justUpdated(engine, one.id, one.name)) shown.current.add(one.id)
  useEffect(() => {
    /* StrictMode runs an effect's cleanup and the effect again at once: that is no close, so it is called off. */
    if (closing.current) clearTimeout(closing.current)
    closing.current = null
    return () => {
      closing.current = setTimeout(() => seen.current?.([...shown.current]), 0)
    }
  }, [])
}
