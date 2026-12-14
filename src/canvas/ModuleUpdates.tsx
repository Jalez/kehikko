import { Button } from '@/components/ui/button.tsx'
import { cn } from '@/lib/utils'
import { ago, isCheckout } from '@/host/updates.ts'
import { moduleRow } from '@/host/updateModel.ts'
import { hasNotes, needsNewerSaid, releaseSaid } from '@/shared/moduleReleases.ts'
import { UpdateAllButton, UpdateRows, WhatsNew } from './UpdateRow.tsx'
import type { UpdatesEngine } from './useUpdatesEngine.tsx'

/* Each module's update as the module list ("Kehikko modules", `Modules.tsx`) draws it, from the one engine
   the Updates menu (`Updates.tsx`) reads too. */

/**
 * The top of the module list ("Kehikko modules"): when the modules were last checked, what the check
 * or an update said, what "Update all" restarts, what was not updated and why, Check now and Update
 * all. Each module's own update is on its row (`ModuleUpdateDetail`, `InlineUpdate` in `Modules.tsx`).
 */
export function ModuleUpdatesBar({ engine }: { engine: UpdatesEngine }) {
  const { attention, ready, updating, endsAll, skipped, checkAll, check, now, phase, notice, lastFailed, moduleNotes } = engine
  const modules = attention.filter((one) => one.id !== 'host')
  const checking = phase.kind === 'checking'
  return (
    <div className="flex flex-col gap-1.5 border-b px-3 py-2" data-testid="module-updates">
      {checking ? <p className="text-muted-foreground text-xs">Asking GitHub what is new for each module…</p> : null}
      {notice ? <p className="text-muted-foreground text-xs">{notice}</p> : null}
      {lastFailed ? <p className="text-destructive text-xs">{lastFailed.why}</p> : null}
      {check && !lastFailed && !checking ? (
        <p className="text-muted-foreground text-xs" data-testid={modules.length === 0 ? 'module-updates-calm' : 'module-updates-checked'}>
          {modules.length === 0 ? 'Every module is up to date · last checked ' : 'Last checked '}
          {ago(check.checked, now)}
        </p>
      ) : null}
      {ready.length > 1 && !updating && endsAll ? (
        <p className="text-foreground text-xs" data-testid="updates-preview-all">
          {endsAll}
        </p>
      ) : null}
      {skipped.length > 0 && !updating ? <SkippedModules skipped={skipped} /> : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="ghost" size="sm" className="h-6 px-2 text-xs" disabled={updating !== null || checking} onClick={checkAll}>
          Check now
        </Button>
        <UpdateAllButton engine={engine} />
      </div>
      {moduleNotes.dialog}
    </div>
  )
}

/** One module's whole update row, every state and every button (`UpdateRows`), under that module's row in the list. */
export function ModuleUpdateDetail({ engine, id }: { engine: UpdatesEngine; id: string }) {
  /* The module's own row draws its job's step and bar (`ModuleRow`): one bar per running job, so not again here. */
  return <UpdateRows engine={engine} only={(one) => one === id} stepsDrawn />
}

/**
 * How a module's update shows on its row: `plain` is only an Update (one press, and the version change
 * said beside it); `updated` was just updated, said by the row's green border and "What's new" badge (`ModuleUpdateUnder.tsx`);
 * `detail` has more to read or decide — a failure, a kept module, a pin, a release that needs a newer
 * Kehikot, what is running — and gets the whole update row (`ModuleUpdateDetail`).
 */
export function updateKindOf(engine: UpdatesEngine, id: string): 'plain' | 'updated' | 'detail' | null {
  const one = engine.attention.find((it) => it.id === id)
  if (!one) return null
  const running = engine.updating && engine.mine(id) ? engine.updating.running[id]! : null
  const { pins, told, outcomes } = engine
  const outcome = outcomes[id]
  if (outcome?.kind === 'updated' && !running && outcome.restart === null && !outcome.installFailed && !Object.hasOwn(told, id)) return 'updated'
  const row = moduleRow(one, outcomes[id] ?? null, running, Object.hasOwn(pins, id) ? pins[id] : undefined, Object.hasOwn(told, id) ? told[id] : undefined)
  const release = isCheckout(one) ? one.release : undefined
  const needsNewer = release !== undefined && needsNewerSaid(release, { app: engine.app?.current ?? null, protocol: engine.check?.protocol ?? null }) !== null
  return row.state === 'available' && !row.fromSource && !row.autoSaid && !needsNewer && !release?.back ? 'plain' : 'detail'
}

/** The change a plain update makes, in words: "1.5.0 → 1.6.0", or how many commits a followed branch has. */
export function changeSaid(engine: UpdatesEngine, id: string): string | null {
  const one = engine.attention.find((it) => it.id === id)
  if (!one || !isCheckout(one)) return null
  if (one.release?.target) return releaseSaid(one.release)
  return one.behind ? `${one.behind} new commit${one.behind === 1 ? '' : 's'} on ${one.upstream}` : null
}

/**
 * What a module that is up to date runs, and its pins: one quiet line in its OPEN row only (`runs`, in
 * `Modules.tsx`), with "What's new" — a folded row spends no line on its version. Not while it was just
 * updated: its "What's new" badge says that, and nothing else does.
 */
export function ModuleVersionLine({ engine, id }: { engine: UpdatesEngine; id: string }) {
  const { pins, asked, showModuleNotes } = engine
  const one = engine.level.find((it) => it.id === id)
  if (!one || updateKindOf(engine, id) === 'updated') return null
  return (
    <p
      className={cn('text-muted-foreground flex flex-wrap items-center gap-x-2 text-[11px]', asked === id && 'ring-ring rounded-sm ring-2 outline-none')}
      data-testid="updates-level"
      data-updates-id={id}
      tabIndex={asked === id ? -1 : undefined}
    >
      {Object.hasOwn(pins, id) ? (
        <span className="text-amber-700 dark:text-amber-300" data-testid="updates-pinned">
          {pins[id]!.containers} pinned to {pins[id]!.versions.join(', ')}
        </span>
      ) : null}
      {one.release ? (
        <span data-testid="updates-release">{releaseSaid(one.release)}</span>
      ) : (
        <span className="font-mono">
          {one.branch ?? 'detached'} @ {one.commit}
        </span>
      )}
      {hasNotes(one.release) ? (
        <WhatsNew release={one.release} onShow={(opener) => showModuleNotes(id, one.name, one.release!, opener)} />
      ) : null}
    </p>
  )
}

/** What "Update all" left alone, and why. */
function SkippedModules({ skipped }: { skipped: UpdatesEngine['skipped'] }) {
  return (
    <div className="text-foreground px-1 text-xs" data-testid="updates-skipped">
      <p className="font-medium">Not updated:</p>
      <ul className="space-y-0.5">
        {skipped.map((one) => (
          <li key={one.id} data-testid="updates-skipped-item" data-id={one.id}>
            {one.name} — {one.why}
          </li>
        ))}
      </ul>
    </div>
  )
}
