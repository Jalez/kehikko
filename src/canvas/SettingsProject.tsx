import { ORCHESTRATOR_SETTINGS } from 'kehikot-module-protocol'
import { useEffect, useId, useRef, useState } from 'react'

import { Button } from '@/components/ui/button.tsx'
import { Input } from '@/components/ui/input.tsx'
import { Label } from '@/components/ui/label.tsx'
import { Loading } from '@/components/ui/loading.tsx'
import { fetchUntracked, postRetrack } from '@/host/adoptClient.ts'
import { isGitReason } from '@/host/gitSaid.ts'
import { PARENTS_DOOR, type ParentsDoor, type ParentsDone } from '@/host/parentsClient.ts'
import { fetchBaseBranch, setBaseBranch } from '@/host/projectsClient.ts'
import { notAnswering } from '@/host/reachable.ts'
import { TARGET_ATTR } from '@/host/settingsTarget.ts'
import type { Change } from '@/host/settingsClient.ts'
import { cn } from '@/lib/utils'
import { MessageLimits } from './MessageLimits.tsx'
import { SETTINGS_TARGETS, SUB_SPACE_RUNS_TARGETS, type SettingsAnswer } from '@/shared/agentSettings.ts'
import { CARE_BOUNDS, CARE_COUNTS, CARE_HEADING, careCountFromInput, type CareCount } from '@/shared/checkoutCare.ts'
import { PARENT_WORDS, type ParentChange, type ParentsView } from '@/shared/orchestrator.ts'
import { parentCountRead } from '@/shared/countRead.ts'
import { BASE_BRANCH_SAID, type BaseBranch, type Project } from '@/shared/projects.ts'
import { TRACKER_NEWS_WORDS } from '@/shared/trackerNews.ts'
import { NOTICE_WORDS } from '@/shared/trackerNotices.ts'
import { TRACKERS_ARE_FOR } from '@/shared/trackerSources.ts'
import { GitSaid } from './GitSaid.tsx'
import { Heading, NumberInSentence, NumberRow, Rows, SettingTrouble, SwitchRow } from './settingsKit.tsx'
import { LIT_ROW, TrackerSourcesSettings, type TrackersDoor } from './TrackerSettings.tsx'

/* The project's window (`Settings.tsx` draws it): its base branch, its spaces that run their sub-spaces,
   its running modules, the worktree folders, and its Trackers page. */

/** The words of "Keep this project's modules running" (`server/modules/keepRunning.ts`). */
export const KEEP_RUNNING = {
  label: 'Keep this project’s modules running',
  description:
    'Every module on any kehikko of this project is started in the background and kept running, so switching kehikko shows it at once. ' +
    'Each running module’s server takes roughly 100–300 MB of memory. Off, only the open kehikko’s modules run for it, and the others stop five minutes after you leave them. ' +
    'A module another project keeps running stays up for that project.',
  /** Said under the switch: it is this project's, not the computer's. */
  applies: (name: string) => `Applies only to the project ${name}.`,
} as const

/** The open project, as the Project section needs it. */
export type SettingsProject = Pick<Project, 'id' | 'name' | 'git' | 'home' | 'missing'>

/** How the Project section reads and sets the base branch; injectable for tests. */
export interface BaseBranchDoor {
  load: typeof fetchBaseBranch
  save: typeof setBaseBranch
}

export const BASE_BRANCH_DOOR: BaseBranchDoor = { load: fetchBaseBranch, save: setBaseBranch }

