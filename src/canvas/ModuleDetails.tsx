import { useEffect, useState } from 'react'

import { appEngine } from '@/host/appUpdate.ts'
import { runsAsSaid, type BuildDetails } from '@/host/moduleBuilds.ts'
import { needsNewerSaid, releaseVersion, worksSaid, type ModuleRelease } from '@/shared/moduleReleases.ts'
import { fetchModuleRelease } from '@/host/updates.ts'
import { builtFrom, type Registered } from '@/host/moduleMenu.ts'
import { Propose } from './MyModules.tsx'

/* An open row's "details" in the module list (`ModuleRows.tsx`), and Remove for one of the person's own modules. */

/**
 * The diagnostics, folded away: where the module answers, where it lives, where
 * an agent reaches it, and the host's own sentence about it.
 *
 * A native disclosure rather than a tooltip on the dot, because an address is
 * something a person copies, and a tooltip closes when the pointer leaves it.
 */
export function Details({ row, shown, onRemove }: { row: Registered; shown: string | null; onRemove?(): void }) {
  const { presence } = row
  const built = builtFrom(presence)
  /* The sentence is left out when the row already says it: as the summary of a
     module that is answering, or inside the line about what to do. */
  const line = presence.line && presence.line !== row.summary && !shown?.startsWith(presence.line) ? presence.line : null
  const [opened, setOpened] = useState(false)
  return (
    <details className="text-muted-foreground mt-1 text-[11px]" onToggle={(event) => event.currentTarget.open && setOpened(true)}>
      <summary className="hover:text-foreground w-fit cursor-pointer select-none">details</summary>
      <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5">
        <dt>id</dt>
        <dd className="font-mono break-all">{presence.id}</dd>
        <dt>address</dt>
        <dd className="font-mono break-all">{presence.at}</dd>
        {built ? (
          <>
            <dt>version</dt>
            <dd className="font-mono break-all">{built.version}</dd>
          </>
        ) : null}
        {/* The protocol PACKAGE the module is built with, which it states in
            its build identity — not the wire protocol number, which every
            module here shares. Absent for a module that does not say. */}
        {built?.protocol ? (
          <>
            <dt>module protocol</dt>
            <dd className="font-mono break-all">{built.protocol}</dd>
          </>
        ) : null}
        {presence.dir ? (
          <>
            <dt>directory</dt>
            <dd className="font-mono break-all">{presence.dir}</dd>
          </>
        ) : null}
        {presence.module?.mcp ? (
          <>
            <dt>agents</dt>
            <dd className="font-mono break-all">{presence.module.mcp.url}</dd>
          </>
        ) : null}
      </dl>
      {opened ? <ReleaseDetails id={row.id} /> : null}
      {line ? <p data-reading="" className="mt-1 leading-relaxed">{line}</p> : null}
      {/* The list can come to name another repository for a module that is already here. Nothing
          follows it there; the details say so. */}
      {row.elsewhere ? (
        <p data-reading="" className="mt-1 leading-relaxed break-words">
          The official list names {row.elsewhere.listed} for this module. This one comes from {row.elsewhere.from} and stays there.
        </p>
      ) : null}
      {row.mine ? (
        <p className="mt-1 leading-relaxed">
          Added by you from {row.mine.repo}. Kehikot does not vouch for it. It runs its newest release (its main
          branch while it has none), moved there before it starts, like any installed module.
        </p>
      ) : null}
      {row.official === false ? <Propose id={row.id} name={row.name} /> : null}
      {onRemove ? <RemoveMine name={row.name} installed onRemove={onRemove} /> : null}
    </details>
  )
}

/**
 * An installed module's releases, read when its details are first opened: the
 * one it runs and the newest, each with which Kehikot it works with ("Works
 * with Kehikot 0.1.39 and later"). Nothing for a module registered from
 * somebody's own checkout, which runs its branch.
 */
