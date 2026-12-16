/* First, before any module of the page can call `fetch`: every write to the host carries the page's nonce. */
import './host/launchSession.ts'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

/* react-grid-layout's own behaviour lives in these two stylesheets. What they
   look like on a black canvas is in `index.css`, after them, so that the
   overrides win without `!important`. */
import 'react-grid-layout/css/styles.css'
import 'react-resizable/css/styles.css'
import './index.css'

import { App } from './App.tsx'
import { announce } from './host/theme.ts'
import { tellStartup } from './host/startupReport.ts'
import { capturePage, decide } from './host/pageLog.ts'
import { addressOnly } from './shared/logLine.ts'
import { keepFocus } from './host/focusKeep.ts'
import { guardSelection } from './host/gestures.ts'

/* A selection starts only in reading text, stays in its block, and Escape takes it away: nothing is painted over the kehikko. */
guardSelection(window)

/* The page's console warnings and errors and its decisions, to the host's page log (`host/pageLog.ts`). */
capturePage()
decide('page', `page loaded at ${addressOnly(location.href)}`)

/* The page's steps of a start, for the host's startup timeline (`host/startupReport.ts`). */
tellStartup('page script')

/* Tell the desktop shell, if this page is inside one, what the blocking script
   in `index.html` decided the theme was. The shell keeps a copy so it can paint
   its window and its waiting room in the right colour on the next cold start —
   before any of this exists to be asked. `host/theme.ts` has why it cannot just
   read the cookie (different origin) and why this is a report rather than a
   second decision.

   Here rather than in a `useEffect` because it is not React's business and has
   nothing to do with rendering, and outside `apply()` because `apply()` only
   runs when somebody presses the toggle: a preference changed in a browser tab
   would otherwise be stale in the shell for a launch. In a browser this does
   nothing at all, silently. */
announce()

/* Focus never comes to rest on the body after a press (`focus-not-lost`, `host/focusKeep.ts`). */
keepFocus(document)

const root = document.getElementById('root')
if (!root) throw new Error('the page has no root to mount on')

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
/* The frame after the first one React drew: what was painted first. */
requestAnimationFrame(() => requestAnimationFrame(() => tellStartup('page first paint')))