/** Items the person said not to track in this project, each with "Track again" (`inbox.untrack`'s undo). */
function UntrackedItems({ project }: { project: number }) {
  const [list, setList] = useState<{ id: string; ref: string; title: string; at: number }[] | null>(null)
  useEffect(() => {
    let live = true
    void fetchUntracked(project).then((got) => live && setList(got))
    return () => {
      live = false
    }
  }, [project])
  if (!list) return null
  return (
    <section aria-labelledby="settings-untracked" className="min-w-0" data-untracked={list.length}>
      <h4 id="settings-untracked" className="mb-1 text-sm font-medium">
        {NOTICE_WORDS.untracked}
      </h4>
      <p className="text-muted-foreground mb-2 text-xs leading-relaxed">{NOTICE_WORDS.untrackedLead}</p>
      {list.length ? (
        <ul className="overflow-hidden rounded-lg border">
          {list.map((one) => (
            <li key={one.id} className="flex items-center gap-2 border-b px-3 py-2 text-xs last:border-b-0" data-untracked-item={one.id}>
              <span className="min-w-0 flex-1 truncate">
                <span className="font-medium">{one.ref}</span> {one.title}
              </span>
              <Button
                size="sm"
                variant="outline"
                onClick={() => void postRetrack(project, one.id).then(() => setList((was) => (was ?? []).filter((x) => x.id !== one.id)))}
              >
                {NOTICE_WORDS.retrack}
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground text-xs">None.</p>
      )}
    </section>
  )
}

/**
 * Project › Trackers: where the open project's issues and changes are read from — its sources, how
 * they are read, the news to agents — and the items the person said not to track in it. Kehikot's
 * share of the GitHub limit and the Inbox's tracker notices are this computer's (App › Trackers).
 * The bar's Trackers menu only says what was read and links here (`TrackerReading.tsx`).
 */
export function ProjectTrackers({ door, projectName, projectId }: { door: TrackersDoor | null; projectName: string | null; projectId: number | null }) {
  return (
    <>
      <Heading id="trackers" lead={TRACKERS_ARE_FOR}>
        Trackers
      </Heading>
      {door ? (
        <section className="flex min-w-0 flex-col gap-4" data-trackers-project>
          <p className="text-muted-foreground text-xs" data-trackers-for>
            {projectName ? `For ${projectName}. ` : 'For the open project. '}
            Its sources are kept in the project folder; the news switch is saved on this computer, for this project only.
          </p>
          <TrackerSourcesSettings door={door} />
          {door.news ? (
            <section className="min-w-0 space-y-2">
              <h4 className="text-sm font-medium">Agents</h4>
              <div {...{ [TARGET_ATTR]: SETTINGS_TARGETS.trackerNews.target }} className={cn('divide-y rounded-lg border px-4', LIT_ROW)} data-tracker-news={door.news.on ? 'on' : 'off'}>
                <SwitchRow
                  label={TRACKER_NEWS_WORDS.title}
                  description={`${TRACKER_NEWS_WORDS.lead} ${door.news.on ? TRACKER_NEWS_WORDS.on : TRACKER_NEWS_WORDS.off} ${TRACKER_NEWS_WORDS.kept}`}
                  checked={door.news.on}
                  onChange={door.news.onChange}
                />
              </div>
            </section>
          ) : null}
        </section>
      ) : (
        <p className="text-muted-foreground rounded-lg border border-dashed px-4 py-3 text-xs" data-trackers-project="none">
          No project is open. Open one to see and change its sources.
        </p>
      )}
      {projectId !== null ? <UntrackedItems project={projectId} /> : null}
    </>
  )
}

/**
 * Project › Modules: whether this project's modules are kept running. Saved on this computer for this
 * project only (`server/modules/keepRunning.ts`), so it is the person's memory choice for one project and
 * never the project's own file, which everyone working on it shares.
 */
export function ProjectModules({ project, answer, onChange }: { project: SettingsProject; answer: SettingsAnswer | null; onChange(what: Change): void }) {
  const said = answer?.modules
  if (!said) return null
  const keep = said.projects[String(project.id)] ?? said.default
  return (
    <>
      <Heading id="project-modules" lead="Which of this project’s modules Kehikot keeps running in the background.">
        Running modules
      </Heading>
      <Rows>
        <div data-keep-running-setting>
          <SwitchRow
            label={KEEP_RUNNING.label}
            description={`${KEEP_RUNNING.description} ${KEEP_RUNNING.applies(project.name)}`}
            checked={keep}
            onChange={(next) => onChange({ modules: { project: project.id, keep: next } })}
          />
        </div>
      </Rows>
    </>
  )
}

/**
 * Project settings › Worktree folders (`src/shared/checkoutCare.ts`): when the person is asked before another worktree folder is
 * made, and how long work may be quiet before the Inbox asks to keep, finish or remove it. For this computer.
 */
export function CheckoutCareSettings({ answer, onChange }: { answer: SettingsAnswer | null; onChange(what: Change): void }) {
  const care = answer?.checkouts
  if (!care) return null
  return (
    <>
      <Heading id="worktrees" lead={CARE_WORDS.lead}>
        {CARE_HEADING}
      </Heading>
      <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2" data-checkout-care>
        {CARE_COUNTS.map((which) => (
          <CareCountField key={which} which={which} value={care[which]} onChange={(count) => onChange({ checkouts: { [which]: count } })} />
        ))}
      </div>
      <p className="text-muted-foreground text-xs leading-relaxed">{CARE_WORDS.removal}</p>
    </>
  )
}

const CARE_WORDS = {
  lead: 'The folders Kehikot makes beside a repository for each space’s work. On this computer, for every project.',
  counts: {
    folders: { before: 'Ask before making more than', after: 'folders in a project', about: 'You are asked, with what to finish, before one more is made.' },
    quietDays: { before: 'Ask after', after: 'quiet days', about: 'One Inbox line: keep it, finish the space, or remove its folder. Nothing is removed by itself.' },
  },
  removal: 'Removing a merged folder by itself, and how long it waits, is a setting of the module that keeps worktrees. A folder is removed only when nothing in it would be lost.',
} as const

function CareCountField({ which, value, onChange }: { which: CareCount; value: number; onChange(count: number): void }) {
  const words = CARE_WORDS.counts[which]
  return (
    <NumberInSentence
      before={words.before}
      after={words.after}
      about={`${words.about} ${CARE_BOUNDS[which].min} to ${CARE_BOUNDS[which].max}; ${CARE_BOUNDS[which].default} unless you change it.`}
      value={value}
      bounds={CARE_BOUNDS[which]}
      read={(text) => careCountFromInput(which, text)}
      onChange={onChange}
      inputAttrs={{ 'data-checkout-care-count': which }}
    />
  )
}

/**
 * Project › Sub-space runs, its own page (#700) — "Spaces that run their sub-spaces" (protocol 2.128.0): the person's limits for what spaces start in their
 * sub-spaces, how deep that may start, and whether a space's conversation may answer questions its sub-spaces meant
 * for them. Each space's own switch — the root space's, Root, the same as every other — is in that space's menu in the
 * space picker. Machine-level (`frame.sqlite`), never in the project's folder. Every change is a page-only route; no
 * agent reaches any of it.
 */
function ParentChoices({ view, project, door, done, trouble }: {
  view: ParentsView
  project: SettingsProject
  door: Partial<ParentsDoor>
  done: (result: ParentsDone) => void
  trouble: (message: string | null) => void
}) {
  const [confirmation, setConfirmation] = useState('')
  return <>
    {view.parents.filter(line => line.heldQueue || line.live.length > 1 || (line.owner && !line.conversation)).map(line => (
      <div key={JSON.stringify(line.ids)} className="space-y-2 text-sm">
        <strong>{line.names.join(' › ') || 'Root'}</strong>
        <p>Parent conversation {line.owner ? `${line.owner.module} · ${line.owner.session}` : 'unassigned'}</p>
        <p>Choosing a parent gives it the space’s watches, queued briefs and future work. Private messages stay in their original chats.</p>
        {!line.live.length && <p>Resolve duplicate attachments in the agent module and resume the chosen chat, then reopen settings.</p>}
        {line.live.map(one => {
          const conflict = line.live.some(other => other.module === one.module && other.session !== one.session)
          if (conflict) return <p key={one.module + one.session}>Choose one attached chat in {one.name} first, then reopen settings. Conflicting chat {one.session}</p>
          if (!line.heldQueue && !line.conversation && line.owner?.module === one.module && line.owner.session === one.session)
            return <p key={one.module + one.session}>Resume {one.name} · {one.session} and run my_place to activate this choice.</p>
          if (!line.heldQueue && line.conversation?.module === one.module && line.conversation.session === one.session) return null
          const transfer = { project: project.id, space: line.ids, from: line.owner ?? null, to: { module: one.module, session: one.session }, queued: line.queueIds ?? [], watches: line.watches.map(w => w.id) }
          const key = JSON.stringify(transfer)
          const pending = line.queued > 0 || line.watches.length > 0
          return <button type="button" className="block underline" key={one.module + one.session} onClick={() => {
            trouble(null)
            if (pending && confirmation !== key) return setConfirmation(key)
            setConfirmation('')
            void door.choose?.(project.id, line.ids, one, line.owner ?? null, pending ? transfer : undefined).then(done)
          }}>{pending && confirmation === key ? `Confirm transfer of queued briefs [${transfer.queued.join(', ')}] and watches [${transfer.watches.join(', ')}] to` : 'Choose'} {one.name} · {one.session} as parent</button>
        })}
      </div>
    ))}
  </>
}

export function ProjectParents({ project, door = PARENTS_DOOR }: { project: SettingsProject; door?: Pick<ParentsDoor, 'load' | 'save'> & Partial<Pick<ParentsDoor, 'choose'>> }) {
  const [view, setView] = useState<ParentsView | null>(null)
  const [trouble, setTrouble] = useState<string | null>(null)
  useEffect(() => {
    setView(null)
    setTrouble(null)
    if (project.home || project.missing) return
    let live = true
    void door.load(project.id).then((said) => live && setView(said))
    return () => {
      live = false
    }
  }, [project.id, project.home, project.missing, door])
  if (project.home || project.missing) return null
  const done = (got: ParentsDone) => (got.ok ? setView(got.view) : setTrouble(got.why))
  const save = (change: ParentChange) => {
    setTrouble(null)
    void door.save(project.id, change).then(done)
  }
  const W = PARENT_WORDS
  const counts = (['atWork', 'startsAnHour', 'depth'] as const).map((which) => ({ which, bounds: ORCHESTRATOR_SETTINGS[which], words: W[which] }))
  return (
    <div data-parents-settings data-settings-target={SUB_SPACE_RUNS_TARGETS.page} className="space-y-3">
      <Heading id="project-parents" lead={W.lead}>
        {W.heading}
      </Heading>
      {view ? (
        <>
          <p className="text-muted-foreground text-xs leading-relaxed" data-parents-switch-where>
            {W.switchWhere}
          </p>
          <ParentChoices view={view} project={project} door={door} done={done} trouble={setTrouble} />
          <Rows>
            {counts.map(({ which, bounds, words }) => (
              <NumberRow
                key={which}
                label={words.label}
                description={words.about(bounds.min, bounds.max, bounds.default)}
                value={view.settings[which]}
                bounds={bounds}
                read={(text) => {
                  /* Past the bounds is refused in words, never clamped and saved (#741); the field goes back to what is kept. */
                  const got = parentCountRead(which, text)
                  setTrouble(got.ok ? null : got.why)
                  return got.ok ? got.value : null
                }}
                onChange={(next) => save({ [which]: next })}
                inputAttrs={{ 'data-parents-count': which, 'data-settings-target': SUB_SPACE_RUNS_TARGETS[which] }}
              />
            ))}
            <MessageLimits settings={view.settings} save={save} trouble={setTrouble} />
            <div data-parents-answers>
              <SwitchRow label={W.answers} description={W.answersAbout} checked={view.settings.answersForMe} onChange={(next) => save({ answersForMe: next })} />
            </div>
          </Rows>
          <p className="text-muted-foreground text-xs leading-relaxed">{W.twice}</p>
          <p className="text-muted-foreground text-xs leading-relaxed" data-parents-never>
            {W.never}
          </p>
          {view.never ? <p className="text-muted-foreground text-xs">{W.conversationsNever}</p> : null}
        </>
      ) : null}
      {trouble ? <SettingTrouble>{trouble}</SettingTrouble> : null}
    </div>
  )
}

type ProjectSettingsProps = { project: SettingsProject; door: BaseBranchDoor }

function useBaseBranch({ project, door }: ProjectSettingsProps) {
  const field = useId()
  const [base, setBase] = useState<BaseBranch | null>(null)
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const asked = useRef<string | null>(null)
  const [trouble, setTrouble] = useState<string | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  const unavailable = project.home
    ? 'No project is picked yet. Pick one to set its base branch.'
    : project.missing
      ? `${project.name} is not where it was, so its settings cannot be read.`
      : !project.git
        ? `${project.name} is not a git repository, so it has no base branch.`
        : null

  useEffect(() => {
    setBase(null)
    setTrouble(null)
    setSaid(null)
    if (unavailable) return
    const stop = new AbortController()
    door
      .load(project.id, stop.signal)
      .then((read) => {
        if (stop.signal.aborted) return
        setBase(read)
        setTyped(read.set ?? '')
      })
      .catch((error) => !stop.signal.aborted && setTrouble(notAnswering(error)))
    return () => stop.abort()
  }, [project.id, door, unavailable])

  const submit = async (branch: string | null) => {
    asked.current = branch
    setBusy(true)
    setTrouble(null)
    setSaid(null)
    try {
      const done = await door.save(project.id, branch)
      if (!done.ok) {
        setTrouble(done.why)
        return
      }
      setBase(done.base)
      setTyped(done.base.set ?? '')
      setSaid(done.said)
    } catch (error) {
      setTrouble(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  const wanted = typed.trim()
  const unchanged = base !== null && wanted === (base.set ?? '')
  const inForce = base === null
    ? <Loading label="Reading…" />
    : base.set
      ? `${base.set} is set for this project.${base.origin && base.origin !== base.set ? ` Origin’s default is ${base.origin}.` : ''}`
      : base.origin
        ? `Nothing is set, so origin’s default is used: ${base.origin}.`
        : 'Nothing is set, and origin does not say its default branch. Name one.'

  return { field, base, typed, setTyped, busy, asked, trouble, said, unavailable, submit, wanted, unchanged, inForce }
}

/**
 * Project: the open project's own settings, kept in its `.kehikot/host/settings.json`
 * so everyone working on it shares them. Its base branch is a field and a
 * Save, since the host checks the branch on origin before it takes it.
 */
export function ProjectSettings(props: ProjectSettingsProps) {
  const { project } = props
  const { field, base, typed, setTyped, busy, asked, trouble, said, unavailable, submit, wanted, unchanged, inForce } = useBaseBranch(props)

  return (
    <>
      <Heading id="project" lead={`Kept in ${project.name}’s folder, so everyone working on it shares it.`}>
        Base branch
      </Heading>
      {unavailable ? (
        <p className="text-muted-foreground rounded-lg border border-dashed px-4 py-3 text-xs" data-base-branch="unavailable">
          {unavailable}
        </p>
      ) : (
        <form
          className="min-w-0 space-y-2 rounded-lg border px-4 py-3.5"
          data-base-branch={base === null ? 'reading' : base.set ? 'set' : 'default'}
          onSubmit={(event) => {
            event.preventDefault()
            if (wanted) void submit(wanted)
            else if (base?.set) void submit(null)
          }}
        >
          <div className="space-y-1">
            <Label htmlFor={field} className="text-sm">
              Base branch
            </Label>
            <p id={`${field}-about`} className="text-muted-foreground text-xs leading-relaxed">
              {BASE_BRANCH_SAID}
            </p>
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Input
              id={field}
              value={typed}
              onChange={(event) => setTyped(event.currentTarget.value)}
              placeholder={base?.origin ?? 'main'}
              aria-describedby={`${field}-about ${field}-now`}
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              disabled={busy || base === null}
              className="h-8 w-full font-mono text-xs sm:w-64"
            />
            <Button type="submit" size="sm" className="h-8" disabled={busy || base === null || unchanged}>
              {busy ? 'Checking origin…' : 'Save'}
            </Button>
            {base?.set ? (
              <Button type="button" variant="ghost" size="sm" className="h-8" disabled={busy} onClick={() => void submit(null)}>
                Use origin’s default
              </Button>
            ) : null}
          </div>
          <p id={`${field}-now`} className="text-muted-foreground text-xs" data-base-branch-now>
            {inForce}
          </p>
          {said ? (
            <p role="status" className="text-xs" data-base-branch-said>
              {said}
            </p>
          ) : null}
          {trouble ? (
            <SettingTrouble>
              <GitSaid said={trouble} />
              {isGitReason(trouble) ? (
                <Button type="button" variant="outline" size="sm" className="ml-2 h-6" disabled={busy} onClick={() => void submit(asked.current)}>
                  Retry
                </Button>
              ) : null}
            </SettingTrouble>
          ) : null}
        </form>
      )}
    </>
  )
}
