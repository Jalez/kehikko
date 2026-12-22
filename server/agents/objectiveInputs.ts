import type { ChecklistEvaluation, SessionAt, TrackerRow } from 'kehikot-module-protocol'
import type { Goal, Job } from './objectiveEvidence.ts'

export type StackRun = {
  id?: number
  queued?: boolean
  active?: boolean
  stopped?: boolean
  since?: number
  agent?: string
  session?: string
  pending?: boolean
}

export interface StackInputs {
  run?(owner: string[], space: string[], since: number): StackRun
  follow?(spaces: string[][], state: 'paused' | 'active' | 'stopped'): void
  coordinator?(owner: string[]): { module: string; session: string } | null
  report?(to: SessionAt, space: string[], since: number, run: StackRun): number | undefined
}
export interface Inputs extends StackInputs {
  ready(): Promise<void>
  rows(): readonly TrackerRow[]
  owners(): Map<string, string[]>
  evaluate(goal: Goal, row: TrackerRow): Promise<ChecklistEvaluation | null>
  sessions(): Promise<SessionAt[]>
  capacity(owner: string[]): number
  now(): number
  started: number
  refresh(refs: string[]): void
  shown(to: SessionAt, id: number): boolean
  send(to: SessionAt, owner: string[], body: string): number | null
  notify(to: SessionAt): void
  changed(): void
}
type Assignment = { job: Job; to: SessionAt; body: string }
export type Batch = { assignments: Assignment[]; sessions?: SessionAt[]; wakes: SessionAt[] }
