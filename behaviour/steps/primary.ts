import { tertiarySteps } from './tertiary.ts'
import { AgentMessages } from '../../server/messages/agentMessages.ts'
import { migrateSpaceAgents } from '../../server/projects/spaceAgents.ts'
import { takesNewsAt } from '../../server/projects/kehikkoSettings.ts'
import { taskAgentOn } from '../../server/agents/taskAgent.ts'
import { SpaceKehikot } from '../../server/projects/spaceKehikot.ts'
import { projectSteps } from './projectPrimary.ts'
/** `features/primary.feature`: each kehikko has its own primary agent (the quick tier, wired as the host wires it). */
import { expect } from 'bun:test'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import type { Define } from './places.ts'
import { contextSchema } from 'kehikot-module-protocol'
import { Database } from 'bun:sqlite'
import { editCanvas, open } from '../../server/projects/canvases.ts'
import { editKehikkoSettings, readKehikkoSettings } from '../../server/projects/kehikkoSettings.ts'
import { missingSpaceAgents, agentRoleFor, kehikkoSettingsAnswerSchema, shownPrimary, shownSecondary } from '../../src/shared/kehikkoSettings.ts'
import { toWireContext, whileAway, whileFrozen } from '../../src/host/context.ts'
import { ALPHA, BETA, type TwoKehikot } from '../harness/primary.ts'

export const primarySteps = defineSteps<TwoKehikot>((define) => {
  define('a project with the kehikot Build and Review, each with the agents Alpha and Beta on it', (w) => {
    w.kehikko('Build')
    w.kehikko('Review')
  })
  define('Alpha is Build’s primary agent, and Beta is Review’s', (w) => {
    w.choose('Build', ALPHA)
    w.choose('Review', BETA)
  })
  define('Alpha is Build’s primary agent, and Review has none', (w) => w.choose('Build', ALPHA))
  availabilitySteps(define)
  migrationSteps(define)
  recoverySteps(define)
  projectSteps(define)
  secondarySteps(define)
  define('the space Auth uses Review, and Billing uses Build', (w) => {
    w.spaces.remember(w.project, 'auth', w.key('Review'))
    w.spaces.remember(w.project, 'billing', w.key('Build'))
  })

  define('a start I press on Build goes to Alpha, and one on Review to Beta', (w) => {
    expect(w.pressStart('Build')).toBe('Alpha')
    expect(w.pressStart('Review')).toBe('Beta')
  })
  define('work started in Auth › Login goes to Beta, and in Billing › Invoices to Alpha', (w) => {
    expect(w.startIn(['auth', 'login'])).toBe('Beta')
    expect(w.startIn(['billing', 'invoices'])).toBe('Alpha')
  })
  define('a module tells every session in Auth some news', (w) => {
    const told = w.messages.tell(w.project, { module: 'kehikot.tracker', name: 'Tracker' }, { epic: 'auth', space: ['auth'] }, 'A pull request in Auth was merged.')
    expect(told.ok).toBe(true)
  })
  define('on Build only Alpha’s session is handed it, and on Review only Beta’s', (w) => {
    const handed = (module: string, kehikko: string) => w.messages.unread(w.project, w.reader(module, kehikko)).length > 0
    expect({ alphaOnBuild: handed(ALPHA, 'Build'), betaOnBuild: handed(BETA, 'Build'), alphaOnReview: handed(ALPHA, 'Review'), betaOnReview: handed(BETA, 'Review') }).toEqual({
      alphaOnBuild: true,
      betaOnBuild: false,
      alphaOnReview: false,
      betaOnReview: true,
    })
  })

  define('a start I press on Review asks me which agent, Alpha or Beta', (w) => {
    expect(w.pressStart('Review')).toBe('asked: Alpha, Beta')
  })
  define('so does work started in Auth', (w) => {
    expect(w.startIn(['auth'])).toBe('asked: Alpha, Beta')
  })
  define('a start on Build still goes to Alpha', (w) => {
    expect(w.pressStart('Build')).toBe('Alpha')
  })

  define('no space has a kehikko of its own yet, and my page has Review open', (w) => {
    w.shown = [w.kehikot.get('Review')!.id]
  })
  define('work started in Auth goes to Beta, Review’s primary, not to the project’s first kehikko’s', (w) => {
    expect(w.startIn(['auth'])).toBe('Beta')
  })

  define('no space has a kehikko of its own yet', () => {})
  define('I adopt an item into Auth while I am on Review', (w) => {
    w.kept.set('placed', w.adoptOn(['auth'], 'Review'))
  })
  define('its conversations are placed on Review, not on the project’s first kehikko', (w) => {
    expect(w.kept.get('placed')).toBe('Review')
  })
  define('Auth uses Build, and I adopt another while on Review', (w) => {
    w.spaces.remember(w.project, 'auth', w.key('Build'))
    w.kept.set('placed', w.adoptOn(['auth'], 'Review'))
  })
  define('they are placed on Build, the kehikko Auth shows', (w) => {
    expect(w.kept.get('placed')).toBe('Build')
  })
})

