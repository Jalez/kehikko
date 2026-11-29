import { describe, expect, test } from 'bun:test'
import { PROTOCOL, WELL_KNOWN } from 'kehikot-module-protocol'

import { look, resolveOnOrigin, stampOf, tagsOf } from '../server/modules/discover.ts'
import type { Registration } from '../server/modules/registrations.ts'

/**
 * Reading a manifest, and deciding whether it can be honoured.
 *
 * Every test here goes through `look`, which is the whole decision as one
 * function over one fetch. Testing the pieces separately would let the pieces
 * all pass while the decision came out wrong, and the decision is the thing.
 */

const AT = 'http://127.0.0.1:7811'
const registration: Registration = {
  id: 'example.journey-notes',
  url: AT,
  file: '/tmp/example.journey-notes.json',
}

/** A fetch that serves one document at the well-known path and nothing else. */
function serving(document: unknown, options: { status?: number; raw?: string } = {}) {
  return (async (input: string | URL) => {
    const url = String(input)
    if (!url.endsWith(WELL_KNOWN)) return new Response('not here', { status: 404 })
    const body = options.raw ?? JSON.stringify(document)
    return new Response(body, { status: options.status ?? 200 })
  }) as unknown as typeof fetch
}

const good = {
  kind: 'kehikot.module',
  protocol: PROTOCOL,
  id: 'example.journey-notes',
  name: 'Journey notes',
  version: '1.0.0',
  summary: 'A note per epic, kept here rather than in the host.',
  entry: '/app',
  modes: [{ id: 'notes', label: 'Notes' }],
  declares: { protocol: `>=${PROTOCOL}`, uses: ['epics:read'], storage: false },
  partless: 'Notes belong to the epic, not to a part of it.',
}

describe('a manifest the host can honour', () => {
  test('is ready, and its entry comes back absolute on the module\'s own origin', async () => {
    const presence = await look(registration, serving(good))
    expect(presence.condition).toBe('ready')
    expect(presence.module?.entry).toBe(`${AT}/app`)
    expect(presence.protocols).toEqual({ host: PROTOCOL, module: PROTOCOL, range: `>=${PROTOCOL}` })
  })

  test('carries health rather than validating it and dropping it', async () => {
    const presence = await look(registration, serving({ ...good, health: '/healthz' }))
    expect(presence.module?.health).toBe(`${AT}/healthz`)
  })

  test('carries the mcp address, which the host prints and never speaks to', async () => {
    const presence = await look(
      registration,
      serving({ ...good, mcp: { url: '/mcp', transport: 'http', about: 'The notes.' } }),
    )
    expect(presence.module?.mcp?.url).toBe(`${AT}/mcp`)
  })
})

describe('what a module says about its build and about parts', () => {
  const build = { version: '1.0.0', commit: 'abc1234def5678', started: '2026-10-09T10:00:00.000Z', protocol: '0.36.0' }

  test('the build identity is carried, and a module that states none has none', async () => {
    expect((await look(registration, serving({ ...good, partless: 'Notes belong to the epic.', build }))).module?.build).toEqual(build)
    expect((await look(registration, serving(good))).module?.build).toBeNull()
    /* A build the host cannot read is an absent one, never a refused manifest. */
    const odd = await look(registration, serving({ ...good, build: { version: 7 } }))
    expect(odd.condition).toBe('ready')
    expect(odd.module?.build).toBeNull()
  })

  test('a module that neither reacts to parts nor says why is not read, and the line says what to add', async () => {
    const { partless: _partless, ...neither } = good
    const presence = await look(registration, serving(neither))
    expect(presence.condition).toBe('silent')
    expect(presence.line).toContain('partless — example.journey-notes does not say how it relates to the parts of an epic')
    expect(presence.line).toContain("Add 'parts' to reacts")
    /* It is the module itself that answered: marked so, and said whole. */
    expect(presence.refused).toBe(true)
    expect(presence.reached).toBe(true)
    expect(presence.line).toBe(
      `example.journey-notes is running at ${AT}, but this host cannot use its manifest: partless — example.journey-notes does not say how it relates to the parts of an epic. Add 'parts' to reacts and narrow with the protocol’s focus helpers, or set partless to one sentence saying why nothing in it belongs to a part.`,
    )
  })

  test('an unreadable manifest from some other program is not this module being refused', async () => {
    const presence = await look(registration, serving({ ...good, id: 'example.somebody-else', modes: 'none' }))
    expect(presence.condition).toBe('silent')
    expect(presence.refused).toBeUndefined()
    expect(presence.line).toContain('Something is answering at')
  })

  test('one that reacts to parts, or declares itself partless, is ready', async () => {
    const { partless: _partless, ...neither } = good
    expect((await look(registration, serving({ ...neither, reacts: ['parts'] }))).condition).toBe('ready')
    expect((await look(registration, serving(good))).condition).toBe('ready')
  })

  test('one that says both is told it is one or the other', async () => {
    const presence = await look(registration, serving({ ...good, reacts: ['parts'] }))
    expect(presence.condition).toBe('silent')
    expect(presence.line).toContain('It is one or the other')
    expect(presence.refused).toBe(true)
  })

  test('the stamp of a served manifest names the process, and is null where there is none to name', () => {
    expect(stampOf(JSON.stringify({ ...good, build }))).toBe('1.0.0+abc1234def56@2026-10-09T10:00:00.000Z')
    expect(stampOf(JSON.stringify(good))).toBeNull()
    expect(stampOf('not json')).toBeNull()
    expect(stampOf('null')).toBeNull()
  })
})

