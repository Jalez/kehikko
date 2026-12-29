import { ProjectPrimaryPanel } from './ProjectPrimaryPanel.tsx'
import { AgentSpace } from '@/host/primaryStore.ts'
import { useContext } from 'react'
import { useEffect, useMemo, useState } from 'react'
import { type KehikkoSection, type KehikkoSettingsAnswer } from '@/shared/kehikkoSettings.ts'
import { AgentsSection, type KehikkoRef, type RenameResult } from './KehikkoSettings.tsx'
import { Button } from '@/components/ui/button.tsx'
import { Input } from '@/components/ui/input.tsx'
import { Label } from '@/components/ui/label.tsx'
import { DELIVERY_SAID } from '@/host/kehikkoSkills.ts'
import { fetchKehikkoSettings, postKehikkoSettings } from '@/host/kehikkoSettingsClient.ts'
import { KehikkoSkillsPanel } from './KehikkoSkills.tsx'


/**
 * Kehikko settings › General: what the kehikko is called. It says "Renamed." only after the host has
 * answered that it kept the name, and says in words why when it did not.
 */
function GeneralSection({ kehikko, onRename }: { kehikko: KehikkoRef; onRename(id: number, name: string): Promise<RenameResult> }) {
  const [name, setName] = useState(kehikko.name)
  const [said, setSaid] = useState<string | null>(null)
  const [renaming, setRenaming] = useState(false)
  /* Another kehikko is another sentence; the same kehikko's own new name is not a reason to take back what was just said. */
  useEffect(() => setSaid(null), [kehikko.id])
  useEffect(() => setName(kehikko.name), [kehikko.id, kehikko.name])
  const tidy = name.trim().replace(/\s+/g, ' ')
  return (
    <form
      className="flex flex-col gap-2"
      data-settings-target="kehikko-name"
      onSubmit={(event) => {
        event.preventDefault()
        if (!tidy || tidy === kehikko.name || renaming) return
        const id = kehikko.id
        setRenaming(true)
        setSaid('Renaming…')
        void onRename(id, tidy)
          .then((result) => (result.ok ? 'Renamed.' : `Not renamed: ${result.why}`), (error: unknown) => `Not renamed: ${error instanceof Error ? error.message : 'the host did not answer'}`)
          .then((sentence) => setSaid(sentence))
          .finally(() => setRenaming(false))
      }}
    >
      <Label htmlFor="kehikko-settings-name" className="text-xs">
        Name
      </Label>
      <div className="flex gap-2">
        <Input id="kehikko-settings-name" value={name} maxLength={60} placeholder="kehikko" onChange={(event) => setName(event.target.value)} className="h-8" aria-label={`what ${kehikko.name} is called`} />
        <Button type="submit" size="sm" disabled={!tidy || tidy === kehikko.name || renaming} data-kehikko-rename="">
          Rename
        </Button>
      </div>
      <p className="text-muted-foreground text-xs" aria-live="polite">
        {said ?? 'What this kehikko is called in the kehikko menu.'}
      </p>
    </form>
  )
}

/**
 * One page of a kehikko's own settings, as its settings window draws it: General (its name),
 * Skills (the person's skills for it) or Agents (which agent module is primary). Each page reads
 * what it needs itself, while it is shown.
 */
export function KehikkoPage({
  proposal,

  kehikko,
  section,
  active,
  onRename,
  load = fetchKehikkoSettings,
  save = postKehikkoSettings,
  skills,
}: {
  kehikko: KehikkoRef
  section: KehikkoSection
  proposal?: string
  /** Whether the page is the one shown: Skills reads only then. */
  active: boolean
  onRename(id: number, name: string): Promise<RenameResult>
  load?: typeof fetchKehikkoSettings
  save?: typeof postKehikkoSettings
  /** For tests: how Skills reads and writes. */
  skills?: Pick<React.ComponentProps<typeof KehikkoSkillsPanel>, 'load' | 'save' | 'remove'>
}) {
  const [answer, setAnswer] = useState<KehikkoSettingsAnswer | null>(null)
  const [trouble, setTrouble] = useState<string | null>(null)
  const space = useContext(AgentSpace)
  const id = kehikko.id
  const forSkills = useMemo(() => ({ id: kehikko.id, name: kehikko.name }), [kehikko.id, kehikko.name])
  const agents = section === 'agents' && active

  useEffect(() => {
    if (!agents) return
    let alive = true
    setAnswer(null)
    setTrouble(null)
    load(id, undefined, space).then(
      (got) => alive && setAnswer(got),
      (error: Error) => alive && setTrouble(error.message),
    )
    return () => {
      alive = false
    }
  }, [agents, id, load, space])

  if (section === 'general') return <GeneralSection kehikko={kehikko} onRename={onRename} />
  if (section === 'skills')
    return (
      <>
        <p className="text-muted-foreground text-sm leading-relaxed">{DELIVERY_SAID}</p>
        <KehikkoSkillsPanel active={active} kehikko={forSkills} {...skills} />
      </>
    )
  return (
    <>
      <p>Agents for {space || "Root"} across all layouts</p>
      <AgentsSection
        answer={answer}
        trouble={trouble}
        onSecondary={async secondary => {
          try {
            setAnswer(await save(kehikko.id, { secondary }, space))
          } catch (error) {
            setTrouble((error as Error).message)
          }
        }}
        onChoose={async (primary) => {
          try {
            setAnswer(await save(kehikko.id, { primary }, space))
          } catch (error) {
            setTrouble((error as Error).message)
          }
        }}
      />
      {agents && kehikko.project !== null ? (
        <ProjectPrimaryPanel key={id + '/' + space + '/' + proposal} proposal={proposal} project={kehikko.project} kehikko={id} onChanged={setAnswer} />
      ) : null}
    </>
  )
}
