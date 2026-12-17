import { useCallback, useEffect, useState } from 'react'

import { Button } from '@/components/ui/button.tsx'
import { Input } from '@/components/ui/input.tsx'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select.tsx'
import { fetchProjects } from '@/host/projectsClient.ts'
import type { ConnectedAppShown, RouteRow } from '@/shared/connectWords.ts'
import { Heading, Rows, SettingTrouble } from './settingsKit.tsx'

/**
 * Settings › Connected apps (`docs/app-connectors.md`): the person's own apps that relay events into Kehikot. Add
 * one (its token shown once), give it projects, say where each kind it sends goes (`docs/kehikot-connector.md` §2),
 * send a test event, make a new token, revoke it. The host keeps only a fingerprint of a token, so a token is in this
 * page's memory only from its making until the person moves on.
 *
 * What an app said about itself (its name, its kinds) is the app's claim, drawn as text. This page is a chunk of its
 * own, held to a budget: what it says of a kind, a space or a token comes in words from the server.
 */

type Project = { id: number; name: string }
/** A token just made, and what to say with it. */
type Fresh = { app: string; token: string; said: string; setup: string }
type Answer = Partial<Fresh> & { ok?: boolean; why?: string; app?: { id: string } }
type Run = (body: object, done?: (answer: Answer) => void, path?: string) => Promise<void>

/** The page's small outline press. */
const Press = ({ onClick, children }: { onClick(): void; children: string }) => (
  <Button size="sm" variant="outline" onClick={onClick}>
    {children}
  </Button>
)

const Tick = ({ checked, disabled, onChange, children }: { checked: boolean; disabled?: boolean; onChange(on: boolean): void; children: string }) => (
  <label className="flex items-center gap-1">
    <input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
    {children}
  </label>
)

