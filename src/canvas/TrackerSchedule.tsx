import { Button } from '@/components/ui/button.tsx'
import { SETTINGS_TARGETS } from '@/shared/agentSettings.ts'
import { EVERY_CHOICES, type TrackerMode, type TrackerListing } from '@/shared/trackerSources.ts'
import { ChoiceRow, SwitchRow } from './settingsKit.tsx'
import { TARGET_ATTR } from '@/host/settingsTarget.ts'

/** A row a link can land on, lit for a moment when it does. */
export const LIT_ROW = 'rounded-md transition-colors data-[lit=true]:bg-amber-500/10 data-[lit=true]:ring-2 data-[lit=true]:ring-amber-500/50'
export const target = (id: string) => ({ [TARGET_ATTR]: id })

/** The words of each mode in its picker. */
const MODE_CHOICES: ReadonlyArray<{ mode: TrackerMode; said: string }> = [
  { mode: 'schedule', said: 'On a schedule' },
  { mode: 'manual', said: 'Only on Refresh all' },
  { mode: 'off', said: 'Off' },
]

/** What each mode means, under the picker. */
const MODE_ABOUT: Readonly<Record<TrackerMode, string>> = {
  schedule: 'At the interval below while somebody is looking, and when you press Refresh all. An item you open, or one of these sources’ items whose text an agent asks for, is read then if it needs to be.',
  manual: 'Only when you press Refresh all, or when you open, or an agent asks the text of, an item of these sources that was not read yet. Otherwise modules are shown what was last read.',
  off: 'Never, not even on Refresh all. Modules are shown what was last read.',
}

/** "Read the trackers": on a schedule, only on a press, or not at all. */
export function ModeRow({ mode, busy, onChange }: { mode: TrackerMode; busy: boolean; onChange(mode: TrackerMode): void }) {
  return (
    <ChoiceRow
      label="Read the trackers"
      description={MODE_ABOUT[mode]}
      name="When the host reads the trackers"
      value={mode}
      choices={MODE_CHOICES.map((one) => ({ value: one.mode, said: one.said }))}
      disabled={busy}
      onChange={onChange}
      attrs={{ ...target(SETTINGS_TARGETS.trackerMode.target), className: LIT_ROW }}
    />
  )
}

/** "Read again every … while looking". */
export function Schedule({ every, busy, onChange }: { every: number; busy: boolean; onChange(every: number): void }) {
  return (
    <ChoiceRow
      label="Read again every"
      description="While somebody is looking at this project. A reference a space or a module names and nobody has read yet is read by the next one; one an agent names, only when it is of these sources."
      name="Read again every N minutes while somebody is looking"
      value={every}
      choices={[...new Set([...EVERY_CHOICES, every])]
        .filter((n) => n > 0)
        .sort((a, b) => a - b)
        .map((n) => ({ value: n, said: `${n} minutes` }))}
      width="w-36"
      disabled={busy}
      onChange={onChange}
      attrs={{ ...target(SETTINGS_TARGETS.trackerSchedule.target), className: LIT_ROW }}
    />
  )
}

/** "Use this project's git remotes". */
export function RemotesRow({ on, busy, onChange }: { on: boolean; busy: boolean; onChange(on: boolean): void }) {
  return (
    <SwitchRow
      label="Use this project's git remotes"
      description="A GitHub or GitLab remote of the project's repository is a source without being added. Off, only the sources added here are read."
      checked={on}
      disabled={busy}
      onChange={onChange}
      attrs={{ ...target(SETTINGS_TARGETS.trackerRemotes.target), className: LIT_ROW }}
    />
  )
}

export function Broken({ listing, busy, onFresh }: { listing: TrackerListing; busy: boolean; onFresh(): void }) {
  return (
    <div className="space-y-2 rounded-lg border border-destructive/40 px-4 py-3 text-xs" data-tracker-broken>
      <p className="text-destructive">
        This project&apos;s tracker file will not read: {listing.broken?.why}. Nothing is read from it, and nothing will be written over it.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" disabled={busy} onClick={onFresh}>
          Start fresh
        </Button>
        <span className="text-muted-foreground">keeps the old file beside it as trackers.json.broken.</span>
      </div>
    </div>
  )
}
