import { resolve } from 'node:path'

import { installTimerBooks } from './timerBooks.ts'

/* Imported first by `server.ts`, so every interval the host makes, at its start included, is listed for a recording (`timerBooks.ts`). */
installTimerBooks(resolve(import.meta.dir, '../..'))