function availabilitySteps(define: Define<TwoKehikot>) {
  define('Root assigns Alpha and Beta while Auth assigns neither', w => {
    migrateSpaceAgents(w.db, w.spaces)
    const agents = [ALPHA, BETA]
    for (const edit of [{ primary: ALPHA }, { secondary: BETA }]) {
      expect(editKehikkoSettings(w.db, w.project, w.key('Build'), edit, agents, Date.now, '').ok).toBe(true)
    }
  })
  define('loading and unassigned Auth show no missing agents', w => {
    expect(missingSpaceAgents(null, [])).toEqual([])
    expect(missingSpaceAgents(readKehikkoSettings(w.db, w.project, w.key('Build'), 'auth'), [])).toEqual([])
  })
  define('Root names both on an unrelated layout and clears on switching to Beta alone', w => {
    const root = (name: string) => readKehikkoSettings(w.db, w.project, w.key(name), '')
    expect(missingSpaceAgents(root('Build'), ['other'])).toEqual([ALPHA, BETA])
    expect(missingSpaceAgents(root('Review'), [BETA])).toEqual([])
  })
  define('adding either assigned agent clears the warning before settings refresh', w => {
    const root = readKehikkoSettings(w.db, w.project, w.key('Build'), '')
    expect(missingSpaceAgents(root, [])).toEqual([ALPHA, BETA])
    for (const id of [ALPHA, BETA]) expect(missingSpaceAgents(root, [id])).toEqual([])
  })
}

function secondarySteps(define: Define<TwoKehikot>) {
  tertiarySteps(define)
  define('I make Beta secondary on Build', (w) => {
    expect(editKehikkoSettings(w.db, w.project, w.key('Build'), { secondary: BETA }, [ALPHA, BETA]).ok).toBe(true)
  })
  define('only Build remembers Beta as secondary when reopened, with Alpha still receiving starts and news', (w) => {
    const db = open(w.db.filename)
    try {
      const settings = readKehikkoSettings(db, w.project, w.key('Build'))
      expect(settings.secondary).toBe(BETA)
      expect(readKehikkoSettings(db, w.project, w.key('Review')).secondary).toBeFalsy()
      expect(w.pressStart('Build')).toBe('Alpha')
      const agents = [ALPHA, BETA].map((id) => ({ id, name: id, icon: null }))
      const answer = kehikkoSettingsAnswerSchema.parse({ settings, agents, primary: ALPHA, due: false })
      expect([ALPHA, BETA, 'notes'].map((id) => agentRoleFor(id, answer))).toEqual(['primary', 'secondary', null])
      const context = toWireContext({ project: null, epic: null }, 'dark', { kehikko: { id: 1, name: 'Build' } })
      const sent = (id: string) => contextSchema.parse({ ...context, agentRole: agentRoleFor(id, answer) })
      const held = sent(BETA)
      const clear = sent('notes')
      expect(sent(ALPHA).agentRole).toBe('primary')
      expect(held.agentRole).toBe('secondary')
      expect(clear.agentRole).toBeNull()
      expect(contextSchema.parse(context).agentRole).toBeUndefined()
      expect(whileFrozen(held, clear)?.agentRole).toBeNull()
      expect(whileFrozen(clear, held)?.agentRole).toBe('secondary')
      expect(whileAway(held, clear)).toBeNull()
      expect(whileAway(held, { ...clear, theme: 'light' })).toMatchObject({ agentRole: 'secondary' })
    } finally {
      db.close()
    }
  })
  define('older choices still work and the two roles always belong to different agents', () => {
    const db = new Database(':memory:')
    db.exec(`create table kehikko_settings(project integer, key text, primary_module text, later text, at integer, primary key(project,key));
      insert into kehikko_settings values (1,'old','${ALPHA}','[]',1)`)
    const agents = [ALPHA, BETA, 'third']
    const read = () => readKehikkoSettings(db, 1, 'old')
    const edit = (change: { primary: string | null } | { secondary: string | null }) => editKehikkoSettings(db, 1, 'old', change, agents).ok
    expect(read()).toMatchObject({ primary: ALPHA, secondary: null })
    expect(shownPrimary([BETA], read())).toBeNull()
    expect(edit({ secondary: 'notes' })).toBe(false)
    expect(edit({ secondary: ALPHA })).toBe(false)
    expect(edit({ secondary: BETA })).toBe(true)
    expect(shownSecondary([BETA], read())).toBeNull()
    expect(shownSecondary([ALPHA, 'third'], read())).toBeNull()
    expect(edit({ primary: 'third' })).toBe(true)
    expect(read().secondary).toBe(BETA)
    expect(edit({ secondary: null })).toBe(true)
    expect(read()).toMatchObject({ primary: 'third', secondary: null })
    expect(edit({ secondary: BETA })).toBe(true)
    expect(edit({ primary: BETA })).toBe(true)
    expect(read().secondary).toBeNull()
    expect(edit({ secondary: ALPHA })).toBe(true)
    expect(edit({ primary: null })).toBe(true)
    expect(read().secondary).toBeNull()
    expect(edit({ secondary: ALPHA })).toBe(false)
    db.close()
  })
}

