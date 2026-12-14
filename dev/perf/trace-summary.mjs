#!/usr/bin/env node
/**
 * What a Chrome trace of one switch says the click's time went to: `node dev/perf/trace-summary.mjs <dir>` reads
 * every `trace-*.json` there (from `TRACE=1 BENCH=dev/perf/renders.mjs dev/perf/bee-perf.sh <sha> <dir>`) and
 * writes `trace-summary.md` beside them.
 *
 * The interaction is the longest Event Timing entry with an interaction id in the trace (the click on a space row,
 * the press on a kehikko in the menu): from its input to the next paint. Its time on the page's main thread (the
 * modules' pages share it: they are the same site) is split by kind — scripting, style, layout, paint, garbage
 * collection, the rest — by each event's self time inside that window. The same split is given from the input to
 * the end of the trace (the switch settled), with the layouts per frame, the documents that loaded, and the
 * functions the CPU profile sampled most inside the interaction.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const dir = process.argv[2]
if (!dir) throw new Error('usage: trace-summary.mjs <dir with trace-*.json>')

const KINDS = {
  scripting: /^(EventDispatch|FunctionCall|EvaluateScript|v8\.compile|v8\.compileModule|v8\.callFunction|V8\.Execute|v8\.run|TimerFire|FireAnimationFrame|RunMicrotasks|FireIdleCallback|XHRReadyStateChange|XHRLoad|CompileScript|CompileCode|V8\.ParseFunction|ParseOnBackground|v8\.parseOnBackground|EmbedderCallback|HandlePostMessage|MessagePortMessage)$/,
  style: /^(UpdateLayoutTree|RecalculateStyles|ParseAuthorStyleSheet|ScheduleStyleRecalculation)$/,
  layout: /^(Layout|UpdateLayout|IntersectionObserverController::computeIntersections|ResizeObserverController)$/,
  paint: /^(PrePaint|Paint|PaintImage|Layerize|UpdateLayerTree|CompositeLayers|Commit|DecodeImage|Decode Image|ImageDecodeTask|PaintSetup|Rasterize|UpdateLayer)$/,
  gc: /(GC|gc|Sweep|Mark)/,
  loading: /^(ParseHTML|ResourceReceivedData|ResourceFinish|ResourceReceiveResponse|ResourceSendRequest|CommitLoad|FrameCommittedInBrowser|navigationStart)$/,
}
const kindOf = (name) => Object.keys(KINDS).find((kind) => KINDS[kind].test(name)) ?? 'other'

const ms = (us) => Math.round(us / 100) / 10

function read(path) {
  const raw = JSON.parse(readFileSync(path, 'utf8'))
  return Array.isArray(raw) ? raw : raw.traceEvents
}

function summarize(events) {
  /* Threads and frames. */
  const threadName = new Map()
  for (const one of events) if (one.ph === 'M' && one.name === 'thread_name') threadName.set(`${one.pid}:${one.tid}`, one.args.name)
  const frames = new Map()
  for (const one of events) {
    const data = one.args?.data
    if (one.name === 'TracingStartedInBrowser') for (const frame of data?.frames ?? []) frames.set(frame.frame, frame.url)
    if ((one.name === 'FrameCommittedInBrowser' || one.name === 'CommitLoad') && data?.frame) frames.set(data.frame, data.url ?? frames.get(data.frame))
  }
  const short = (url) => (url ? url.replace(/^https?:\/\/127\.0\.0\.1:/, ':').slice(0, 60) : '?')

  /* The interaction: the longest Event Timing with an interaction id. */
  const timings = events.filter((one) => one.name === 'EventTiming' && one.ph === 'b' && one.args?.data?.interactionId > 0)
  const longest = timings.reduce((best, one) => (best && best.args.data.duration >= one.args.data.duration ? best : one), null)
  if (!longest) return null
  const from = longest.ts
  const to = from + longest.args.data.duration * 1000
  const end = Math.max(...events.filter((one) => one.ts).map((one) => one.ts + (one.dur ?? 0)))

  /* Main threads: every renderer's (the modules' pages are on the page's, being the same site). */
  const mains = new Set([...threadName].filter(([, name]) => name === 'CrRendererMain').map(([key]) => key))
  const spans = []
  const open = new Map()
  for (const one of events) {
    const key = `${one.pid}:${one.tid}`
    if (!mains.has(key)) continue
    if (one.ph === 'X' && one.dur !== undefined) spans.push({ key, name: one.name, ts: one.ts, end: one.ts + one.dur, args: one.args })
    else if (one.ph === 'B') (open.get(key) ?? open.set(key, []).get(key)).push(one)
    else if (one.ph === 'E') {
      const began = open.get(key)?.pop()
      if (began) spans.push({ key, name: began.name, ts: began.ts, end: one.ts, args: { ...began.args, ...one.args } })
    }
  }

  const split = (lo, hi) => {
    const byKind = {}
    const layouts = new Map()
    for (const key of mains) {
      const mine = spans.filter((one) => one.key === key && one.end > lo && one.ts < hi).sort((a, b) => a.ts - b.ts || b.end - a.end)
      const stack = []
      const self = new Map()
      const clip = (one) => Math.max(0, Math.min(one.end, hi) - Math.max(one.ts, lo))
      for (const one of mine) {
        while (stack.length && stack.at(-1).end <= one.ts) stack.pop()
        const parent = stack.at(-1)
        self.set(one, clip(one))
        if (parent) self.set(parent, self.get(parent) - clip(one))
        stack.push(one)
      }
      for (const [one, us] of self) {
        const kind = kindOf(one.name)
        byKind[kind] = (byKind[kind] ?? 0) + us
        if (one.name === 'Layout') {
          const frame = short(frames.get(one.args?.beginData?.frame))
          const was = layouts.get(frame) ?? { count: 0, us: 0 }
          layouts.set(frame, { count: was.count + 1, us: was.us + (one.end - one.ts) })
        }
      }
    }
    return { byKind, layouts }
  }

  /* Documents that loaded after the input: a module's page reloading shows here. */
  const loads = events
    .filter((one) => one.ts >= from && one.name === 'ResourceSendRequest' && /Document/.test(one.args?.data?.resourceType ?? ''))
    .map((one) => short(one.args.data.url))

  /* What the CPU profile sampled inside the interaction, by function (self). */
  const nodes = new Map()
  const samples = new Map()
  let clock = new Map()
  for (const one of events) {
    if (one.name === 'Profile') clock.set(one.id, one.args?.data?.startTime ?? one.ts)
    if (one.name !== 'ProfileChunk') continue
    const profile = one.args?.data?.cpuProfile
    for (const node of profile?.nodes ?? []) nodes.set(`${one.id}:${node.id}`, node.callFrame)
    let at = clock.get(one.id) ?? one.ts
    const deltas = one.args?.data?.timeDeltas ?? []
    ;(profile?.samples ?? []).forEach((id, index) => {
      at += deltas[index] ?? 0
      if (at < from || at > to) return
      const frame = nodes.get(`${one.id}:${id}`)
      if (!frame || /^\((idle|program|garbage collector|root)\)$/.test(frame.functionName)) return
      const name = `${frame.functionName || '(anonymous)'} ${short(frame.url).replace(/\?.*/, '')}:${frame.lineNumber + 1}:${frame.columnNumber + 1}`
      samples.set(name, (samples.get(name) ?? 0) + 1)
    })
    clock.set(one.id, at)
  }

  return {
    type: longest.args.data.type,
    inp: longest.args.data.duration,
    window: split(from, to),
    settled: { ms: ms(end - from), ...split(from, end) },
    loads,
    hot: [...samples].sort((a, b) => b[1] - a[1]).slice(0, 15),
  }
}

