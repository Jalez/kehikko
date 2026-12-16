import { useCallback, useEffect, useState } from 'react'

import { Button } from '@/components/ui/button.tsx'
import { Input } from '@/components/ui/input.tsx'
import { fetchProjects } from '@/host/projectsClient.ts'
import { CONNECT_PATHS, CONNECT_SAYS, type ConnectedApp } from '@/shared/connectWords.ts'
import { Heading, Rows, SettingTrouble } from './settingsKit.tsx'

/**
 * Settings › Connected apps (`docs/app-connectors.md`): the person's own apps that relay events into Kehikot. Add
 * one (its token shown once), give it projects, send a test event, make a new token, revoke it. The host keeps only
 * a fingerprint of a token, so a token is in this page's memory only from its making until the person moves on.
 *
 * What an app said about itself (its name, its kinds) is the app's claim, drawn as text.
 */

type Project = { id: number; name: string }
type Answer = { ok?: boolean; why?: string; token?: string | null; app?: ConnectedApp; delivered?: unknown }

async function act(body: Record<string, unknown>): Promise<Answer> {
  const response = await fetch('/host/connect/apps', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const said = (await response.json().catch(() => ({}))) as Answer
  if (!response.ok || said.ok === false) throw new Error(said.why ?? 'Kehikot did not do that. Try again.')
  return said
}

const when = (at: number | null) => (at ? new Date(at).toLocaleString() : 'nothing yet')

/** The words an app's maker needs: where to send, and how. The token is never in them unless just made. */
export function setupSnippet(address: string, token: string | null): string {
  const bearer = token ?? '<the token>'
  return [
    `curl -X POST ${address}${CONNECT_PATHS.events} \\`,
    `  -H 'authorization: Bearer ${bearer}' -H 'content-type: application/json' \\`,
    `  -d '{"id":"first-1","kind":"hello.world","title":"Hello from my app"}'`,
  ].join('\n')
}

type Run = (body: Record<string, unknown>, done?: (answer: Answer) => void) => Promise<void>

/** One app: what it delivers and said, its token when just made, and the person's presses on it. */
function AppRow({
  app,
  address,
  fresh,
  projectName,
  run,
  onSaid,
  onFresh,
}: {
  app: ConnectedApp
  address: string
  fresh: string | null
  projectName(id: number): string
  run: Run
  onSaid(said: string): void
  onFresh(token: string): void
}) {
  const [revoking, setRevoking] = useState(false)
  return (
    <div className="space-y-1.5 px-3 py-2.5 text-sm" data-connected-app={app.id}>
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="font-medium">{app.name}</span>
        {app.said && app.said !== app.name ? (
          <span className="text-muted-foreground text-xs">
            calls itself “{app.said}”{app.version ? ` ${app.version}` : ''}
          </span>
        ) : null}
      </div>
      <p className="text-muted-foreground text-xs">
        Delivers to {app.projects.map(projectName).join(', ') || 'no project'} · {app.events} events, last {when(app.lastAt)} ·{' '}
        {app.kinds.length ? `sends ${app.kinds.map((one) => one.kind).join(', ')}` : 'has not said hello'}
      </p>
      <label className="flex items-start gap-2 text-xs" data-app-starts>
        <input type="checkbox" className="mt-0.5" checked={app.starts} onChange={(event) => void run({ act: 'starts', id: app.id, on: event.target.checked })} />
        <span>
          {CONNECT_SAYS.startsSwitch}
          <span className="text-muted-foreground block">{CONNECT_SAYS.startsDetail}</span>
        </span>
      </label>
      {fresh ? (
        <div className="space-y-1" data-fresh-token>
          <p className="text-xs">{CONNECT_SAYS.tokenOnce}</p>
          <pre className="bg-muted overflow-x-auto rounded p-2 text-[11px] select-all">{setupSnippet(address, fresh)}</pre>
          <Button size="sm" variant="outline" onClick={() => void navigator.clipboard?.writeText(fresh)}>
            Copy the token
          </Button>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-1.5">
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            void run({ act: 'test', id: app.id }, () => onSaid(`A test event from ${app.name} is in the Inbox, under “${CONNECT_SAYS.unplaced}”.`))
          }
        >
          Send a test event
        </Button>
        <Button size="sm" variant="outline" onClick={() => void run({ act: 'rotate', id: app.id }, (answer) => answer.token && onFresh(answer.token))}>
          New token
        </Button>
        {revoking ? (
          <Button size="sm" variant="destructive" onClick={() => void run({ act: 'revoke', id: app.id })}>
            Revoke {app.name}: its token stops now
          </Button>
        ) : (
          <Button size="sm" variant="ghost" onClick={() => setRevoking(true)}>
            Revoke…
          </Button>
        )}
      </div>
    </div>
  )
}

/** Add an app: its name and the projects it may deliver to; its token is shown once, on its row. */
function AddApp({ projects, run, onFresh }: { projects: readonly Project[]; run: Run; onFresh(app: string, token: string): void }) {
  const [name, setName] = useState('')
  const [picked, setPicked] = useState<number[]>([])
  return (
    <form
      className="space-y-2"
      data-add-app
      onSubmit={(event) => {
        event.preventDefault()
        void run({ act: 'add', name, projects: picked }, (answer) => {
          if (answer.app && answer.token) onFresh(answer.app.id, answer.token)
          setName('')
          setPicked([])
        })
      }}
    >
      <p className="text-sm font-medium">Add an app</p>
      <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="Its name, e.g. Kollekti" maxLength={80} aria-label="The app’s name" />
      <fieldset className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
        <legend className="text-muted-foreground mb-1">Projects it may deliver to (the first is where its unplaced events arrive)</legend>
        {projects.map((project) => (
          <label key={project.id} className="flex items-center gap-1">
            <input
              type="checkbox"
              checked={picked.includes(project.id)}
              onChange={(event) => setPicked((was) => (event.target.checked ? [...was, project.id] : was.filter((id) => id !== project.id)))}
            />
            {project.name}
          </label>
        ))}
      </fieldset>
      <Button size="sm" type="submit" disabled={!name.trim() || !picked.length}>
        Add, and show its token
      </Button>
    </form>
  )
}

export function ConnectedAppsPage() {
  const [apps, setApps] = useState<ConnectedApp[] | null>(null)
  const [address, setAddress] = useState('')
  const [projects, setProjects] = useState<Project[]>([])
  const [trouble, setTrouble] = useState<string | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  /** A token just made: for which app, and the token. Gone when the page goes. */
  const [fresh, setFresh] = useState<{ app: string; token: string } | null>(null)

  const read = useCallback(async () => {
    const response = await fetch('/host/connect/apps', { cache: 'no-store' })
    const body = (await response.json()) as { apps: ConnectedApp[]; address: string }
    setApps(body.apps)
    setAddress(body.address)
  }, [])

  useEffect(() => {
    void read().catch(() => setTrouble('Kehikot did not answer with the connected apps.'))
    void fetchProjects()
      .then((all) => setProjects(all.map((one) => ({ id: one.id, name: one.name }))))
      .catch(() => {})
  }, [read])

  const run: Run = async (body, done) => {
    setTrouble(null)
    setSaid(null)
    try {
      done?.(await act(body))
      await read()
    } catch (error) {
      setTrouble((error as Error).message)
    }
  }
  const projectName = (id: number) => projects.find((one) => one.id === id)?.name ?? `project ${id}`

  return (
    <>
      <Heading
        id="apps"
        lead="Your own apps that hand Kehikot what they choose to relay: a bug, a request for an agent. An app sends from a program on this computer with its own token; nothing reaches this Mac from outside."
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
        {(apps ?? []).map((app) => (
          <AppRow
            key={app.id}
            app={app}
            address={address}
            fresh={fresh?.app === app.id ? fresh.token : null}
            projectName={projectName}
            run={run}
            onSaid={setSaid}
            onFresh={(token) => setFresh({ app: app.id, token })}
          />
        ))}
        {apps && !apps.length ? <p className="text-muted-foreground px-3 py-2.5 text-xs">No app is connected yet.</p> : null}
      </Rows>
      <AddApp projects={projects} run={run} onFresh={(app, token) => setFresh({ app, token })} />
    </>
  )
}