function recoverySteps(define: Define<TwoKehikot>) {
  define('the project is unavailable during migration and Root switches to Review', w => {
    w.spaces.remember(w.project, '', w.key('Build'))
    w.db.query('update projects set path=? where id=?').run(w.root + '/offline', w.project)
    migrateSpaceAgents(w.db, w.spaces)
    w.spaces.remember(w.project, '', w.key('Review'))
    expect(readKehikkoSettings(w.db, w.project, w.key('Review'), 'auth').conflict).toBe(true)
  })
  define('Auth recovers Build’s choice when the project returns', w => {
    w.db.query('update projects set path=? where id=?').run(w.root, w.project)
    w.spaces.remember(w.project, 'auth', w.key('Review'))
    migrateSpaceAgents(w.db, w.spaces)
    expect(readKehikkoSettings(w.db, w.project, w.key('Review'), 'auth').primary).toBe(ALPHA)
    expect(readKehikkoSettings(w.db, w.project, w.key('Review')).primary).toBe(BETA)
  })
  define('Build holds only Alpha and Review holds only Beta', w => {
    for (const [name, canvas] of w.kehikot) {
      editCanvas(w.db, canvas.id, { placements: canvas.placements.filter(p => p.i === (name === 'Build' ? ALPHA : BETA)) })
    }
    migrateSpaceAgents(w.db, w.spaces)
  })
  define('neither can take Auth’s work or shared news until I choose', w => {
    const build = w.key('Build')
    const agents = (_: number, key: string) => [key === build ? ALPHA : BETA]
    for (const key of [build, w.key('Review'), build]) {
      w.spaces.remember(w.project, 'auth', key)
      expect(taskAgentOn(w.deps, w.project, w.root, key, null, ['auth'])?.agent).toBeNull()
      expect(takesNewsAt(w.db, w.project, key, agents(w.project, key)[0]!, agents, 'auth')).toBe(false)
    }
    expect(editKehikkoSettings(w.db, w.project, build, { primary: ALPHA }, [ALPHA], Date.now, 'auth').ok).toBe(true)
    expect(taskAgentOn(w.deps, w.project, w.root, build, null, ['auth'])?.agent?.module).toBe(ALPHA)
    expect(taskAgentOn(w.deps, w.project, w.root, w.key('Review'), null, ['auth'])?.agent).toBeNull()
  })
}

