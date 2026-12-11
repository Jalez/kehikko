import { ClipboardCopy, ExternalLink, FolderOpen, Hammer, HardDrive } from 'lucide-react'
import { PACKAGE_VERSION } from 'kehikot-module-protocol'
import { useCallback, useEffect, useRef, useState } from 'react'

import { APP_NAME, APP_REPO, openExternal, releasePage } from '@/host/releaseNotes.ts'
import { openStorage } from '@/host/openStorage.ts'
import { announceShow, fetchShowSetting, onShowChanged, openWhatsNew, postWhatsNew } from '@/host/whatsNewClient.ts'
import { BUILD_A_MODULE_GUIDE } from '@/shared/skills.ts'
import { useShownVersion } from './useShownVersion.ts'
import { KehikkoMark } from './Mark.tsx'
import { PerfRecording } from './PerfRecording.tsx'
import type { IconLike } from './SettingsWindow.tsx'
import { Heading, Rows, Summary, SwitchRow } from './settingsKit.tsx'

/* App › About (`Settings.tsx` draws the window): which Kehikot this is, where to read more, and its own logs. */

/** Kehikot's own mark, as an icon slot takes one: the same frame as the bar's, still. */
export function KehikotMark({ className }: { className?: string }) {
  return <KehikkoMark working={false} className={className} />
}

/** What the module protocol number means, in one line, beneath it in About. */
export const PROTOCOL_MEANING = 'The version of the language Kehikot and its modules use to talk to each other; a module needs a Kehikot at least as new as the one it asks for.'

/** About: which Kehikot this is, the protocol it speaks, and where its notes and its data are. */
export function About({ onClose }: { onClose(): void }) {
  const { shown } = useShownVersion()
  const whatsNew = useWhatsNewSetting()
  return (
    <>
      <Heading id="about" lead="Which Kehikot this is, and where to read more.">
        About
      </Heading>
      <Summary icon={KehikotMark} title={APP_NAME}>
        <dl className="grid gap-x-6 gap-y-1 text-xs sm:grid-cols-[auto_1fr]" data-about>
          <dt className="text-muted-foreground">Version</dt>
          <dd className="font-mono" data-version={shown?.kind ?? 'unknown'}>
            {shown ? (shown.kind === 'app' ? shown.version : `${shown.text} (a development build, not an app release)`) : 'Not known yet'}
          </dd>
          <dt className="text-muted-foreground">Module protocol</dt>
          <dd data-protocol>
            <span className="font-mono">{PACKAGE_VERSION}</span>
            <span className="text-muted-foreground block" data-protocol-meaning>
              {PROTOCOL_MEANING}
            </span>
          </dd>
          <dt className="text-muted-foreground">Settings kept</dt>
          <dd>On this computer, for every project. The Project section’s settings are kept in the project itself.</dd>
        </dl>
      </Summary>
      <div data-whats-new-setting className="divide-y rounded-lg border px-4">
        <SwitchRow
          label="Show What’s new after updates"
          description="After Kehikot or a module updates, say what changed — once, when nothing else is open."
          checked={whatsNew.show ?? true}
          disabled={whatsNew.show === null}
          onChange={whatsNew.set}
        />
      </div>
      {whatsNew.trouble ? (
        <p role="status" className="text-destructive text-xs" data-whats-new-trouble>
          {whatsNew.trouble}
        </p>
      ) : null}
      <Rows>
        <LinkRow
          icon={KehikotMark}
          label="What’s new"
          description="Kehikot and every module: the notes of what you have, and what changed since you last looked."
          onPress={() => {
            onClose()
            setTimeout(openWhatsNew, 0)
          }}
        />
        <LinkRow
          icon={ExternalLink}
          label="All release notes"
          description={`${APP_NAME}’s releases on GitHub, newest first.`}
          onPress={() => openExternal(releasePage(APP_REPO))}
        />
        <LinkRow
          icon={Hammer}
          label="Build your own module"
          description="The guide to making a Kehikot module, from the first question to its first release. In your agent, /kehikot-module walks you through it."
          onPress={() => openExternal(BUILD_A_MODULE_GUIDE)}
        />
        <LinkRow
          icon={HardDrive}
          label="Storage overview"
          description="What every module’s data takes in every project, and Kehikot’s own."
          onPress={() => {
            onClose()
            setTimeout(openStorage, 0)
          }}
        />
      </Rows>
      <Diagnostics />
    </>
  )
}

