import { AlertTriangle, Bell, MessagesSquare, Plug, Search, Sparkles } from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'

import { Badge } from '@/components/ui/badge.tsx'
import { Button } from '@/components/ui/button.tsx'
import { Input } from '@/components/ui/input.tsx'
import { Label } from '@/components/ui/label.tsx'
import { Switch } from '@/components/ui/switch.tsx'
import { openModuleSettings } from '@/host/openSettings.ts'
import type { Change } from '@/host/settingsClient.ts'
import { TARGET_ATTR } from '@/host/settingsTarget.ts'
import { cn } from '@/lib/utils'
import { active, heldSays, SKILL_STATE_SAYS, skillsSaid, START_HOOK_WHERE, toolSays, toolsSaid, type SettingsAnswer, type SetupHolder, type SkillState, type ToolState } from '@/shared/agentSettings.ts'
import { GITHUB_SHARE, GITHUB_SHARE_TARGET, SHARE_PERCENT, shareFromInput } from '@/shared/githubShare.ts'
import { STARTS_COUNTS, STARTS_MOST, STARTS_MOST_DEFAULT, STARTS_RULES, STARTS_WORDS, type StartsCount, type StartsMost, type StartsRule } from '@/shared/serviceCalls.ts'
import { startsCountRead } from '@/shared/countRead.ts'
import { OWN_SKILLS_MODULE } from '@/shared/skills.ts'
import { NOTICE_EVENTS, NOTICE_WORDS, type NoticeEvent, type NoticeScope, type NoticeSettings } from '@/shared/trackerNotices.ts'
import { KehikkoMark } from './Mark.tsx'
import { ModuleIcon } from './ModuleIcon.tsx'
import { Heading, NumberInSentence, NumberRow, Rows, SettingTrouble, Summary, SwitchRow } from './settingsKit.tsx'
import { SkillsDialog } from './Skills.tsx'

/* The app window's pages drawn from the agent setup's answer (`Settings.tsx` draws the window): Module tools,
   Skills, Conversations with "Agents may start agents", and Trackers as this computer keeps them. */

export type SectionKey = 'tools' | 'skills' | 'hook' | 'notices'