function migrationSteps(define: Define<TwoKehikot>) {
  define('Root and Auth migrate from Build and Auth chooses Beta', (w) => {
    const key = w.key('Build')
    const edit = (space: string | undefined, change: { primary: string } | { secondary: string }) =>
      editKehikkoSettings(w.db, w.project, key, change, [ALPHA, BETA], Date.now, space)
    expect(edit(undefined, { secondary: BETA }).ok).toBe(true)
    for (const space of ['', 'auth']) w.spaces.remember(w.project, space, key)
    migrateSpaceAgents(w.db, w.spaces)
    for (const space of ['', 'auth']) expect(readKehikkoSettings(w.db, w.project, key, space)).toMatchObject({ primary: ALPHA, secondary: BETA })
    expect(edit('auth', { primary: BETA }).ok).toBe(true)
    expect(edit('auth', { secondary: ALPHA }).ok).toBe(true)
  })
  define('switching Auth to Review and back preserves both spaces after restart', (w) => {
    for (const layout of ['Review', 'Build', 'Review', 'Build']) {
      const key = w.key(layout)
      w.spaces.remember(w.project, 'auth', key)
      expect(taskAgentOn(w.deps, w.project, w.root, key, null, ['auth'])?.agent?.module).toBe(BETA)
      const db = open(w.folder + '/frame.sqlite')
      try {
        migrateSpaceAgents(db, new SpaceKehikot(db))
        expect(readKehikkoSettings(db, w.project, key, '')).toMatchObject({ primary: ALPHA, secondary: BETA })
        expect(readKehikkoSettings(db, w.project, key, 'auth')).toMatchObject({ primary: BETA, secondary: ALPHA })
        expect(readKehikkoSettings(db, w.project, w.key('Build')).primary).toBe(ALPHA)
      } finally {
        db.close()
      }
    }
  })
  define('hiding Beta cannot give Auth’s work or shared news to Alpha', (w) => {
    const key = w.key('Build')
    for (const agents of [[ALPHA], []]) {
      const deps = { ...w.deps, agentsOn: () => ({ ...w.deps.agentsOn(w.project, key, ['auth']), agents }) }
      expect(taskAgentOn(deps, w.project, w.root, key, ALPHA, ['auth'])?.agent).toBeNull()
      expect(shownPrimary(agents, readKehikkoSettings(w.db, w.project, key, 'auth'))).toBeNull()
      expect(takesNewsAt(w.db, w.project, key, ALPHA, () => agents, 'auth')).toBe(false)
    }
  })
  define('a private message for Alpha stays private even with Beta primary', w => {
    const messages = new AgentMessages(w.db, undefined, (project, reader) =>
      takesNewsAt(w.db, project, reader.kehikko, reader.module, () => [ALPHA], 'auth'))
    const from = { module: 'kehikot.tracker', name: 'Tracker' }
    const alpha = w.reader(ALPHA, 'Build')
    const place = { epic: 'auth', space: ['auth'] }
    expect(messages.tell(w.project, from, place, 'Private', { session: { module: ALPHA, session: alpha.session } }).ok).toBe(true)
    expect(messages.unread(w.project, w.reader(BETA, 'Build'))).toHaveLength(0)
    expect(messages.unread(w.project, alpha)).toHaveLength(1)
  })
  define('Root has no remembered layout and I migrate the old settings', w => {
    migrateSpaceAgents(w.db, w.spaces)
  })
  define('Root needs a choice and both original layouts keep their agents', w => {
    const key = w.key('Build')
    const root = () => readKehikkoSettings(w.db, w.project, key, '')
    expect(root().conflict).toBe(true)
    expect(taskAgentOn(w.deps, w.project, w.root, key, ALPHA, [])?.agent).toBeNull()
    expect(takesNewsAt(w.db, w.project, key, ALPHA, () => [ALPHA], '')).toBe(false)
    expect(editKehikkoSettings(w.db, w.project, key, {primary: BETA}, [ALPHA, BETA], Date.now, '').ok).toBe(true)
    expect(root().primary).toBe(BETA)
    expect(root().conflict).toBeUndefined()
    expect(readKehikkoSettings(w.db, w.project, key).primary).toBe(ALPHA)
    expect(readKehikkoSettings(w.db, w.project, w.key('Review')).primary).toBe(BETA)
  })
}
