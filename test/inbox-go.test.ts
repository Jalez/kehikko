import { describe, expect, test } from 'bun:test'

import { inboxGo, useInboxGo } from '../src/app/inboxGo.ts'
import { jumpOrderIn } from '../src/host/canvasesClient.ts'
import type { NextTold } from '../src/host/inboxDoor.ts'
import type { InboxSignal } from '../src/host/presses.ts'
import { foundKey } from '../src/shared/inbox.ts'
import { buttonWhere, inboxLineIn } from '../src/shared/inboxLine.ts'

/* Taking the person to one of Kehikot's own Inbox lines, its buttons lit (Jalez/kehikko#743). */

describe('an Inbox line in a jump order', () => {
  test('read off the stream with its project, or left out when it is not one', () => {
    expect(jumpOrderIn({ page: 'p', id: 'j1', inbox: { module: 'kehikko.tree', id: 'move-to-tree', project: 3 } }, 'p')).toEqual({ id: 'j1', inbox: { module: 'kehikko.tree', id: 'move-to-tree', project: 3 } })
    for (const bad of [{ module: 'kehikko.tree', id: 'move-to-tree' }, { module: 'Bad Module', id: 'x', project: 3 }, { module: 'kehikko.tree', id: '', project: 3 }, 'move-to-tree']) {
      expect(jumpOrderIn({ page: 'p', id: 'j1', inbox: bad }, 'p')).toEqual({ id: 'j1' })
    }
    expect(inboxLineIn({ module: 'kehikko.clearing', id: 'proposal:4' })).toEqual({ module: 'kehikko.clearing', id: 'proposal:4' })
  })

  test('where the button is, in words, and the jump that goes there', () => {
    const said = buttonWhere({ module: 'kehikko.tree', id: 'move-to-tree' }, 'Move this project’s data into the tree of spaces', 'Move it')
    expect(said).toContain('the Inbox container on their kehikko, or the Inbox count in the bar')
    expect(said).toContain('its button “Move it”. Only the person presses it.')
    expect(said).toContain('jump with inbox: { module: "kehikko.tree", id: "move-to-tree" }')
  })
})

describe('the page going to the line', () => {
  const wire = (placedHere: boolean, answers = true) => {
    const told: { id: string; signal: InboxSignal }[] = []
    const focused: number[] = []
    const opened: boolean[] = []
    const nextToldRef = { current: null as NextTold | null }
    useInboxGo({
      inboxModule: { id: 'kehikot.inbox' },
      placedHere,
      projectId: 3,
      rev: 7,
      presses: { inbox: (id, signal) => (told.push({ id, signal }), answers) },
      focusInbox: () => focused.push(1),
      setInboxOpen: (open) => opened.push(open),
      nextToldRef,
    })
    return { told, focused, opened, nextToldRef }
  }

  test('the Inbox on this kehikko: given the keyboard and told to go to the line, whose open counts as the person’s press', () => {
    const one = wire(true)
    expect(inboxGo.current!({ module: 'kehikko.tree', id: 'move-to-tree', project: 3 })).toBeNull()
    expect(one.focused).toEqual([1])
    expect(one.told).toEqual([{ id: 'kehikot.inbox', signal: { kind: 'next', rev: 7, next: { module: 'kehikko.tree', id: 'move-to-tree' } } }])
    expect(one.nextToldRef.current?.key).toBe(foundKey({ project: 3, entry: { module: 'kehikko.tree', id: 'move-to-tree' } }))
  })

  test('another project’s line names it; none placed opens the bar’s Inbox; no answer is said', async () => {
    const away = wire(true)
    inboxGo.current!({ module: 'kehikko.clearing', id: 'proposal:1', project: 5 })
    expect(away.told[0]!.signal.next).toEqual({ module: 'kehikko.clearing', id: 'proposal:1', project: 5 })
    const bar = wire(false)
    expect(inboxGo.current!({ module: 'kehikko.tree', id: 'move-to-tree', project: 3 })).toBeNull()
    expect(bar.opened).toEqual([true])
    await new Promise((done) => setTimeout(done, 200))
    expect(bar.told.length).toBe(1)
    wire(true, false)
    expect(inboxGo.current!({ module: 'kehikko.tree', id: 'move-to-tree', project: 3 })).toContain('not answering')
  })
})
