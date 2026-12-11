import type { Database } from 'bun:sqlite'
import { messageSendResult, type MessageSendResult } from 'kehikot-module-protocol'

/**
 * A message's own key (Jalez/kehikko#795): what makes `send_message` safe to call again after a call that failed on its
 * way back (a reset, a timeout). The caller names the message with a key of its own; the host keeps (project, sender,
 * key) → the message it became. The same key again from the same sender is not sent a second time: the answer says it
 * was sent, and as which message. In `frame.sqlite`, beside the messages, kept a day: a retry comes within minutes.
 */

/** A key's spelling: 8 to 64 letters, digits, `-` or `_`. */
export const MESSAGE_KEY = /^[A-Za-z0-9_-]{8,64}$/

/** How long a key is kept, in ms. */
export const MESSAGE_KEY_KEEP_MS = 24 * 60 * 60 * 1000

/** What a call that names a key already used is told. */
export const keyUsedSaid = (id: number): string => `Already sent as message #${id}, with this key; not sent again.`

export function ensureMessageKeys(db: Database): void {
  db.exec(`
    create table if not exists agent_message_keys (
      project integer not null references projects(id) on delete cascade,
      sender  text    not null,
      key     text    not null,
      message integer not null,
      at      integer not null,
      primary key (project, sender, key)
    );
  `)
}

export class MessageKeys {
  constructor(
    private readonly db: Database,
    private readonly clock: () => number = Date.now,
  ) {
    ensureMessageKeys(db)
  }

  /** The message a sender's key already became in a project, or null. A key that is not one is null too. */
  sent(project: number, sender: string, key: unknown): number | null {
    if (typeof key !== 'string' || !MESSAGE_KEY.test(key)) return null
    const row = this.db
      .query<{ message: number }, [number, string, string, number]>('select message from agent_message_keys where project = ? and sender = ? and key = ? and at > ?')
      .get(project, sender, key, this.clock() - MESSAGE_KEY_KEEP_MS)
    return row?.message ?? null
  }

  /** Keep what a key became. Called in the same turn of the loop as the send, so a retry after it finds it. */
  keep(project: number, sender: string, key: unknown, message: number): void {
    if (typeof key !== 'string' || !MESSAGE_KEY.test(key)) return
    const now = this.clock()
    this.db.query('insert or replace into agent_message_keys (project, sender, key, message, at) values (?, ?, ?, ?, ?)').run(project, sender, key, message, now)
    this.db.query('delete from agent_message_keys where at <= ?').run(now - MESSAGE_KEY_KEEP_MS)
  }
}

/** `messages.send` with a key a session used already: the message it became, answered as sent and `repeated`; else null. */
export function sentWithKey(keys: Pick<MessageKeys, 'sent'> | undefined, project: number, sender: string, key: unknown): { ok: true; data: MessageSendResult } | null {
  const was = keys?.sent(project, sender, key) ?? null
  return was === null ? null : { ok: true, data: messageSendResult.parse({ outcome: 'sent', id: was, repeated: true }) }
}

/** Keep what a sent message's key became, when there are keys to keep and it has one. */
export function keepKey(keys: Pick<MessageKeys, 'keep'> | undefined, project: number, sender: string, key: unknown, message: number): void {
  keys?.keep(project, sender, key, message)
}
