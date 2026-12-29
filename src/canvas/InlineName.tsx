import type { ComponentProps, KeyboardEvent } from 'react'
import { Input } from '@/components/ui/input.tsx'

export function formKeys(onEnter: () => void, onEscape: () => void) {
  return (event: KeyboardEvent<HTMLElement>) => {
    event.stopPropagation()
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter') {
      event.preventDefault()
      onEnter()
    }
    if (event.key === 'Escape') onEscape()
  }
}

export function InlineName({ onEnter, onEscape, ...props }: ComponentProps<typeof Input> & {
  onEnter(): void
  onEscape(): void
}) {
  return <Input autoFocus onKeyDown={formKeys(onEnter, onEscape)} {...props} />
}
