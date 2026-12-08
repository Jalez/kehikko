import { LIMITS, trackerBoardSchema, trackerRowSchema, trackerSourceSchema } from 'kehikot-module-protocol'
import { z } from 'zod'

import { BRANCH_PAGES } from './gitlab.ts'

/** A project's reading as it is kept on disk (`tracker-reading.json`): its shape, and the version of it. */

export const VERSION = 1

const storedSource = trackerSourceSchema.omit({ refreshing: true }).extend({
  /** When its last listing that read cleanly started: what a read of only what changed asks from (#318). */
  listedAt: z.string().nullable().optional(),
  /**
   * The newest `updatedAt` any clean listing of it saw, in the TRACKER's clock (#407): a read of only what changed
   * asks from no later than this, so an item made while a read ran is never skipped however far this computer's
   * clock is from the tracker's.
   */
  listedNewest: z.string().nullable().optional(),
  /** When its last WHOLE listing that read cleanly started. */
  wholeAt: z.string().nullable().optional(),
  /** `readsKey` of what that listing read: a change of it makes the next listing whole. */
  readsKey: z.string().optional(),
  /** What its last whole listing could not hold (`Read.note`). */
  note: z.string().max(LIMITS.REASON).optional(),
})
const heldBoardSchema = trackerBoardSchema.extend({
  lists: z.array(z.string()).max(LIMITS.TRACKER_COLUMNS).optional(),
  scope: z.array(z.string()).max(LIMITS.TRACKER_LABELS).optional(),
  open: z.boolean().optional(),
  closed: z.boolean().optional(),
})
const storedBoards = z.object({
  /** `sourceKey` of the source these are the boards of. */
  source: z.string(),
  boards: z.array(heldBoardSchema).max(LIMITS.TRACKER_BOARDS),
  /** Why the boards could not be read, in the sentence a person is told; null when they were. */
  unreadable: z.string().max(LIMITS.REASON).nullable().default(null),
})
export type StoredBoards = z.infer<typeof storedBoards>
/** A source's branch names, for an issue's related branches on a tracker that does not say them (GitLab). */
const storedBranches = z.object({
  /** `sourceKey` of the source these are the branches of. */
  source: z.string(),
  names: z.array(z.string().min(1).max(LIMITS.BRANCH)).max(BRANCH_PAGES * 100),
})
export type StoredBranches = z.infer<typeof storedBranches>
export const fileSchema = z.object({
  version: z.literal(VERSION),
  at: z.string().nullable(),
  /** When the last whole-project read landed, for the schedule. */
  fullAt: z.string().nullable().default(null),
  sources: z.array(storedSource).max(LIMITS.TRACKER_SOURCES),
  rows: z.array(trackerRowSchema).max(LIMITS.TRACKER_ROWS * 2),
  /** Refs modules have asked about, so a whole read reads them again. */
  asked: z.array(z.string().max(LIMITS.REF)).max(LIMITS.TRACKER_ROWS),
  /** Refs somebody asked the detail of, so a read keeps it fresh. */
  detailed: z.array(z.string().max(LIMITS.REF)).max(LIMITS.TRACKER_ROWS),
  /** The same two of what an agent named (`Asker`), read only among the project's own sources. Absent in a file that does not say who named a ref. */
  agentAsked: z.array(z.string().max(LIMITS.REF)).max(LIMITS.TRACKER_ROWS).optional(),
  agentDetailed: z.array(z.string().max(LIMITS.REF)).max(LIMITS.TRACKER_ROWS).optional(),
  /** Identities the tracker said do not exist. */
  notFound: z.array(z.string()).max(LIMITS.TRACKER_ROWS),
  /** Each source's boards, as last read. Absent in a file from before boards: none known. */
  boards: z.array(storedBoards).max(LIMITS.TRACKER_SOURCES).default([]),
  /** Each GitLab source's branch names, as last read (2.19.0). Absent in an older file: none known. */
  branches: z.array(storedBranches).max(LIMITS.TRACKER_SOURCES).default([]),
})
/** The file as it is read. */
export type FileStored = z.infer<typeof fileSchema>
/** The reading as it is held, where whose asking each ref was is known (`loadReading`). */
export type Stored = FileStored & { agentAsked: string[]; agentDetailed: string[] }