describe('a protocol version the host cannot honour', () => {
  test('a module built against a later protocol is incompatible, with both numbers', async () => {
    const presence = await look(registration, serving({ ...good, protocol: PROTOCOL + 1 }))

    expect(presence.condition).toBe('incompatible')
    expect(presence.protocols).toEqual({
      host: PROTOCOL,
      module: PROTOCOL + 1,
      range: `>=${PROTOCOL}`,
    })
    /* Both numbers in the sentence, not only in the data beside it. A person
       reading the container has to be able to tell which of the two programs to
       update, and that decision is entirely in the two numbers. */
    expect(presence.line).toContain(String(PROTOCOL + 1))
    expect(presence.line).toContain(String(PROTOCOL))
  })

  test('a range that excludes this host is incompatible, and the range is quoted', async () => {
    const presence = await look(
      registration,
      serving({ ...good, declares: { ...good.declares, protocol: `>=${PROTOCOL + 1}` } }),
    )
    expect(presence.condition).toBe('incompatible')
    expect(presence.line).toContain(`>=${PROTOCOL + 1}`)
    expect(presence.line).toContain(String(PROTOCOL))
  })

  test('a range this host cannot read names nothing, rather than everything', async () => {
    const presence = await look(
      registration,
      serving({ ...good, declares: { ...good.declares, protocol: 'whatever you like' } }),
    )
    expect(presence.condition).toBe('incompatible')
  })

  test('a permissive range does not rescue a module claiming a protocol from the future', async () => {
    const presence = await look(
      registration,
      serving({ ...good, protocol: 99, declares: { ...good.declares, protocol: '>=1' } }),
    )
    expect(presence.condition).toBe('incompatible')
    expect(presence.protocols?.module).toBe(99)
  })
})

describe('a document that is not a manifest', () => {
  test('something answering with JSON that is not a manifest is not a module', async () => {
    const presence = await look(registration, serving({ hello: 'I am a different program' }))
    expect(presence.condition).toBe('silent')
    expect(presence.line).toContain('answering')
  })

  test('a manifest without the kind word cannot become a container by accident', async () => {
    const { kind, ...withoutKind } = good
    expect(kind).toBe('kehikot.module')
    const presence = await look(registration, serving(withoutKind))
    expect(presence.condition).toBe('silent')
  })

  test('a program answering under a different name is not the module registered here', async () => {
    const presence = await look(registration, serving({ ...good, id: 'somebody.else' }))
    expect(presence.condition).toBe('silent')
    expect(presence.line).toContain('somebody.else')
    expect(presence.line).toContain('example.journey-notes')
  })

  test('nothing this host shows is unbounded, because the schema refuses before it is shown', async () => {
    const presence = await look(registration, serving({ ...good, name: 'x'.repeat(5000) }))
    expect(presence.condition).toBe('silent')
    expect(presence.line.length).toBeLessThan(500)
  })
})

