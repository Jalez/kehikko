import { useState } from 'react'
import { Button } from '@/components/ui/button.tsx'
import { Dialog } from '@/components/ui/dialog.tsx'
import { ModalBody, ModalContent, ModalFooter, ModalHeader } from '@/components/ui/modal.tsx'
import { Input } from '@/components/ui/input.tsx'
import { Textarea } from '@/components/ui/textarea.tsx'
import { useExtras, FeedbackExtras } from './FeedbackExtras.tsx'
import { sendFeedback } from '@/host/feedback.ts'
import type { FeedbackDialogProps } from './feedbackProps.ts'
import type { WindowProps } from './lazyPage.tsx'

function useFeedbackForm({ feedback, module, kehikko, space, frame, open, onOpenChange }: FeedbackDialogProps & WindowProps) {
  const repo = feedback.listing?.repo ?? null
  const onSent = feedback.sent
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [sending, setSending] = useState(false)
  const [trouble, setTrouble] = useState<string | null>(null)
  /* Diagnostics and a screenshot: a module's feedback only, both off until ticked. */
  const extras = useExtras(module, open && module !== 'host' && !feedback.nowhere, frame, onOpenChange)

  const send = async () => {
    if (!title.trim() || sending || feedback.nowhere) return
    const diagnostics = extras.diagnostics()
    if (!diagnostics.ok) {
      setTrouble(diagnostics.why)
      return
    }
    setSending(true)
    setTrouble(null)
    try {
      const item = await sendFeedback({ module, title, body, kehikko, space, ...(diagnostics.lines ? { diagnostics: diagnostics.lines } : {}) })
      await extras.handOver(item.url)
      setTitle('')
      setBody('')
      extras.reset()
      onSent()
      onOpenChange(false)
    } catch (error) {
      setTrouble((error as Error).message)
    } finally {
      setSending(false)
    }
  }

  return { open, onOpenChange, repo, title, setTitle, body, setBody, sending, trouble, extras, send }
}

/**
 * A new issue, written in the host's own modal.
 *
 * A refusal keeps the dialog and what was typed in it, with the server's
 * sentence; only a send that landed closes it.
 */
export function WriteFeedback(props: FeedbackDialogProps & WindowProps) {
  const { feedback, name } = props
  const { open, onOpenChange, repo, title, setTitle, body, setBody, sending, trouble, extras, send } = useFeedbackForm(props)

  return (
    <Dialog open={open} onOpenChange={(next) => !sending && onOpenChange(next)}>
      <ModalContent className="sm:max-w-lg">
        <ModalHeader
          title={<>Feedback on {name}</>}
          titleClassName="text-base"
          description={
            /* No repository is known: say so, and what the person can do, instead of promising one. */
            feedback.nowhere ? (
              <span data-testid="feedback-nowhere">{feedback.line}</span>
            ) : (
              <>
                This will be posted as a GitHub issue in{' '}
              {repo ? <span className="font-mono">{repo}</span> : "this module's repository"} under your account, with a
              line saying which module version, kehikko and space it came from.
              </>
            )
          }
          descriptionClassName="text-sm leading-relaxed"
        />
        <ModalBody>

        <Input
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          aria-label="title"
          placeholder="Title"
          maxLength={200}
          disabled={sending}
          autoFocus
          onKeyDown={(event) => {
            if (event.key === 'Enter') void send()
          }}
        />
        <Textarea
          value={body}
          onChange={(event) => setBody(event.target.value)}
          aria-label="description"
          placeholder="What happened, or what you would like"
          maxLength={20_000}
          disabled={sending}
          className="max-h-[50vh] min-h-32"
        />

        {extras.shown ? <FeedbackExtras extras={extras} disabled={sending} /> : null}

        {trouble ? <p className="text-destructive text-xs">{trouble}</p> : null}

        </ModalBody>
        <ModalFooter>
          <Button variant="ghost" size="sm" disabled={sending} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button size="sm" disabled={sending || !title.trim() || feedback.nowhere || extras.busy} onClick={() => void send()}>
            {sending ? 'Sending…' : 'Send feedback'}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Dialog>
  )
}