function ReleaseDetails({ id }: { id: string }) {
  const [read, setRead] = useState<{ release: ModuleRelease | null; protocol: string | null; build: BuildDetails | null; app: string | null } | null>(null)
  useEffect(() => {
    const abort = new AbortController()
    void (async () => {
      try {
        const [got, status] = await Promise.all([
          fetchModuleRelease(id, abort.signal),
          appEngine()?.status().catch(() => null) ?? Promise.resolve(null),
        ])
        if (!abort.signal.aborted) setRead({ ...got, app: status?.current ?? null })
      } catch {
        /* Said nothing: the rest of the details stand on their own. */
      }
    })()
    return () => abort.abort()
  }, [id])
  const release = read?.release
  const build = read?.build ? <BuildLine build={read.build} /> : null
  if (!release) return build
  const rows = [
    release.installed ? { label: 'release', tag: release.installed } : null,
    release.newest && release.newest !== release.installed ? { label: 'newest', tag: release.newest } : null,
  ].filter((one): one is { label: string; tag: string } => one !== null)
  const newer = needsNewerSaid(release, { app: read.app, protocol: read.protocol })
  if (!rows.length && !newer) return build
  return (
    <div data-reading="" data-testid="module-release-details">
      {build}
      {rows.length ? (
        <dl className="mt-0.5 grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5">
          {rows.map((one) => (
            <div key={one.label} className="contents">
              <dt>{one.label}</dt>
              <dd className="break-words">
                <span className="font-mono">{releaseVersion(one.tag)}</span>
                {worksSaid(release, one.tag) ? ` · ${worksSaid(release, one.tag)}` : ''}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      {newer ? <p data-reading="" className="mt-1 leading-relaxed">{newer}</p> : null}
    </div>
  )
}

/**
 * How the module runs: "Ready-built" (its copy was built here at its release,
 * and its run.sh serves the build) or "Running from source". When the build
 * did not finish, why, and the build's own output — the last of it here and
 * the whole in the module's log, whose path is shown. All of it as text.
 */
function BuildLine({ build }: { build: BuildDetails }) {
  const [log, setLog] = useState(false)
  return (
    <div className="mt-0.5" data-testid="module-build-details">
      <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5">
        <dt>runs</dt>
        <dd className="break-words" data-testid="module-runs-as">
          {build.preparing ? 'Being built…' : runsAsSaid(build)}
          {!build.preparing && !build.ready && build.failed ? (
            <>
              {' — its build didn\'t finish. '}
              <button type="button" className="hover:text-foreground underline" aria-expanded={log} onClick={() => setLog((was) => !was)}>
                {log ? 'Hide the log' : 'See the log'}
              </button>
            </>
          ) : null}
        </dd>
      </dl>
      {log && build.failed ? (
        <div data-reading="" data-testid="module-build-log">
          <p data-reading="" className="mt-1 leading-relaxed break-words">{build.failed.why}</p>
          {build.failed.lines.length ? (
            <pre className="bg-muted mt-1 max-h-40 overflow-auto rounded px-2 py-1 font-mono text-[10px] leading-snug whitespace-pre-wrap">
              {build.failed.lines.join('\n')}
            </pre>
          ) : null}
          <p className="mt-1 font-mono break-all">{build.failed.log}</p>
        </div>
      ) : null}
    </div>
  )
}

/**
 * Remove one of the person's own modules: one press asks, a second does it.
 * It stops the module and deletes the copy this host installed and its
 * registration; what it kept in projects stays.
 */
export function RemoveMine({ name, installed, onRemove }: { name: string; installed: boolean; onRemove(): void }) {
  const [asking, setAsking] = useState(false)
  if (!asking) {
    return (
      <button type="button" className="text-muted-foreground hover:text-foreground mt-1 block text-[11px] underline" onClick={() => setAsking(true)}>
        {installed ? 'Remove from this computer' : 'Remove from my modules'}
      </button>
    )
  }
  return (
    <p data-reading="" className="text-muted-foreground mt-1 basis-full text-[11px] leading-relaxed">
      {installed
        ? `This stops ${name}, deletes the copy Kehikot installed, and takes it off My modules. What it kept in your projects stays. `
        : `This takes ${name} off My modules, and deletes anything an earlier install left. `}
      <button
        type="button"
        className="text-foreground underline"
        onClick={() => {
          setAsking(false)
          onRemove()
        }}
      >
        Remove it
      </button>{' '}
      <button type="button" className="underline" onClick={() => setAsking(false)}>
        Cancel
      </button>
    </p>
  )
}
