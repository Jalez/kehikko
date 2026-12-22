export type StackControl =
  { action: 'start'; module: string; kehikko: string; space: string[]; steps: string[][] } | { action: 'pause' | 'resume' | 'stop' }
export interface StackView {
  state: 'off' | 'active' | 'paused' | 'met'
  space?: string[]
  steps: { space: string[]; ref?: string; reason: string }[]
}

export interface MergeStackProps {
  project: number
  uid: string
  space: readonly string[]
  kehikko: string
}