describe('a module may describe itself and not somebody else', () => {
  test('an entry pointing off the module\'s own origin leaves nothing here to frame', async () => {
    const presence = await look(registration, serving({ ...good, entry: 'https://example.com/app' }))
    expect(presence.condition).toBe('silent')
    expect(presence.line).toContain('example.com')
  })

  test('an icon pointing elsewhere is a module with no icon, not a refused module', async () => {
    const presence = await look(registration, serving({ ...good, icon: 'https://example.com/i.png' }))
    expect(presence.condition).toBe('ready')
    expect(presence.module?.icon).toBeNull()
  })

  test('an icon is a key the host draws (protocol 2.14.0): a path on its own origin is not fetched either', async () => {
    const keyed = await look(registration, serving({ ...good, icon: 'brand:latex' }))
    expect(keyed.module?.icon).toBe('brand:latex')
    expect(keyed.icon).toBe('brand:latex')
    const path = await look(registration, serving({ ...good, icon: '/icon.svg' }))
    expect(path.condition).toBe('ready')
    expect(path.module?.icon).toBeNull()
    expect(path.icon).toBeNull()
  })

  test('resolveOnOrigin is the check, and it is the host\'s because only the host knows the origin', () => {
    expect(resolveOnOrigin('/app', AT)).toBe(`${AT}/app`)
    expect(resolveOnOrigin('http://127.0.0.1:9999/app', AT)).toBeNull()
    expect(resolveOnOrigin('//example.com/app', AT)).toBeNull()
    expect(resolveOnOrigin('javascript:alert(1)', AT)).toBeNull()
  })
})

describe('the categories a module files itself under', () => {
  test('are carried beside the name and the summary, most fitting first', async () => {
    const presence = await look(registration, serving({ ...good, tags: ['writing', 'reading'] }))
    expect(presence.tags).toEqual(['writing', 'reading'])
    expect(presence.summary).toBe(good.summary)
    expect(presence.module?.tags).toEqual(['writing', 'reading'])
  })

  test('are empty for a manifest that gives none, which is a module filed under other', async () => {
    const presence = await look(registration, serving(good))
    expect(presence.condition).toBe('ready')
    expect(presence.tags).toEqual([])
  })

  test('are the protocol’s to read, and a word said twice is one category', async () => {
    expect(tagsOf({ tags: ['code', 'review', 'code'] })).toEqual(['code', 'review'])
    const presence = await look(registration, serving({ ...good, tags: ['code', 'review', 'code'] }))
    expect(presence.tags).toEqual(['code', 'review'])
    expect(presence.module?.tags).toEqual(['code', 'review'])
  })

  /* The host's own reading used to turn these into no tags. `manifestSchema`
     has had the field since 0.28 and refuses the manifest, as it does for any
     other field it cannot read — and the sentence names the field. */
  test('that are not a short list of words make a manifest this host cannot read, and it says which field', async () => {
    for (const tags of [['Two Words'], 'code', ['a', 'b', 'c', 'd', 'e', 'f']]) {
      const presence = await look(registration, serving({ ...good, tags }))
      expect(presence.condition).toBe('silent')
      expect(presence.line).toContain('tags')
    }
  })
})

describe('how to use the module (protocol 2.52.0)', () => {
  test('help is carried as plain one-line text, and a module that says none, or a malformed one, has none', async () => {
    const help = { summary: 'What\nit is for.', sections: [{ title: 'Use', points: ['Press it.'] }] }
    const carried = await look(registration, serving({ ...good, help }))
    expect(carried.condition).toBe('ready')
    expect(carried.module?.help).toEqual({ summary: 'What it is for.', sections: [{ title: 'Use', points: ['Press it.'] }] })
    expect((await look(registration, serving(good))).module?.help).toBeUndefined()
    const malformed = await look(registration, serving({ ...good, help: { summary: 'x'.repeat(500) } }))
    expect(malformed.condition).toBe('ready')
    expect(malformed.module?.help).toBeUndefined()
  })
})
