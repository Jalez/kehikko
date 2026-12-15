import { perfRecorder, type PerfState } from '../../base/perfRecorder.ts'
import { doorTool } from '../tool.ts'

/** What an agent may ask for: shorter than the page's two minutes, so a client's own wait on a tool call holds it. */
export const AGENT_RECORD_S = 45
const AGENT_RECORD_S_MOST = 120

/** The state a window ended in, said to an agent: the folder and the summary, or why there is none. */
export function recordedSaid(state: PerfState): { text: string; failed: boolean } {
  if (state.state === 'saved') return { text: `Saved in ${state.dir}${state.stoppedEarly ? ' (stopped early)' : ''}.\n\n${state.summary}`, failed: false }
  if (state.state === 'failed') return { text: state.why, failed: true }
  return { text: `The recording is ${state.state}; nothing was saved yet.`, failed: true }
}

export const recordPerformance = doorTool({
  name: 'record_performance',
  schema: {
    description:
      'Record how Kehikot’s host spends its time, for a report of slowness: a CPU profile of the host for a window '
      + '(seconds, 10 to 120, default 45), with every stall of its event loop over 100 ms, per-route timings, calls to '
      + 'and from modules, watcher events, memory and the open projects’ size, and the CPU of each module process — a module run '
      + 'as a Worker in the shared module host is a row under it, with its own thread’s CPU, heap and how busy its loop was. Saved as a folder in Kehikot’s logs '
      + 'folder; the answer is the folder’s path and the summary: the top functions by self and total time, the stalls '
      + 'with what ran during each, and the tables. No file contents, issue titles, message text or names of spaces '
      + 'are recorded. It only starts a recording and waits for it: it changes nothing, and while a recording runs '
      + '(the person’s or another agent’s) it waits for that one and answers with it. A client that gives a tool call '
      + 'less time than the window stops waiting; the recording is still saved.',
    annotations: { title: 'Record performance', readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        seconds: { type: 'number', description: `How long to record, 10 to ${AGENT_RECORD_S_MOST}. Default ${AGENT_RECORD_S}.` },
      },
      required: [],
    },
  },
  /* About this machine, so it names no kehikko. */
  run: async (_call, args) => {
    const asked = typeof args.seconds === 'number' && Number.isFinite(args.seconds) ? args.seconds : AGENT_RECORD_S
    const seconds = Math.min(AGENT_RECORD_S_MOST, Math.max(10, asked))
    const started = await perfRecorder.start(seconds * 1000, 'an agent')
    /* One already running is joined, not refused: its result is the answer. */
    if (!started.ok && started.state.state !== 'recording' && started.state.state !== 'saving') return { text: started.why, failed: true }
    return recordedSaid(await perfRecorder.finished())
  },
})
