import type { FeedbackDialogProps } from './feedbackProps.ts'
import { lazyWindow, windowSaid } from './lazyPage.tsx'

export type { FeedbackState } from './feedbackProps.ts'

const WriteFeedback = lazyWindow(
  () => import('./Windows.ts').then(windows => windows.WriteFeedback),
  windowSaid('Feedback'),
)

export function FeedbackDialog(props: FeedbackDialogProps) {
  return <WriteFeedback {...props} open={props.feedback.writing} onOpenChange={props.feedback.write} />
}
