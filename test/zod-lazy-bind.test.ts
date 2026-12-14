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
})
