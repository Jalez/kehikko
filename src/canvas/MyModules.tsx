import { useState } from 'react'
import { LoaderCircle } from 'lucide-react'

import { Button } from '@/components/ui/button.tsx'
import { Input } from '@/components/ui/input.tsx'
import { protocolDetailSaid } from '@/shared/worksWith.ts'
import { proposeModule, type Proposal } from '@/host/official.ts'
import { addRepository, checkRepository, repoSaid, type Adoptable, type Checked, type MineList } from '@/host/myModules.ts'

/* The foot of the module list (`Modules.tsx`): My modules, a module proposed for the official list, and the
   registrations the host would not use. */

/**
 * The foot of the list: what "My modules" are, installing one from its
 * repository, and the checkouts installed by hand that could be kept as one.
 *
 * ## Install from repository
 *
 * Typed, checked, shown, confirmed — four steps, because the last one runs a
 * stranger's code on this computer. "Check" reads the repository with the
 * person's own `gh` or `glab` and writes nothing; what it finds is shown with
 * the plain sentence that Kehikot does not vouch for it; "Install" asks the
 * server to check again and install. A repository on the official list is
 * said to be one, and installed as the official module.
 */
export function MyModules({
  mine,
  onAdded,
  onAdopt,
  refused,
}: {
  mine: MineList
  onAdded(): void
  onAdopt(id: string): void
  refused: ReadonlyMap<string, string>
}) {
  return (
    <section aria-label="My modules" className="border-t">
      <h3 className="bg-muted/40 text-muted-foreground px-3 py-1 text-[11px] font-medium tracking-wide uppercase">My modules</h3>
      <div className="space-y-2 p-3">
        <p className="text-muted-foreground text-[11px] leading-relaxed">
          Modules you install from a repository you can read, private or not. They are kept on this computer only, and
          Kehikot does not vouch for them: install only what you trust, because it runs here with your permissions.
        </p>
        {mine.broken ? (
          <p role="alert" className="text-[11px] leading-relaxed text-amber-800 dark:text-amber-400">
            {mine.broken}
          </p>
        ) : null}
        {mine.adoptable.map((one) => (
          <Adopt key={one.id} one={one} onAdopt={() => onAdopt(one.id)} refused={refused.get(one.id) ?? null} />
        ))}
        <InstallFromRepository onAdded={onAdded} />
      </div>
    </section>
  )
}

function Adopt({ one, onAdopt, refused }: { one: Adoptable; onAdopt(): void; refused: string | null }) {
  return (
    <div className="space-y-1 rounded-md border p-2 text-xs">
      <p className="leading-relaxed break-words">
        {one.name} was installed by hand from {one.from}, which is on no list.
        {one.moves
          ? ` Keeping it moves it off port ${one.moves.from ?? 'none'}, which an official or another module has, to ${one.moves.to}; it is stopped and starts there next time.`
          : ''}
      </p>
      <Button variant="secondary" size="sm" className="h-6 px-2 text-xs" onClick={onAdopt}>
        Keep it as one of my modules
      </Button>
      {refused ? (
        <p role="alert" className="leading-relaxed text-amber-800 dark:text-amber-400">
          {refused}
        </p>
      ) : null}
    </div>
  )
}

type InstallFromRepositoryProps = { onAdded(): void }

function useRepositoryCheck({ onAdded }: InstallFromRepositoryProps) {
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState('')
  const [at, setAt] = useState<'idle' | 'checking' | 'adding'>('idle')
  const [checked, setChecked] = useState<Checked | null>(null)
  const [refused, setRefused] = useState<string | null>(null)

  function reset() {
    setOpen(false)
    setTyped('')
    setChecked(null)
    setRefused(null)
    setAt('idle')
  }

  function check() {
    setAt('checking')
    setChecked(null)
    setRefused(null)
    void checkRepository(typed)
      .then(setChecked)
      .catch((error: unknown) => setRefused((error as Error).message))
      .finally(() => setAt('idle'))
  }

  function add() {
    setAt('adding')
    setRefused(null)
    void addRepository(typed)
      .then(() => {
        reset()
        onAdded()
      })
      .catch((error: unknown) => {
        setRefused((error as Error).message)
        setAt('idle')
      })
  }

  return { open, setOpen, typed, setTyped, at, checked, setChecked, refused, reset, check, add }
}

function InstallFromRepository(props: InstallFromRepositoryProps) {
  const { open, setOpen, typed, setTyped, at, checked, setChecked, refused, reset, check, add } = useRepositoryCheck(props)

  if (!open) {
    return (
      <Button variant="outline" size="sm" className="h-6 px-2 text-xs" onClick={() => setOpen(true)}>
        Install from repository…
      </Button>
    )
  }

  return (
    <form
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault()
        if (typed.trim() && at === 'idle') check()
      }}
    >
      <div className="flex items-center gap-1.5">
        <Input
          autoFocus
          value={typed}
          onChange={(event) => {
            setTyped(event.target.value)
            setChecked(null)
          }}
          placeholder="owner/repo, or a GitHub or GitLab link"
          aria-label="repository to install from"
          className="h-7 min-w-0 flex-1 text-xs"
        />
        <Button type="submit" variant="secondary" size="sm" className="h-7 shrink-0 px-2 text-xs" disabled={!typed.trim() || at !== 'idle'}>
          {at === 'checking' ? (
            <>
              <LoaderCircle className="size-3 motion-safe:animate-spin" aria-hidden />
              Checking…
            </>
          ) : (
            'Check'
          )}
        </Button>
      </div>
      {checked ? <Found checked={checked} adding={at === 'adding'} onInstall={add} onCancel={reset} /> : null}
      {refused ? (
        <p role="alert" className="text-xs leading-relaxed break-words text-amber-800 dark:text-amber-400">
          {refused}
        </p>
      ) : null}
      {!checked ? (
        <button type="button" className="text-muted-foreground hover:text-foreground text-[11px] underline" onClick={reset}>
          Cancel
        </button>
      ) : null}
    </form>
  )
}

