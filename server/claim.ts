#!/usr/bin/env bun
/**
 * Decide where this host goes, before anything binds anything.
 *
 * Run by `run.sh` as its first act. Prints the pair it claimed on stdout as
 * `<api> <page>`, so the shell can read two numbers and export them; everything
 * a person should read goes to stderr, which is why the two are separated at
 * all.
 *
 * The policy is in `ports.ts` and is a pure function of a probe; this file is
 * the probe and the exit codes. That split is the same one `lifecycle.ts` and
 * `discover.ts` keep, and for the same reason: the interesting part is the
 * decision, and a decision that can only be exercised by starting servers is a
 * decision nobody tests.
 *
 * Exit codes, which `run.sh` reads:
 *
 *   0  the pair is on stdout; go and start
 *   3  a host is already running; its address has been printed, stop here
 *   4  nowhere to go
 *   5  half a host is here — an API with no page — and it must be stopped first
 *
 * `3` rather than `1` because this is not a failure. Somebody asked for a host
 * and there is one — the request has been satisfied by something that happened
 * earlier, and a shell that treated that as an error would print a stack trace
 * at a person who did nothing wrong.
 */
import { readFile } from 'node:fs/promises'

import { launchHeaders, launchSecret, LAUNCH_SECRET_ENV } from 'kehikot-module-protocol/serve'

import { launchSecretFile } from './base/machineDirs.ts'
import { claimPair, PREFERRED_API, type Occupant } from './modules/ports.ts'

/** The launch secret the host on `port` kept (`launchSecret.ts`), or null: no host there, or one from before 2.148.0. */
async function secretOf(port: number): Promise<string | null> {
  const kept = await readFile(launchSecretFile(port), 'utf8').catch(() => '')
  return launchSecret({ [LAUNCH_SECRET_ENV]: kept })
}

/** How long to wait for an answer before deciding nothing is there. */
const ASK_MS = 700

/**
 * What is on a port.
 *
 * A connection that is refused means free. Anything that answers is occupied,
 * and the only thing that makes it US is `/host/hello` saying so — a program
 * that merely answers 404 on that path is a stranger, which is exactly what a
 * misconfigured proxy or somebody else's dev server would be.
 */
async function ask(port: number): Promise<Occupant> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/host/hello`, {
      signal: AbortSignal.timeout(ASK_MS),
      /* A host there asks its launch secret of every read (protocol 2.148.0); it kept it in the file for its port. */
      headers: { accept: 'application/json', ...launchHeaders(await secretOf(port)) },
    })
    if (!response.ok) return { kind: 'stranger' }
    const said = (await response.json()) as { kehikko?: unknown; version?: unknown }
    if (said?.kehikko !== true) return { kind: 'stranger' }
    return { kind: 'host', version: typeof said.version === 'string' ? said.version : null }
  } catch (error) {
    /* Refused is free. A timeout is NOT: something took the socket and did not
       answer, and starting on top of that would be the collision this exists to
       avoid. The distinction is the same one `discover.ts` draws with
       `reached`. */
    const name = (error as Error)?.name
    if (name === 'TimeoutError' || name === 'AbortError') return { kind: 'stranger' }
    return { kind: 'free' }
  }
}

const prefer = Number(process.env.PORT ?? PREFERRED_API)
const claimed = await claimPair(ask, Number.isInteger(prefer) && prefer > 0 ? prefer : PREFERRED_API)

if (claimed.kind === 'already') {
  console.error(`kehikko: ${claimed.why}`)
  process.exit(3)
}

if (claimed.kind === 'half') {
  /* Not 3. A half-started host is a fault a person has to act on, and exiting
     successfully would let `run.sh` report nothing wrong while the screen stays
     blank. See `claimPair`. */
  console.error(`kehikko: ${claimed.why}`)
  process.exit(5)
}

if (claimed.kind === 'nowhere') {
  console.error(`kehikko: ${claimed.why}`)
  process.exit(4)
}

if (claimed.moved) console.error(`kehikko: ${claimed.why}`)
console.log(`${claimed.api} ${claimed.page}`)
