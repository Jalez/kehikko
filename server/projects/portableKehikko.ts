import { LIMITS, MODULE_ID, MODULE_SCOPES, PART_ID, REFRESH_EVERY_MAX } from 'kehikot-module-protocol'
import { z } from 'zod'
import { isVersionTag, TAG_MAX } from '../git/versions.ts'
import { CANVAS_ROWS, COLUMNS, COLUMNS_BEFORE, ROWS_BEFORE } from '../../src/shared/fit.ts'
import { connectionsSettingSchema } from '../../src/shared/connections.ts'

/** What is written at the top of the file, so a reader — or a later version — knows which shape this is. */
export const VERSION = 2

/* What `rows` may say: a count this host can draw exactly — the old one, or its own. */
const rowsSchema = z
  .number()
  .int()
  .refine((rows) => rows === ROWS_BEFORE || rows === CANVAS_ROWS, `is not ${ROWS_BEFORE} or ${CANVAS_ROWS}, the rows a canvas has been`)
  .optional()

/* What `cols` may say: the old twelve, or this host's own. */
const colsSchema = z
  .number()
  .int()
  .refine((cols) => cols === COLUMNS_BEFORE || cols === COLUMNS, `is not ${COLUMNS_BEFORE} or ${COLUMNS}, the columns a canvas has been`)
  .optional()

/**
 * What a kehikko may be called in the file. Generated keys are eight hex
 * characters; a person writing one by hand may use a word. Lowercase and dashes
 * only, because this is also compared as an identity and two spellings of one
 * key would be two kehikot.
 */
export const KEY = /^[a-z0-9][a-z0-9-]{0,30}[a-z0-9]$/

const NAME_MAX = 60

/**
 * One container, as written. Every field is present in a file this host wrote;
 * the defaults are for a file a person wrote, or trimmed, so that a hand-made
 * container needs only a module and a rectangle.
 *
 * `strict()`, and the strictness is a feature. A field this version does not
 * know is most likely a field a NEWER host added, and dropping it silently
 * would mean this machine rewriting the file without it on the next drag —
 * the other machine's setting gone, with nothing to say so. Refusing to read
 * names the field, and the sentence says what it probably means.
 */
export const containerSchema = z
  .object({
    module: z.string().regex(MODULE_ID, 'is not a module id'),
    x: z.number().int(),
    y: z.number().int(),
    w: z.number().int(),
    h: z.number().int(),
    grow: z.boolean().default(false),
    pinned: z.boolean().default(false),
    prompt: z.string().max(LIMITS.PROMPT).default(''),
    promptFor: z.string().regex(MODULE_ID, 'is not a module id').nullable().default(null),
    /* Legacy personal: see "The shape of the file". Absent in a file this
       host writes; read only to move it into `view.json`. */
    collapsed: z.boolean().optional(),
    /* `null` means "the height it has" — a hand-written container, or one
       from a file written before wishes existed. Resolved in `fromContainer`;
       the file this host writes always has a number here. */
    wish: z.number().int().nullable().default(null),
    /* What `wish` was called before it existed for open containers: the
       height a container had when it was folded, or null. Accepted so that a
       file written by the host before `wish` still reads, and read as the wish
       when there is no `wish`. Never written — a file this host writes says
       `wish` — and absent rather than defaulted, so the strict schema still
       refuses a file that carries a field this version has never heard of. */
    openH: z.number().int().nullable().optional(),
    /* Legacy personal, like `collapsed`. */
    selected: z.boolean().optional(),
    /* Legacy personal, like `collapsed`. The bounds are the wire's, half by half: a group id is a `FILTER_ID`, a
       string value may be a typed query and so is a `FILTER_TEXT`, and a list
       is a `toggles` group's set of option ids. An empty list is read rather
       than refused — it is a hand-written "nothing switched on", and the
       placement drops it on the way in, since rest is stored as nothing. */
    filters: z
      .record(
        z.string().min(1).max(LIMITS.FILTER_ID),
        z.union([
          z.string().min(1).max(LIMITS.FILTER_TEXT),
          z.array(z.string().min(1).max(LIMITS.FILTER_ID)).max(LIMITS.FILTER_OPTIONS),
        ]),
      )
      .optional(),
    refreshEvery: z.number().max(REFRESH_EVERY_MAX).nullable().default(null),
    /* Which version the container runs — a semver tag — or absent for latest.
       Written only when the container is pinned, so a file with no pins is
       still one an older host (whose schema is strict) can read. A tag that is
       not semver is refused with the file, like any other malformed field. */
    version: z
      .string()
      .max(TAG_MAX)
      .refine(isVersionTag, 'is not a version tag such as v1.2.0')
      .nullable()
      .optional(),
    /* The scope the person picked for this container (protocol 2.29.0):
       SHARED, because it says what the container shows, like the arrangement.
       Written only when it is not the module's default, so a file with no
       picks is still one an older host (whose schema is strict) can read; one
       with a pick is refused by such a host ("field this host does not know
       (scope)"), the break accepted for `connections`. A word that is not a
       scope is refused with the file, like any other malformed field; one the
       module does not list reads as its default where it is used. */
    scope: z.enum(MODULE_SCOPES).nullable().optional(),
  })
  .strict()

