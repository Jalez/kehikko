import { useEffect, useRef } from 'react'

import { Badge } from '@/components/ui/badge.tsx'
import { isCheckout } from '@/host/updates.ts'
import { updatedTip } from '@/host/updateModel.ts'
import { summaryTags } from '@/host/updateSummaries.ts'
import { hasNotes, releaseSaid, releaseVersion, type ModuleRelease } from '@/shared/moduleReleases.ts'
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
 *  - updated: the release it now runs, its gist and "What's new" — the "Updated" badge on the row's
 *    first line (`UpdatedBadge`) says what happened, its tooltip the detail;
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
  const release = releaseOf(engine, id)
  const said = kind === 'plain' ? changeSaid(engine, id) : release ? releaseSaid(release) : null
  if (!said) return null
  /* What the gist reads: the releases an offered update moves through, or the one it just moved to. */
  const tags = kind === 'plain' ? summaryTags(release) : release?.installed ? [release.installed] : []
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

/** A module that was just updated: the release it moved to, and the tooltip's sentence. Null otherwise. */
export function justUpdated(engine: UpdatesEngine | null, id: string): { tip: string } | null {
  if (!engine || updateKindOf(engine, id) !== 'updated') return null
  const outcome = engine.outcomes[id]
  if (outcome?.kind !== 'updated') return null
  const to = releaseOf(engine, id)?.installed ?? null
  return { tip: updatedTip(outcome.note, to ? releaseVersion(to) : null) }
}

/** "Updated", on the row's first line where "Deprecated" goes and in its form, in the success colour; the detail is its tooltip. */
export function UpdatedBadge({ tip }: { tip: string }) {
  return (
    <Hint label={tip} side="top">
      <Badge variant="outline" tabIndex={0} aria-label={`Updated. ${tip}`} data-module-updated="" className="border-success/50 text-success cursor-default px-1.5 py-0 text-[10px] font-normal">
        Updated
      </Badge>
    </Hint>
  )
}

/**
 * The "Updated" badges stay until the person has seen them: the module list closing on one is that.
 * Each is then acknowledged in the one What's new record (`updatesSeen` → `readInUpdates`) and drops,
 * so the next open shows the module at rest. One rule, whichever way the update came.
 */
export function useUpdatedBadgesSeen(engine: UpdatesEngine | null): void {
  const shown = useRef(new Set<string>())
  const seen = useRef<UpdatesEngine['updatesSeen'] | null>(null)
  const closing = useRef<ReturnType<typeof setTimeout> | null>(null)
  seen.current = engine?.updatesSeen ?? null
  if (engine) for (const one of engine.attention) if (justUpdated(engine, one.id)) shown.current.add(one.id)
  useEffect(() => {
    /* StrictMode runs an effect's cleanup and the effect again at once: that is no close, so it is called off. */
    if (closing.current) clearTimeout(closing.current)
    closing.current = null
    return () => {
      closing.current = setTimeout(() => seen.current?.([...shown.current]), 0)
    }
  }, [])
}