/** Where one kind goes: its spaces (pick one to add it, press one to take it out), Inbox and Agents, and a start. */
function Route({ app, row: { kind, said, route }, run }: { app: ConnectedAppShown; row: RouteRow; run: Run }) {
  const { spaces, to, start } = route ?? { spaces: [], to: ['inbox'], start: false }
  const set = (edit: object) => void run({ app: app.id, kind, ...edit }, undefined, 'routes')
  const agents = to.includes('agents')
  const toggle = (one: string, on: boolean) => set({ to: on ? [...to, one] : to.filter((was) => was !== one) })
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs" data-route={kind}>
      <span title={said}>
        {kind}
        {spaces.length ? '' : route ? ' · its own target' : ' · not routed'}
      </span>
      {spaces.map((path) => (
        <Press key={path} onClick={() => set({ spaces: spaces.filter((one) => one !== path) })}>{`${app.spaces.find((one) => one.path === path)?.name ?? path} ×`}</Press>
      ))}
      <span className="w-40">
        <NativeSelect value="" aria-label={`Space for ${kind}`} onChange={(event) => set({ spaces: event.target.value === '-' ? null : [...spaces, event.target.value] })}>
          <NativeSelectOption value="">Add a space</NativeSelectOption>
          {route ? <NativeSelectOption value="-">No route</NativeSelectOption> : null}
          {app.spaces.map(({ path, name }) => (
            <NativeSelectOption key={path} value={path}>
              {name}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </span>
      <Tick checked={to.includes('inbox')} onChange={(on) => toggle('inbox', on)}>
        Inbox
      </Tick>
      <Tick checked={agents} disabled={!spaces.length} onChange={(on) => toggle('agents', on)}>
        Agents
      </Tick>
      <Tick checked={start} disabled={!!spaces.length && !agents} onChange={(on) => set({ start: on })}>
        Start when empty
      </Tick>
    </div>
  )
}

const when = (at: number | null) => (at ? new Date(at).toLocaleString() : 'nothing yet')

/** One app: what it delivers and said, its token when just made, where its kinds go, and the person's presses on it. */
function AppRow({ app, fresh, projectName, run, onSaid, onFresh }: { app: ConnectedAppShown; fresh: Fresh | null; projectName(id: number): string; run: Run; onSaid(said: string): void; onFresh(answer: Answer): void }) {
  const [revoking, setRevoking] = useState(false)
  const act = (name: string, done?: (answer: Answer) => void) => void run({ act: name, id: app.id }, done)
  return (
    <div className="space-y-1.5 px-3 py-2.5 text-sm" data-connected-app={app.id}>
      <p className="font-medium">{app.name}</p>
      <p className="text-muted-foreground text-xs">
        {app.said && app.said !== app.name ? `Calls itself “${app.said}” ${app.version ?? ''} · ` : ''}
        Delivers to {app.projects.map(projectName).join(', ')} · {app.events} events, last {when(app.lastAt)}
      </p>
      {app.rows.map((row) => (
        <Route key={row.kind} app={app} row={row} run={run} />
      ))}
      {fresh ? (
        <div className="space-y-1" data-fresh-token>
          <p className="text-xs">{fresh.said}</p>
          <pre className="bg-muted overflow-x-auto rounded p-2 text-[11px] select-all">{fresh.setup}</pre>
          <Press onClick={() => void navigator.clipboard?.writeText(fresh.token)}>Copy the token</Press>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-1.5">
        <Press onClick={() => act('test', () => onSaid(`A test event from ${app.name} is in the Inbox.`))}>Send a test event</Press>
        <Press onClick={() => act('rotate', onFresh)}>New token</Press>
        <Button size="sm" variant={revoking ? 'destructive' : 'ghost'} onClick={() => (revoking ? act('revoke') : setRevoking(true))}>
          {revoking ? 'Revoke: its token stops now' : 'Revoke…'}
        </Button>
      </div>
    </div>
  )
}

/** Add an app: its name and the projects it may deliver to; its token is shown once, on its row. */
function AddApp({ projects, run, onFresh }: { projects: readonly Project[]; run: Run; onFresh(answer: Answer): void }) {
  const [name, setName] = useState('')
  const [picked, setPicked] = useState<number[]>([])
  return (
    <form
      className="space-y-2"
      data-add-app
      onSubmit={(event) => {
        event.preventDefault()
        void run({ act: 'add', name, projects: picked }, (answer) => {
          onFresh(answer)
          setName('')
          setPicked([])
        })
      }}
    >
      <p className="text-sm font-medium">Add an app</p>
      <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="Its name, e.g. Storefront" maxLength={80} aria-label="The app’s name" />
      <fieldset className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
        <legend className="text-muted-foreground mb-1">Its projects (the first is its home: its events go to that one’s spaces)</legend>
        {projects.map(({ id, name: called }) => (
          <Tick key={id} checked={picked.includes(id)} onChange={(on) => setPicked((was) => (on ? [...was, id] : was.filter((one) => one !== id)))}>
            {called}
          </Tick>
        ))}
      </fieldset>
      <Button size="sm" type="submit" disabled={!name.trim() || !picked.length}>
        Add, and show its token
      </Button>
    </form>
  )
}

export function ConnectedAppsPage() {
  const [apps, setApps] = useState<ConnectedAppShown[] | null>(null)
  const [projects, setProjects] = useState<Project[]>([])
  const [trouble, setTrouble] = useState<string | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  /** Gone when the page goes. */
  const [fresh, setFresh] = useState<Fresh | null>(null)

  const read = useCallback(async () => setApps(((await (await fetch('/host/connect/apps', { cache: 'no-store' })).json()) as { apps: ConnectedAppShown[] }).apps), [])

  useEffect(() => {
    void read().catch(() => setTrouble('Kehikot did not answer.'))
    void fetchProjects()
      .then(setProjects)
      .catch(() => {})
  }, [read])

  const run: Run = async (body, done, path = 'apps') => {
    setTrouble(null)
    setSaid(null)
    try {
      const response = await fetch(`/host/connect/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      const answer = (await response.json()) as Answer
      if (!answer.ok) throw new Error(answer.why)
      done?.(answer)
      await read()
    } catch (error) {
      setTrouble((error as Error).message || 'Kehikot did not do that. Try again.')
    }
  }
  const projectName = (id: number) => projects.find((one) => one.id === id)?.name ?? `project ${id}`
  const onFresh = (app: string | undefined, answer: Answer) => setFresh({ ...answer, app } as Fresh)

  return (
    <>
      <Heading
        id="apps"
        lead="Your own apps, relaying a bug or a request for an agent. Each sends from this computer with its own token; nothing reaches this Mac from outside."
      >
        Connected apps
      </Heading>
      {trouble ? <SettingTrouble>{trouble}</SettingTrouble> : null}
      {said ? (
        <p className="text-xs" role="status">
          {said}
        </p>
      ) : null}
      <Rows data-connected-apps>
        {apps?.map((app) => (
          <AppRow key={app.id} app={app} fresh={fresh?.app === app.id ? fresh : null} projectName={projectName} run={run} onSaid={setSaid} onFresh={(answer) => onFresh(app.id, answer)} />
        ))}
        {apps?.length === 0 ? <p className="text-muted-foreground px-3 py-2.5 text-xs">No app is connected yet.</p> : null}
      </Rows>
      <AddApp projects={projects} run={run} onFresh={(answer) => onFresh(answer.app?.id, answer)} />
    </>
  )
}
