import '@/index.css'

import { createRoot } from 'react-dom/client'

import { Canvases } from '@/canvas/Canvases.tsx'
import { AgentsSection, PrimaryAgentDialog } from '@/canvas/KehikkoSettings.tsx'
import { TooltipProvider } from '@/components/ui/tooltip.tsx'
import type { AgentChoice, KehikkoSettingsAnswer } from '@/shared/kehikkoSettings.ts'

/*
 * Where a person chooses a kehikko's primary agent (#632), drawn alone for the screenshot workflow
 * (`dev/visual/primary-agent.shots.mjs`, `.github/workflows/visual.yml`): `?state=menu|zero|choose|question`, and
 * `&theme=light` for the light theme.
 *
 *  - `menu`: the kehikko menu in the header, opened: the open kehikko's row with its gear always shown (no separate
 *    "kehikko settings…" item; it only opened that same gear's settings).
 *  - `zero`: Kehikko settings › Agents with no agent module on the kehikko.
 *  - `choose`: Kehikko settings › Agents with three and none primary.
 *  - `question`: the question that asks by itself (`PrimaryAgentDialog`).
 *
 * Nothing is fetched: what the host would answer is given, and a press answers nothing.
 */

const state = new URLSearchParams(location.search).get('state') ?? 'menu'
window.fetch = (async () => new Response('{}', { headers: { 'content-type': 'application/json' } })) as typeof fetch

const three: AgentChoice[] = [
  { id: 'stand.one', name: 'One', icon: null },
  { id: 'stand.two', name: 'Two', icon: null },
  { id: 'stand.three', name: 'Three', icon: null },
]
const answer = (agents: AgentChoice[]): KehikkoSettingsAnswer => ({ settings: { primary: null, later: [] }, agents, primary: null, due: agents.length >= 2, agent: null })
const canvas = (id: number, name: string, placed: number) => ({ id, key: `k${id}`, name, project: 1, placements: Array.from({ length: placed }, (_, at) => ({ i: `m${at}` })) }) as never

const shown =
  state === 'menu' ? (
    <div className="flex h-8 items-center border-b px-2" data-shot-bar>
      <Canvases canvases={[canvas(1, 'Journey', 1), canvas(2, 'Review', 4), canvas(3, 'Writing', 2)]} open={canvas(1, 'Journey', 1)} onOpen={() => {}} onCreate={() => {}} onDelete={() => {}} onSettings={() => {}} />
    </div>
  ) : state === 'question' ? (
    <PrimaryAgentDialog open kehikkoName="Journey" agents={three} onConfirm={() => {}} onLater={() => {}} />
  ) : (
    <AgentsSection answer={answer(state === 'zero' ? [] : three)} trouble={null} onChoose={async () => {}} />
  )

createRoot(document.getElementById('root')!).render(
  <TooltipProvider>
    <div className="bg-background text-foreground min-h-screen w-full min-w-0 p-3" data-shot-page>
      {shown}
    </div>
  </TooltipProvider>,
)
