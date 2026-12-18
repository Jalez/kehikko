import { CircleHelp } from 'lucide-react'
import { introTitle } from '@/host/moduleIntro.ts'
import { IconButton } from './IconButton.tsx'

/**
 * The "?" beside a module in the modules list: opens its introduction (protocol 2.57.0) in the app's
 * introduction dialog — or its "How to use" there when it has none (`ModuleIntro.tsx`).
 */
export function IntroButton({ name, onIntro }: { name: string; onIntro(): void }) {
  return (
    <IconButton
      label={introTitle(name)}
      about={`what ${name} is for, and how to start`}
      side="left"
      data-module-help-button=""
      className="text-muted-foreground hover:text-foreground size-6 shrink-0"
      onClick={onIntro}
    >
      <CircleHelp className="size-3.5" aria-hidden />
    </IconButton>
  )
}
