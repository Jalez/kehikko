import { describe, expect, test } from 'bun:test'
import { heapStats } from 'bun:jsc'

import { z } from 'zod'

/*
 * zod 3 bound 24 of its methods onto every schema in the constructor, ~25 functions per schema, used or
 * not: 107k functions and 12 MB of heap for the protocol's ~4,300 schemas, in the host and in every module
 * that imports the protocol. `patches/zod@3.25.76.patch` binds each on first read instead
 * (`package.json` `patchedDependencies`). These keep the patch in place across a lockfile change, and keep
 * what the binding was for — a method read off a schema works on its own — true.
 */

const functions = () => {
  Bun.gc(true)
  return (heapStats().objectTypeCounts as Record<string, number>).Function ?? 0
}

describe('zod binds a schema’s methods on first use (patches/zod@3.25.76.patch)', () => {
  test('making schemas makes almost no functions', () => {
    const before = functions()
    const kept = Array.from({ length: 1000 }, () => z.object({ a: z.string().optional(), b: z.number() }))
    const made = functions() - before
    expect(kept).toHaveLength(1000)
    /* Unpatched: ~25 per schema, 4 schemas each, so ~100,000. Patched: the 3 an object's shape holds. */
    expect(made).toBeLessThan(10_000)
  })

  test('a method read off a schema works on its own, and is the same function the next time', () => {
    const schema = z.object({ a: z.string() })
    const { parse, safeParse } = schema
    expect(parse({ a: 'x' })).toEqual({ a: 'x' })
    expect(safeParse({ a: 1 }).success).toBe(false)
    expect(schema.parse).toBe(parse)
    const each = z.string().parse
    expect(['x', 'y'].map((one) => each(one))).toEqual(['x', 'y'])
  })

  test('async parsing, its alias, and the standard schema interface', async () => {
    const schema = z.string().transform(async (s) => s.length)
    expect(await schema.parseAsync('abc')).toBe(3)
    expect((await schema.spa('ab')).success).toBe(true)
    const standard = z.number()['~standard']
    expect(standard.vendor).toBe('zod')
    expect(await standard.validate(1)).toEqual({ value: 1 })
    expect(z.number()['~standard']).not.toBe(standard)
  })

  test('the chained builders still answer as before', () => {
    expect(z.string().default('d').parse(undefined)).toBe('d')
    expect(z.string().nullish().isOptional()).toBe(true)
    expect(z.string().nullable().isNullable()).toBe(true)
    expect(z.string().describe('said').description).toBe('said')
    expect(z.string().or(z.number()).parse(2)).toBe(2)
    expect(z.number().array().parse([1, 2])).toEqual([1, 2])
    expect(z.string().refine((s) => s.length > 1).safeParse('a').success).toBe(false)
    expect(z.string().catch('c').parse(5)).toBe('c')
  })

  test('assigning a method on one schema changes only that one', () => {
    const one = z.string()
    const other = z.string()
    one.parse = (() => 'mine') as typeof one.parse
    expect(one.parse('x')).toBe('mine')
    expect(other.parse('x')).toBe('x')
  })

  test('methods zod’s own subclasses define themselves work beside the lazily bound ones', async () => {
    const base = z.object({ a: z.string() })
    const extended = base.extend({ b: z.number() }).partial().strict()
    expect(extended.parse({ b: 1 })).toEqual({ b: 1 })
    expect(extended.safeParse({ c: 1 }).success).toBe(false)
    expect(Object.keys(base.pick({ a: true }).shape)).toEqual(['a'])
    const effects = z.string().transform((s) => s.length)
    expect(effects.innerType()).toBeInstanceOf(z.ZodString)
    expect(effects.parse('abcd')).toBe(4)
    expect(z.string().min(2).optional().unwrap().safeParse('a').success).toBe(false)
    const { parse } = z.string().email()
    expect(() => parse('not an email')).toThrow()
    expect(await z.number().int().parseAsync(3)).toBe(3)
  })

  test('a subclass made outside zod that overrides a method binds it in its constructor, as before the patch', () => {
    class Shouting extends z.ZodString {
      override parse(data: unknown): string {
        return super.parse(data).toUpperCase()
      }
    }
    const shouting = new Shouting({ ...z.string()._def })
    const { parse, safeParse } = shouting
    expect(parse('hey')).toBe('HEY')
    expect(safeParse('hey').success).toBe(true)
    expect(Object.prototype.hasOwnProperty.call(shouting, 'parse')).toBe(true)
    /* zod's own classes hold none until one is read. */
    const plain = z.string()
    expect(Object.prototype.hasOwnProperty.call(plain, 'parse')).toBe(false)
    void plain.parse
    expect(Object.prototype.hasOwnProperty.call(plain, 'parse')).toBe(true)
  })

  test('the protocol’s own first-use binding (2.176.1) stays out: this patch already binds on first use', async () => {
    /* The protocol installs its accessors only on a zod that binds in the constructor, and marks the prototype
     * when it does. With the patch in place it finds nothing to do, so the two never stack. */
    const protocol = await import('kehikot-module-protocol')
    /* The binding came in 2.176.1; any protocol since has it. */
    expect(Bun.semver.order(protocol.PACKAGE_VERSION, '2.176.1')).toBeGreaterThanOrEqual(0)
    const proto = z.ZodType.prototype as unknown as Record<symbol, unknown>
    expect(Object.getOwnPropertySymbols(proto)).not.toContain(Symbol.for('kehikot-module-protocol.lazy-bound'))
    /* And the protocol's schemas are the patched zod's: none holds a bound method it has not been asked for. */
    const fresh = z.string()
    expect(Object.prototype.hasOwnProperty.call(fresh, 'parse')).toBe(false)
  })
})
