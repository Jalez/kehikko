import { ScrollText } from 'lucide-react'

import { ago, type Checkout } from '@/host/updates.ts'
import { changelogLabel, doneSaid } from '@/shared/autoUpdates.ts'
import { IconButton } from './IconButton.tsx'
import { ModuleIcon } from './ModuleIcon.tsx'
import { RestartNow } from './UpdateRow.tsx'
import { useUpdates, type UpdatesEngine } from './useUpdatesEngine.tsx'

/** The updates the switch made since the host started, newest first: "Journeys 1.5.0 → 1.6.0 · 4 minutes ago". */
export function UpdatedAutomatically() {
  const engine = useUpdates()!
  const { check, checkouts, now, setMoved } = engine
  const updated = check?.auto?.updated ?? []
  return (
    <section aria-label="Updated automatically" className="rounded-md border px-3 py-2 text-xs" data-testid="updates-auto-updated">
      <p className="text-muted-foreground pb-1">Updated automatically</p>
      <ul className="space-y-0.5">
        {updated.map((one, at) => (
          <li key={`${one.id}-${one.at}`} className="flex flex-wrap items-center gap-x-2" data-testid="updates-auto-row" data-module={one.id}>
            <ModuleIcon id={one.id} name={one.name} className="text-muted-foreground size-3" />
            <span className="min-w-0 flex-1 truncate">{doneSaid(one)}</span>
            {one.major ? (
              <span className="shrink-0 text-[11px] text-amber-800 dark:text-amber-300" data-major>
                major update
              </span>
            ) : null}
            {one.back ? (
              <span className="text-muted-foreground shrink-0 text-[11px]" data-back title="The release it was on needs a newer Kehikot">
                works with this Kehikot
              </span>
            ) : null}
            <span className="text-muted-foreground shrink-0 text-[11px]">{ago(new Date(one.at), now)}</span>
            <ChangelogButton name={one.name} disabled={!one.to} onShow={(opener) => setMoved({ one, repo: repoOf(checkouts, one.id), opener })} />
            {/* Newest first: what a module runs now is about its newest row alone. */}
            {updated.findIndex((other) => other.id === one.id) === at ? <RestartToRun engine={engine} id={one.id} /> : null}
          </li>
        ))}
      </ul>
    </section>
  )
}

/**
 * An update that went in while its module kept running the version before: that it needs a restart, and
 * the restart (two presses for a module that is kept, as in its row). Read from what is true now, so it
 * goes once the module runs the new version.
 */
function RestartToRun({ engine, id }: { engine: UpdatesEngine; id: string }) {
  const { told, retryingIds, armed, retry, restartAnyway } = engine
  const said = told[id]
  /* Somebody's own copy answers (`outside`): a restart from here is only refused. */
  if (!(said?.stale || said?.older) || said.outside) return null
  const retrying = retryingIds.includes(id)
  const held = armed?.id === id ? armed.sentence : null
  return (
    <div className="flex basis-full items-center gap-2 pl-5" data-testid="updates-auto-needs-restart">
      <span className="min-w-0 flex-1">{retrying ? 'Restarting…' : (held ?? 'It needs a restart to run the new version.')}</span>
      {retrying ? null : <RestartNow row={said} armed={held} onAnyway={() => void (said.kept ? restartAnyway : retry)(id)} />}
    </div>
  )
}

/** Where a module's releases are published, from its checkout. */
function repoOf(checkouts: readonly (Checkout | { id: string })[], id: string): string | null {
  const one = checkouts.find((c) => c.id === id)
  return one && 'release' in one ? (one.release?.repo ?? null) : null
}

/** The row's changelog icon: a scroll, "What changed in <name>", its tooltip and name alike. Shows notes and nothing else. */
function ChangelogButton({ name, disabled, onShow }: { name: string; disabled: boolean; onShow(opener: HTMLElement): void }) {
  const label = changelogLabel(name)
  return (
    /* Focus handed back as the notes close does not raise the label (`data-quiet-focus`, which `Hint` reads). */
    <IconButton
      look="bare"
      label={label}
      disabled={disabled}
      data-testid="updates-auto-changelog"
      onClick={(event) => {
        event.preventDefault()
        event.stopPropagation()
        onShow(event.currentTarget)
      }}
      className="text-muted-foreground hover:text-foreground focus-visible:ring-ring relative inline-flex size-4 shrink-0 cursor-default items-center justify-center rounded-sm outline-none after:absolute after:-inset-1 after:content-[''] focus-visible:ring-2 disabled:opacity-40"
    >
      <ScrollText className="size-3" />
    </IconButton>
  )
}