export function Section({ which, answer, onChange }: { which: SectionKey; answer: SettingsAnswer; onChange(what: Change): void }) {
  const { settings, status, hook } = answer

  if (which === 'tools') {
    const doors = status.modules.filter((one) => one.tools !== null)
    return (
      <>
        <Heading id="tools" lead="Each module’s MCP tools, in your agent’s user-wide server list.">
          Module tools
        </Heading>
        <Summary icon={Plug} title="Status">
          <p className="text-sm" data-status="tools">
            {toolsSaid(status)}
            {!active(settings, 'tools') ? ' Nothing is connected for you while this is off.' : ''}
          </p>
          <p className="text-muted-foreground mt-1 text-xs leading-relaxed">
            Only entries Kehikot added are re-pointed or removed; a server you added is never touched.
          </p>
        </Summary>
        <HeldBy holder={answer.setup} on={active(settings, 'tools')} what="Every module’s tools are kept connected" />
        {status.problems.length ? (
          <section aria-labelledby="settings-problems" className="rounded-lg border border-amber-500/40 bg-amber-500/5 px-4 py-3">
            <h4 id="settings-problems" className="flex items-center gap-2 text-sm font-medium">
              <AlertTriangle className="size-4 text-amber-600 dark:text-amber-400" aria-hidden />
              Left alone
            </h4>
            <ul className="mt-1.5 list-disc space-y-1 pl-5 text-xs leading-relaxed">
              {status.problems.map((line) => (
                <li key={line} className="break-words">
                  {line}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {doors.length ? (
          <ModuleExceptions
            kind="tools"
            rows={doors.map((one) => ({
              id: one.id,
              name: one.name,
              out: settings.tools.except.includes(one.id),
              chips: [{ text: toolSays(one), tone: toolTone(one.tools!, one.answering) }],
            }))}
            keep="keep connected"
            disabled={!active(settings, 'tools')}
            onOut={(module, out) => onChange({ except: { kind: 'tools', module, out } })}
          />
        ) : null}
      </>
    )
  }

  if (which === 'skills') {
    /* Kehikot's own skills (the host's row) apart from the modules': `server/agents/ownSkills.ts`. */
    const own = status.modules.find((one) => one.id === OWN_SKILLS_MODULE && one.skills.length > 0)
    const offering = status.modules.filter((one) => one.id !== OWN_SKILLS_MODULE && one.skills.length > 0)
    return (
      <>
        <Heading id="skills" lead="Kehikot’s own and each module’s agent skills, in your personal skills folder.">
          Skills
        </Heading>
        <Summary icon={Sparkles} title="Status">
          <p className="text-sm" data-status="skills">
            {skillsSaid(status)}
            {!active(settings, 'skills') ? ' Nothing is installed for you while this is off.' : ''}
          </p>
          <p className="text-muted-foreground mt-1 text-xs leading-relaxed">
            Written to <span className="font-mono break-all">{answer.skillsAt}</span>. A skill you changed, or a name another skill already has, is left alone.
          </p>
        </Summary>
        <HeldBy holder={answer.setup} on={active(settings, 'skills')} what="Every module’s skills are kept installed and up to date" />
        {own ? (
          <OwnSkills
            row={{
              id: own.id,
              name: 'Kehikot',
              out: settings.skills.except.includes(own.id),
              ...skillChips(own.skills),
            }}
            disabled={!active(settings, 'skills')}
            onOut={(module, out) => onChange({ except: { kind: 'skills', module, out } })}
          />
        ) : null}
        {offering.length ? (
          <ModuleExceptions
            kind="skills"
            rows={offering.map((one) => ({
              id: one.id,
              name: one.name,
              out: settings.skills.except.includes(one.id),
              ...skillChips(one.skills),
            }))}
            keep="keep installed"
            disabled={!active(settings, 'skills')}
            onOut={(module, out) => onChange({ except: { kind: 'skills', module, out } })}
          />
        ) : null}
      </>
    )
  }

  if (which === 'notices') {
    /* Trackers, as this computer keeps them: what the Inbox tells you, and Kehikot's share of the GitHub limit. */
    return (
      <>
        {answer.notices ? <TrackerNotices notices={answer.notices} onChange={(notices) => onChange({ notices })} /> : null}
        {answer.github ? (
          <section className="min-w-0 space-y-2" data-trackers-machine>
            <h4 className="text-sm font-medium">GitHub limit</h4>
            <div className="divide-y rounded-lg border px-4">
              <GithubShareRow percent={answer.github.share} onChange={(share) => onChange({ github: { share } })} />
            </div>
          </section>
        ) : null}
      </>
    )
  }

  return (
    <>
      <Heading id="hook" lead="Whether your agent tells Kehikot about a session started somewhere else. Kehikot only reads this; it never writes the file.">
        Conversations started outside Kehikot
      </Heading>
      <Summary icon={MessagesSquare} title="Status">
        <div className="mb-1.5">
          <Chip tone={hook.on === true ? 'ok' : hook.on === false ? 'quiet' : 'warn'}>
            {hook.on === true ? 'Reported' : hook.on === false ? 'Not reported' : 'Cannot say'}
          </Chip>
        </div>
        <p className="text-sm leading-relaxed" data-hook={hook.on === null ? 'unknown' : hook.on ? 'on' : 'off'}>
          {hook.on === true
            ? 'Reported: when an agent session starts anywhere — a terminal, an editor — the agent module hears of it.'
            : hook.on === false
              ? 'Not reported: a session started in a terminal or an editor is not known to Kehikot until you attach it.'
              : `Kehikot could not read ${hook.file}, so it cannot say.`}
        </p>
      </Summary>
      {hook.on !== true ? (
        <div className="rounded-lg border px-4 py-3">
          <p className="text-sm font-medium">How to turn it on</p>
          <p className="text-muted-foreground mt-1 text-xs leading-relaxed">{START_HOOK_WHERE}</p>
        </div>
      ) : null}
      <p className="text-muted-foreground font-mono text-[11px] break-all">{hook.file}</p>
      {answer.starts ? <AgentStartsRule {...answer.starts} onChange={(starts) => onChange({ starts })} /> : null}
    </>
  )
}

/**
 * "Agents may start agents": never, or within the limits, which are said with the person's own numbers
 * (`src/shared/serviceCalls.ts`). The numbers can be set whichever is chosen: no change of one is a change of
 * the rule. The person's alone to change.
 */
function AgentStartsRule({ rule, most, onChange }: { rule: StartsRule; most?: StartsMost; onChange(starts: { rule: StartsRule } | { most: Partial<StartsMost> }): void }) {
  const name = useId()
  return (
    <>
      <Heading id="agent-starts" lead={STARTS_WORDS.lead}>
        {STARTS_WORDS.title}
      </Heading>
      <fieldset className="min-w-0" data-agent-starts={rule}>
        <legend className="mb-2 text-sm font-medium">{STARTS_WORDS.legend}</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {STARTS_RULES.map((one) => (
            <label
              key={one}
              className="hover:bg-accent/50 has-[:checked]:border-primary has-[:checked]:bg-accent/60 has-[:focus-visible]:ring-ring/50 flex min-w-0 cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 text-xs leading-snug has-[:focus-visible]:ring-[3px]"
            >
              <input type="radio" name={name} value={one} className="accent-primary mt-0.5 size-3.5 shrink-0 outline-none" checked={rule === one} onChange={() => onChange({ rule: one })} />
              <span className="min-w-0">{STARTS_WORDS.rules[one](most ?? STARTS_MOST_DEFAULT)}</span>
            </label>
          ))}
        </div>
      </fieldset>
      {most ? (
        <>
          <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2" data-agent-starts-most>
            {STARTS_COUNTS.map((which) => (
              <StartsCountField key={which} which={which} value={most[which]} onChange={(count) => onChange({ most: { [which]: count } })} />
            ))}
          </div>
          <p className="text-muted-foreground text-xs leading-relaxed">{STARTS_WORDS.change}</p>
        </>
      ) : null}
      <p className="text-muted-foreground text-xs leading-relaxed">{STARTS_WORDS.press}</p>
    </>
  )
}

/** "At most N at work at once", "At most N an hour": the sentence is the field's label. */
function StartsCountField({ which, value, onChange }: { which: StartsCount; value: number; onChange(count: number): void }) {
  const words = STARTS_WORDS.counts[which]
  const [refused, setRefused] = useState<string | null>(null)
  return (
    <div className="min-w-0 space-y-2">
      <NumberInSentence
        before={words.before}
        after={words.after}
        about={STARTS_WORDS.countAbout(which)}
        value={value}
        bounds={STARTS_MOST[which]}
        read={(text) => {
          /* Past the bounds is refused in words, never clamped and saved (#741); the field goes back to what is kept. */
          const got = startsCountRead(which, text)
          setRefused(got.ok ? null : got.why)
          return got.ok ? got.value : null
        }}
        onChange={onChange}
        inputAttrs={{ 'data-agent-starts-count': which }}
      />
      {refused ? <SettingTrouble>{refused}</SettingTrouble> : null}
    </div>
  )
}

/**
 * Where the agent setup is chosen: the agent module that holds it (protocol 2.91.0, `agent.setup`),
 * with a press that opens that module's own settings window. Its name and program are data from it.
 */
function HeldBy({ holder, on, what }: { holder: SetupHolder | null | undefined; on: boolean; what: string }) {
  return (
    <div className="rounded-lg border px-4 py-3" data-held-by={holder?.module ?? ''}>
      <p className="text-sm font-medium">{on ? `${what}.` : 'Off: nothing is set up for you.'}</p>
      <p className="text-muted-foreground mt-1 text-xs leading-relaxed">{heldSays(holder)}</p>
      {holder ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="mt-2 h-7"
          data-press="setup-settings"
          onClick={() => openModuleSettings(holder.module)}
        >
          Open {holder.name}’s settings
        </Button>
      ) : null}
    </div>
  )
}

/** Tracker notices: on or off, how wide, and which events. Every choice a labelled control. */
function TrackerNotices({
  notices,
  onChange,
}: {
  notices: NoticeSettings
  onChange(change: { on?: boolean; scope?: NoticeScope; events?: Partial<Record<NoticeEvent, boolean>>; outside?: boolean }): void
}) {
  const name = useId()
  const off = !notices.on
  const told = NOTICE_EVENTS.filter((event) => notices.events[event]).length
  return (
    <>
      <Heading id="notices" lead={NOTICE_WORDS.lead}>
        {NOTICE_WORDS.title}
      </Heading>
      <Summary icon={Bell} title="Status">
        <p className="text-sm" data-status="notices">
          {notices.on
            ? `On · ${notices.scope === 'roles' ? 'only where you have a role' : 'also everything your spaces name'} · ${told} of ${NOTICE_EVENTS.length} events`
            : 'Off · the Inbox says nothing from your issue trackers'}
        </p>
      </Summary>
      <Rows>
        <SwitchRow label={NOTICE_WORDS.on} checked={notices.on} onChange={(on) => onChange({ on })} />
        <SwitchRow label={NOTICE_WORDS.outside} checked={notices.outside !== false} disabled={off} onChange={(outside) => onChange({ outside })} />
      </Rows>
      <fieldset className="min-w-0" data-notices-scope={notices.scope} disabled={off}>
        <legend className="mb-2 text-sm font-medium">Which issues and changes</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {(['roles', 'epics'] as const).map((scope) => (
            <label
              key={scope}
              className={cn(
                'hover:bg-accent/50 has-[:checked]:border-primary has-[:checked]:bg-accent/60 has-[:focus-visible]:ring-ring/50 flex min-w-0 cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 text-xs leading-snug has-[:focus-visible]:ring-[3px]',
                off && 'cursor-not-allowed opacity-50',
              )}
            >
              <input
                type="radio"
                name={name}
                className="accent-primary mt-0.5 size-3.5 shrink-0 outline-none"
                checked={notices.scope === scope}
                disabled={off}
                onChange={() => onChange({ scope })}
              />
              <span className="min-w-0">{NOTICE_WORDS.scopes[scope]}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <section aria-labelledby="settings-notice-events" className="min-w-0">
        <h4 id="settings-notice-events" className="mb-2 text-sm font-medium">
          Tell me when
        </h4>
        <ul className="grid overflow-hidden rounded-lg border sm:grid-cols-2">
          {NOTICE_EVENTS.map((event) => (
            <li key={event} className="min-w-0 border-b px-4 last:border-b-0 sm:[&:nth-last-child(2):nth-child(odd)]:border-b-0 sm:odd:border-r" data-notice-event={event}>
              <SwitchRow label={NOTICE_WORDS.events[event]} checked={notices.events[event]} disabled={off} onChange={(on) => onChange({ events: { [event]: on } })} compact />
            </li>
          ))}
        </ul>
        <p className="text-muted-foreground mt-2 text-xs leading-relaxed">{NOTICE_WORDS.needs}</p>
      </section>
    </>
  )
}

/**
 * Kehikot's own skills: offered by the host, kept installed by the same sync and
 * the same rules as a module's. "Read and install…" opens the Skills window for
 * them, where the person reads the text before anything is written.
 */
function OwnSkills({
  row,
  disabled,
  onOut,
}: {
  row: RowData
  disabled: boolean
  onOut(module: string, out: boolean): void
}) {
  const [reading, setReading] = useState(false)
  return (
    <section aria-labelledby="settings-own-skills" className="min-w-0 space-y-2" data-own-skills>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="min-w-0">
          <h4 id="settings-own-skills" className="flex items-center gap-2 text-sm font-medium">
            <KehikkoMark working={false} className="text-muted-foreground size-3.5 shrink-0" />
            Kehikot’s own skills
          </h4>
          <p className="text-muted-foreground text-xs">Skills Kehikot itself offers, such as /kehikot-module to build a module of your own.</p>
        </div>
        <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => setReading(true)}>
          Read and install…
        </Button>
      </div>
      <ul className="divide-y rounded-lg border">
        <ModuleRow row={row} keep="keep installed" disabled={disabled} onOut={onOut} />
      </ul>
      {reading ? <SkillsDialog open onOpenChange={setReading} module={OWN_SKILLS_MODULE} name="Kehikot" /> : null}
    </section>
  )
}

/* ---- the pieces every section is made of are in `settingsKit.tsx` ---- */

/** Kehikot's share of the GitHub limit, in whole percent; the control a "Change limit" button opens Settings at. */
function GithubShareRow({ percent, onChange }: { percent: number; onChange(share: number): void }) {
  return (
    <NumberRow
      label={GITHUB_SHARE.label}
      description={`${GITHUB_SHARE.description} From ${SHARE_PERCENT.min}% to ${SHARE_PERCENT.max}%; ${SHARE_PERCENT.default}% unless you change it.`}
      value={percent}
      bounds={SHARE_PERCENT}
      read={shareFromInput}
      onChange={onChange}
      unit="%"
      attrs={{ [TARGET_ATTR]: GITHUB_SHARE_TARGET, className: 'transition-colors data-[lit=true]:bg-amber-500/10 data-[lit=true]:ring-2 data-[lit=true]:ring-amber-500/50' }}
    />
  )
}

type Tone = 'ok' | 'quiet' | 'warn' | 'bad'

const TONE_CLASS: Record<Tone, string> = {
  ok: 'border-emerald-600/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300',
  quiet: 'text-muted-foreground',
  warn: 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300',
  bad: 'border-destructive/40 bg-destructive/10 text-destructive',
}

/** A status in words, tinted; the words alone say it. */
function Chip({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <Badge variant="outline" className={cn('h-5 rounded-full px-2 text-[11px] font-normal', TONE_CLASS[tone])} data-tone={tone}>
      {children}
    </Badge>
  )
}

function toolTone(state: ToolState, answering: boolean): Tone {
  if (state === 'connected') return answering ? 'ok' : 'quiet'
  if (state === 'failed') return 'bad'
  if (state === 'conflict' || state === 'refused') return 'warn'
  return 'quiet'
}

const SKILL_TONE: Record<SkillState, Tone> = {
  installed: 'ok',
  absent: 'quiet',
  excepted: 'quiet',
  outdated: 'warn',
  edited: 'warn',
  taken: 'warn',
  failed: 'bad',
  bound: 'quiet',
  agent: 'quiet',
}

/** One module's row in a "Which modules" list: its statuses as chips, and any longer sentences under them. */
interface RowData {
  id: string
  name: string
  out: boolean
  chips: { text: string; tone: Tone }[]
  notes?: string[]
}

/**
 * A module's skills as chips. A kehikko-bound skill (protocol 2.12.0) is said in
 * a sentence of its own instead — where it works — since it is never installed
 * for every conversation; one the person changed keeps its chip too.
 */
function skillChips(skills: readonly { name: string; state: SkillState; bound?: string; agent?: string }[]): Pick<RowData, 'chips' | 'notes'> {
  return {
    chips: skills
      .filter((skill) => skill.state !== 'bound' && skill.state !== 'agent')
      .map((skill) => ({ text: `/${skill.name} · ${SKILL_STATE_SAYS[skill.state]}`, tone: SKILL_TONE[skill.state] })),
    notes: skills.flatMap((skill) => (skill.bound ? [`/${skill.name} · ${skill.bound}`] : skill.agent ? [`${skill.name} · ${skill.agent}`] : [])),
  }
}

/** Which modules: a searchable list, each with its status in chips and a switch to keep it or leave it out. */
function ModuleExceptions({
  kind,
  rows,
  keep,
  disabled,
  onOut,
}: {
  kind: 'tools' | 'skills'
  rows: RowData[]
  keep: string
  disabled: boolean
  onOut(module: string, out: boolean): void
}) {
  const [query, setQuery] = useState('')
  const heading = useId()
  const wanted = query.trim().toLowerCase()
  const shown = wanted ? rows.filter((row) => row.name.toLowerCase().includes(wanted) || row.id.toLowerCase().includes(wanted)) : rows
  const out = rows.filter((row) => row.out).length
  return (
    <section aria-labelledby={heading} className="min-w-0 space-y-2" data-exceptions={kind}>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="min-w-0">
          <h4 id={heading} className="text-sm font-medium">
            Which modules
          </h4>
          <p className="text-muted-foreground text-xs">
            {disabled
              ? 'Turn it on in the agent module’s settings to choose modules.'
              : `Turn one off to leave it to you.${out ? ` ${out} of ${rows.length} left to you.` : ''}`}
          </p>
        </div>
        <div className="relative w-full sm:w-56">
          <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2" aria-hidden />
          <Input type="search" value={query} onChange={(event) => setQuery(event.currentTarget.value)} placeholder="Search modules" aria-label="Search modules" className="h-8 pl-8 text-xs" />
        </div>
      </div>
      {shown.length ? (
        <ul className="divide-y rounded-lg border" aria-labelledby={heading}>
          {shown.map((row) => (
            <ModuleRow key={row.id} row={row} keep={keep} disabled={disabled} onOut={onOut} />
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground rounded-lg border border-dashed px-4 py-3 text-xs">No module matches “{query.trim()}”.</p>
      )}
    </section>
  )
}

function ModuleRow({
  row,
  keep,
  disabled,
  onOut,
}: {
  row: RowData
  keep: string
  disabled: boolean
  onOut(module: string, out: boolean): void
}) {
  const id = useId()
  return (
    <li className="flex min-w-0 items-center gap-3 px-4 py-2.5" data-module={row.id}>
      <div className="min-w-0 flex-1">
        <Label htmlFor={id} className="text-sm">
          <ModuleIcon id={row.id} name={row.name} className="text-muted-foreground size-3.5" />
          {row.name}
        </Label>
        <div className="mt-1 flex flex-wrap gap-1">
          {row.out ? <Chip tone="quiet">Left to you</Chip> : row.chips.map((chip) => <Chip key={chip.text} tone={chip.tone}>{chip.text}</Chip>)}
        </div>
        {row.notes?.map((note) => (
          <p key={note} className="text-muted-foreground mt-1 min-w-0 text-[11px] leading-snug break-words" data-note>
            {note}
          </p>
        ))}
      </div>
      {/* Named with what it does, "Browser: keep connected": the visible name alone would not say. */}
      <Switch id={id} aria-label={`${row.name}: ${keep}`} checked={!row.out} disabled={disabled} onCheckedChange={(on) => onOut(row.id, !on)} />
    </li>
  )
}
