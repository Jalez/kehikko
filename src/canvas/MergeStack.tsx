import { GitPullRequest } from 'lucide-react'
import { IconButton } from './IconButton.tsx'
import { useState } from 'react'
import { lazyWindow, windowSaid } from './lazyPage.tsx'

const MergeStackDialog = lazyWindow(() => import('./Windows.ts').then((module) => module.MergeStackDialog), windowSaid('Merge readiness'))

export interface MergeStackProps {
  project: number
  uid: string
  space: readonly string[]
  kehikko: string
}

export function MergeStack(props: MergeStackProps) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <IconButton label="Merge readiness" className="size-6" onClick={() => setOpen(true)}>
        <GitPullRequest aria-hidden className="size-3.5" />
      </IconButton>
      <MergeStackDialog {...props} open={open} onOpenChange={setOpen} />
    </>
  )
}