const epicSchema = z.string().trim().min(1).max(80).nullable().default(null)
const selectionSchema = z.array(z.string().min(1).max(LIMITS.REF)).max(LIMITS.REFS).default([])
/* Part ids, in the shape `partIdsIn` keeps. Optional in the file: absent is
   the whole epic. */
const partsSchema = z.array(z.string().regex(PART_ID, 'is not a part id')).max(LIMITS.PARTS).default([])

const kehikkoFields = {
  key: z.string().regex(KEY, 'is not a key: lowercase letters, digits and dashes'),
  name: z.string().trim().min(1).max(NAME_MAX),
  containers: z.array(containerSchema).max(64).default([]),
  /* The connections between its modules the person switched off or chose a provider for
     (`src/shared/connections.ts`). SHARED: it says how this kehikko works, like the arrangement, so
     it travels. Written only when the person changed something, so a kehikko on automatic is a file
     an older host still reads; one that carries it is refused by a host before it ("field this
     host does not know (connections)"), the break accepted for `rows`. */
  connections: connectionsSettingSchema.optional(),
}

/* One container per module, said once for both versions of a kehikko. */
function oncePerModule(kehikko: { containers: { module: string }[] }, ctx: z.RefinementCtx): void {
  const seen = new Set<string>()
  for (const container of kehikko.containers) {
    if (seen.has(container.module)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['containers'],
        message: `has two containers for ${container.module}; a module is on a kehikko once`,
      })
    }
    seen.add(container.module)
  }
}

const kehikkoSchema = z.object(kehikkoFields).strict().superRefine(oncePerModule)

/* A kehikko as version 1 wrote it, with an epic and a selection of its own.
   Read for the move to version 2 and never written. */
const kehikkoV1Schema = z
  .object({ ...kehikkoFields, epic: epicSchema, selection: selectionSchema })
  .strict()
  .superRefine(oncePerModule)

/* Two kehikot with one key are two claims to be one kehikko, in either version. */
function keysOnce(file: { kehikot: { key: string }[] }, ctx: z.RefinementCtx): void {
  const seen = new Set<string>()
  for (const kehikko of file.kehikot) {
    if (seen.has(kehikko.key)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['kehikot'],
        message: `two kehikot share the key "${kehikko.key}"; a key is what tells them apart, so give one a new one`,
      })
    }
    seen.add(kehikko.key)
  }
}

export const fileSchema = z
  .object({
    version: z.literal(VERSION),
    /* The rows the containers are counted in; absent is the old 28. */
    rows: rowsSchema,
    /* The columns the containers are counted in; absent is the old 12. */
    cols: colsSchema,
    /* The four legacy personal fields — read, never written. See "The shape
       of the file". Absent is "this file says nothing about it". */
    epic: epicSchema.optional(),
    scope: z.enum(['epic', 'project']).optional(),
    parts: partsSchema.optional(),
    selection: selectionSchema.optional(),
    kehikot: z.array(kehikkoSchema).max(500),
  })
  .strict()
  .superRefine(keysOnce)

export const fileV1Schema = z
  .object({
    version: z.literal(1),
    kehikot: z.array(kehikkoV1Schema).max(500),
  })
  .strict()
  .superRefine(keysOnce)

export type FileKehikko = z.infer<typeof kehikkoSchema>
