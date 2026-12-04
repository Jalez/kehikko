import { PLACE_TOKEN_LINE } from 'kehikot-module-protocol'

import { REDACTED, redact } from './logLine.ts'

/**
 * Scrubbing the diagnostics a person may add to feedback, shared by the page (its preview, and a
 * check before it posts) and the server (which scrubs what it reads, and checks again before
 * anything reaches `gh`).
 *
 * Feedback is a GitHub issue, and an issue in a public repository is read by anyone. So every line
 * is scrubbed of:
 *
 *  - tokens, keys, passwords, cookies and private keys (`redact`, the logs' own scrubbing);
 *  - a conversation's Kehikot key, said in words (`PLACE_TOKEN_LINE`);
 *  - any long random-looking string (letters of both cases and digits, 22 characters or more),
 *    which is what a key or a place token looks like when nothing names it;
 *  - the person's home folder, written `~`, and any other `/Users/<name>`;
 *  - each project's folder and name, written `<project>`.
 *
 * ## Checked again before sending
 *
 * Every step leaves its own output alone (scrubbing twice is scrubbing once), so text that
 * scrubbing would still change holds something that should not be sent — whatever the page did,
 * and whatever a person typed back into a line. `secretsLeft` says what, and the server refuses to
 * file the issue while it says anything.
 */

export interface ScrubContext {
  /** The person's home folder, or null where it is not known (the page). */
  home: string | null
  /** The projects this host knows: their folders and names. */
  projects: readonly { name: string; path: string }[]
}

export const PROJECT_MARK = '<project>'

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const KEY_LINE = new RegExp(`(${escape(PLACE_TOKEN_LINE)})\\s*(?!\\[redacted\\])\\S+`, 'g')

/** A key or token nobody named: one run of 22+ letters, digits, `-` or `_`, with both cases and a digit. */
function opaque(text: string): string {
  return text.replace(/(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{22,}(?![A-Za-z0-9_-])/g, (run) =>
    /[A-Z]/.test(run) && /[a-z]/.test(run) && /\d/.test(run) ? REDACTED : run,
  )
}

function projects(text: string, context: ScrubContext): string {
  let out = text
  const paths = context.projects.map((one) => one.path.replace(/\/+$/, '')).filter((path) => path.length > 1)
  for (const path of [...paths].sort((a, b) => b.length - a.length)) {
    out = out.replace(new RegExp(`${escape(path)}(?![A-Za-z0-9._-])`, 'g'), PROJECT_MARK)
  }
  const names = context.projects.map((one) => one.name.trim()).filter((name) => name.length >= 3 && name !== PROJECT_MARK)
  for (const name of [...names].sort((a, b) => b.length - a.length)) {
    out = out.replace(new RegExp(`(?<![A-Za-z0-9_])${escape(name)}(?![A-Za-z0-9_])`, 'g'), PROJECT_MARK)
  }
  return out
}

function homes(text: string, context: ScrubContext): string {
  let out = text
  const home = context.home?.replace(/\/+$/, '')
  if (home && home.length > 1) out = out.replace(new RegExp(`${escape(home)}(?![A-Za-z0-9._-])`, 'g'), '~')
  return out.replace(/\/(Users|home)\/(?!<user>)[^/\s"'`]+/g, '/$1/<user>')
}

interface Step {
  /** What it found, as the refusal says it. */
  what: string
  apply(text: string, context: ScrubContext): string
}

const STEPS: readonly Step[] = [
  { what: 'a token, key or password', apply: (text) => redact(text) },
  { what: 'a conversation’s Kehikot key', apply: (text) => text.replace(KEY_LINE, `$1 ${REDACTED}`) },
  { what: 'a long random-looking string (a key or token)', apply: (text) => opaque(text) },
  { what: 'a project’s folder or name', apply: projects },
  { what: 'a home folder path', apply: homes },
]

/** The text as it may be sent: every step, in order. */
export function scrub(text: string, context: ScrubContext): string {
  return STEPS.reduce((out, step) => step.apply(out, context), text)
}

/** What in `text` scrubbing would still remove, each said once; empty when it may be sent. */
export function secretsLeft(text: string, context: ScrubContext): string[] {
  return STEPS.filter((step) => step.apply(text, context) !== text).map((step) => step.what)
}