/** What a check found: the module, where it is from, what it needs, and the one press that installs it. */
function Found({ checked, adding, onInstall, onCancel }: { checked: Checked; adding: boolean; onInstall(): void; onCancel(): void }) {
  const actions = (label: string | null) => (
    <div className="flex items-center gap-2">
      {label ? (
        <Button type="button" size="sm" className="h-6 px-2 text-xs" disabled={adding} onClick={onInstall}>
          {adding ? 'Installing…' : label}
        </Button>
      ) : null}
      <button type="button" className="text-muted-foreground hover:text-foreground text-[11px] underline" onClick={onCancel}>
        Cancel
      </button>
    </div>
  )
  if (checked.kind === 'official') {
    return (
      <div className="space-y-1.5 rounded-md border p-2 text-xs">
        <p className="font-medium">{checked.name}</p>
        <p className="text-muted-foreground leading-relaxed">
          {checked.installed
            ? `${checked.repo} is ${checked.name} on the official list, and it is already installed.`
            : `${checked.repo} is ${checked.name} on the official list, so it is installed as the official module.`}
        </p>
        {actions(checked.installed ? null : 'Install')}
      </div>
    )
  }
  const from = repoSaid(checked)
  return (
    <div className="space-y-1.5 rounded-md border p-2 text-xs">
      <p className="break-words">
        <span className="font-medium">{checked.name}</span> <span className="text-muted-foreground font-mono text-[11px]">{checked.id}</span>
      </p>
      {checked.summary ? <p className="text-muted-foreground leading-relaxed">{checked.summary}</p> : null}
      <dl className="text-muted-foreground grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 text-[11px]">
        <dt>from</dt>
        <dd className="font-mono break-all">
          {from}
          {checked.private ? ' (private)' : ''}
        </dd>
        <dt>works with</dt>
        <dd className="break-all" title={checked.protocol ? protocolDetailSaid(checked.protocol) : undefined} data-works-with>
          {checked.protocol ? (checked.app ? `Kehikot ${checked.app} and later` : checked.newer ? 'a newer Kehikot than this one' : 'this Kehikot') : 'does not say'}
        </dd>
      </dl>
      {checked.newer ? (
        <p className="leading-relaxed text-amber-800 dark:text-amber-400">
          <span title={protocolDetailSaid(checked.newer.protocol, checked.newer.has)}>
            It needs {checked.newer.app ? `Kehikot ${checked.newer.app} or later` : 'a newer Kehikot than this one'}
          </span>
          , so it cannot be installed here.
        </p>
      ) : (
        <p className="text-muted-foreground leading-relaxed">
          Added by you: Kehikot does not vouch for it. Installing clones it, runs bun install in it and registers it on this
          computer.
        </p>
      )}
      {actions(checked.newer ? null : 'Install')}
    </div>
  )
}

/**
 * Propose a registered module for the official list.
 *
 * Only for a module that is not on it. One press asks, a second files: the
 * proposal is an issue in Kehikot's repository under the person's own GitHub
 * account, and that is not something to do on a single click. A module that
 * cannot be proposed — no public repository — is told so in the server's
 * sentence, here, instead of filing an issue nobody could follow.
 */
export function Propose({ id, name }: { id: string; name: string }) {
  const [at, setAt] = useState<'idle' | 'asking' | 'sending'>('idle')
  const [filed, setFiled] = useState<Proposal | null>(null)
  const [refused, setRefused] = useState<string | null>(null)

  if (filed) {
    return (
      <p className="mt-1.5 leading-relaxed">
        {filed.existing ? 'Already proposed: ' : 'Proposed: '}
        <a className="text-foreground underline" href={filed.url} target="_blank" rel="noreferrer">
          #{filed.number}
        </a>
      </p>
    )
  }

  function send() {
    setAt('sending')
    setRefused(null)
    void proposeModule(id)
      .then(setFiled)
      .catch((error: unknown) => setRefused((error as Error).message))
      .finally(() => setAt('idle'))
  }

  return (
    <div className="mt-1.5 space-y-1">
      {at === 'asking' ? (
        <p className="leading-relaxed">
          This opens an issue on Kehikot&rsquo;s repository from your GitHub account, filled in from what {name} says
          about itself.{' '}
          <button type="button" className="text-foreground underline" onClick={send}>
            File it
          </button>{' '}
          <button type="button" className="underline" onClick={() => setAt('idle')}>
            Cancel
          </button>
        </p>
      ) : (
        <button type="button" className="hover:text-foreground underline disabled:no-underline" disabled={at === 'sending'} onClick={() => setAt('asking')}>
          {at === 'sending' ? 'Filing the proposal…' : 'Propose for the official list'}
        </button>
      )}
      {refused ? (
        <p role="alert" className="leading-relaxed text-amber-800 dark:text-amber-400">
          {refused}
        </p>
      ) : null}
    </div>
  )
}

/**
 * Registration files the host read and would not use.
 *
 * Shown, always. A registration silently skipped is the worst failure this
 * design has: somebody wrote a file, nothing appeared, and there is nowhere to
 * look. Each line names the file and says what was wrong with it.
 */
export function Rejected({ rejected }: { rejected: { file: string; why: string }[] }) {
  if (!rejected.length) return null
  return (
    <ul className="space-y-1.5">
      {rejected.map((one) => (
        <li key={one.file} className="text-xs">
          <span className="font-mono break-all">{one.file}</span>
          <span className="text-muted-foreground"> — {one.why}</span>
        </li>
      ))}
    </ul>
  )
}