/**
 * Kehikot's own logs, for when something went wrong: the folder they are in, and the last lines
 * of the host's and the page's with the versions, copied to paste into a report (`server/base/readLogs.ts`).
 */
function Diagnostics() {
  const [said, setSaid] = useState<string | null>(null)
  const openFolder = async () => {
    setSaid(null)
    const response = await fetch('/host/logs/open', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).catch(() => null)
    const body = (await response?.json().catch(() => null)) as { ok?: boolean; error?: string; dir?: string } | null
    setSaid(body?.ok ? `Opened ${body.dir ?? 'the logs folder'}.` : (body?.error ?? 'The logs folder could not be opened.'))
  }
  const copy = async () => {
    setSaid(null)
    try {
      const response = await fetch('/host/diagnostics', { cache: 'no-store' })
      if (!response.ok) throw new Error(String(response.status))
      await navigator.clipboard.writeText(await response.text())
      setSaid('Copied: the versions and the last lines of the host’s and the page’s logs. Secrets are left out.')
    } catch {
      setSaid('The diagnostics could not be copied.')
    }
  }
  return (
    <div data-diagnostics>
      <Rows>
        <LinkRow
          icon={FolderOpen}
          label="Open logs folder"
          description="Kehikot’s own log, the page’s, and every module’s output, kept on this computer."
          onPress={() => void openFolder()}
        />
        <LinkRow
          icon={ClipboardCopy}
          label="Copy recent diagnostics"
          description="The versions and the last lines of Kehikot’s and the page’s logs, to paste into a report."
          onPress={() => void copy()}
        />
      </Rows>
      {said ? (
        <p className="text-muted-foreground mt-2 text-xs" role="status" data-diagnostics-said>
          {said}
        </p>
      ) : null}
      <PerfRecording />
    </div>
  )
}

/** "Show What's new after updates": read from the host, changed there, and told to whoever shows it. Null until read. */
function useWhatsNewSetting(): { show: boolean | null; set(on: boolean): void; trouble: string | null } {
  const [show, setShow] = useState<boolean | null>(null)
  const [trouble, setTrouble] = useState<string | null>(null)
  useEffect(() => {
    const abort = new AbortController()
    void fetchShowSetting(abort.signal).then((got) => !abort.signal.aborted && setShow(got ?? true))
    const off = onShowChanged(setShow)
    return () => {
      abort.abort()
      off()
    }
  }, [])
  const kept = useRef<boolean | null>(null)
  kept.current = show
  const set = useCallback((on: boolean) => {
    const was = kept.current
    setShow(on)
    void postWhatsNew({ show: on }).then((record) => {
      if (record) {
        setTrouble(null)
        announceShow(record.show)
      } else {
        /* The switch says what is kept: it goes back, and the person is told in words. */
        setShow(was)
        setTrouble('Not saved: Kehikot did not answer. The switch is as it was. Try again.')
      }
    })
  }, [])
  return { show, set, trouble }
}

/** A row that opens something: the About section's links. */
function LinkRow({ icon: Icon, label, description, onPress }: { icon: IconLike; label: string; description: string; onPress(opener: HTMLElement): void }) {
  return (
    <button
      type="button"
      onClick={(event) => onPress(event.currentTarget)}
      className="hover:bg-accent/50 focus-visible:ring-ring/50 -mx-4 flex w-[calc(100%+2rem)] min-w-0 items-center gap-3 px-4 py-3 text-left outline-none first:rounded-t-lg last:rounded-b-lg focus-visible:ring-[3px]"
    >
      <span className="text-muted-foreground flex shrink-0" aria-hidden>
        <Icon className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">{label}</span>
        <span className="text-muted-foreground block text-xs">{description}</span>
      </span>
    </button>
  )
}