const files = readdirSync(dir).filter((name) => /^trace-.*\.json$/.test(name)).sort()
const md = ['# Where a switch\'s click goes (Chrome trace)', '']
const kinds = ['scripting', 'style', 'layout', 'paint', 'gc', 'loading', 'other']
const table = (title, rows) => [
  `| ${title} | ${kinds.join(' | ')} |`,
  `|---|${kinds.map(() => '---:').join('|')}|`,
  ...rows.map(([label, byKind]) => `| ${label} | ${kinds.map((kind) => ms(byKind[kind] ?? 0)).join(' | ')} |`),
]
const all = []
for (const file of files) {
  const said = summarize(read(join(dir, file)))
  if (!said) {
    md.push(`${file}: no interaction in the trace`, '')
    continue
  }
  all.push([file, said])
}
md.push(...table('input → next paint (ms of main thread)', all.map(([file, said]) => [`${file} (${said.type}, ${said.inp} ms)`, said.window.byKind])), '')
md.push(...table('input → settled (ms of main thread)', all.map(([file, said]) => [`${file} (${said.settled.ms} ms)`, said.settled.byKind])), '')
for (const [file, said] of all) {
  md.push(`## ${file}`, '')
  md.push(`Interaction: ${said.type}, ${said.inp} ms to the next paint. Settled ${said.settled.ms} ms after the input.`, '')
  md.push(`Layouts inside the interaction: ${[...said.window.layouts].map(([frame, one]) => `${frame} ×${one.count} (${ms(one.us)} ms)`).join(', ') || 'none'}`, '')
  md.push(`Layouts until settled: ${[...said.settled.layouts].map(([frame, one]) => `${frame} ×${one.count} (${ms(one.us)} ms)`).join(', ') || 'none'}`, '')
  md.push(`Documents loaded after the input: ${said.loads.join(', ') || 'none'}`, '')
  md.push('Sampled most inside the interaction (self, 1 sample ≈ 0.1–1 ms):', '', ...said.hot.map(([name, count]) => `- ${count} ${name}`), '')
}
writeFileSync(join(dir, 'trace-summary.md'), md.join('\n'))
console.log(md.slice(0, 2 + 2 * (all.length + 3)).join('\n'))
