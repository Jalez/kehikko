/**
 * Source scans: what only one place in this host may do — remove a folder, write the agents-start-agents rule, write an
 * agent's MCP configuration, mint a settings pass, write the space links — and what no tool of the door may reach.
 */
import { TOOL_NAMES } from '../../server/mcp/names.ts'
import { ANSWERED_UNDECLARED } from '../../src/shared/grants.ts'
import { type Check, noneMatch, read, sameList, slice, sourcesUnder, withoutComments } from './source.ts'

/** The source of the host's MCP door, by file: every file under `server/mcp/`, so a tool in a file of its own is read too. */
const door = () => sourcesUnder('server/mcp', /\.ts$/)
const server = () => sourcesUnder('server', /\.ts$/)
const matching = (files: readonly string[], pattern: RegExp) => files.filter((file) => pattern.test(withoutComments(read(file))))

export const NO_FOLDER_DELETES: Check = {
  name: 'no host code deletes folders; a worktree goes only by git in finishWorktrees.ts; no door tool reaches checkouts or Reopen',
  replaces: 'checkout-care.test.ts › this host deletes no folder itself / Finish and Reopen are the page’s alone; space-checkout.test.ts › no tool of the host’s door reaches it',
  problems() {
    const out: string[] = []
    /* The folders a person's work is in: removed by nothing here but `git worktree remove`, in finishWorktrees.ts. */
    out.push(...noneMatch(['server/projects/unusedFolders.ts', 'server/projects/checkoutCare.ts', 'server/projects/finishWorktrees.ts'], /\brmSync\b|\brm\(|\brenameSync\b|osascript|\.Trash|unlinkSync|'--force'|'-f'|'-D'/, 'this host removes no folder itself; a worktree goes only by git, in finishWorktrees.ts'))
    out.push(...noneMatch(['server/projects/checkoutCare.ts'], /worktree', 'remove'/, 'a worktree goes only by git, in finishWorktrees.ts'))
    out.push(...noneMatch(['server/git/ownGit.ts', 'server/git/ownCheckout.ts', 'server/git/checkoutPlace.ts', 'server/projects/spaceCheckout.ts', 'server/projects/spaceCheckoutRows.ts', 'server/projects/spaceChanges.ts'], /\brmSync|rmdir|\brm\(|'remove'|'prune'|'--force'|'-f'|\['clean', '-|branch', '-[dD]/, 'making a space’s checkout removes nothing'))
    /* The door reaches finishing only through the deps it is handed (`finishSpace`, `tidyWorktrees`): never the checkout code itself, never Reopen. */
    for (const file of matching(door(), /from '[./]*(?:projects\/(?:checkoutCare|spaceCheckout|spaceCheckoutRows|finishWorktrees|unusedFolders)|git\/(?:ownGit|ownCheckout|checkoutPlace))\.ts'|\baskKeeper\(|\bspaceCheckout\(|\bSpaceCheckouts\b|\/host\/spaces\/(?:checkout|finish|reopen|purge|restore)|\breopen\w*\(/i)) {
      out.push(`${file} reaches the checkout code, a space's page-only route, or Reopen: a door tool must not.`)
    }
    return out
  },
}

export const STARTS_RULE: Check = {
  name: 'only the settings files write the agents-start-agents rule; no door tool starts or limits runs but start_in_space and cancel_start',
  replaces: 'service-calls.test.ts › no agent changes them: the page’s alone, and no tool of the host’s door names them',
  problems() {
    const writers = matching(server(), /writeStarts(?:Most|Rule)|agents-start-agents/).map((file) => file.replace(/^server\//, ''))
    return [
      ...sameList('files under server/ that write the agents-start-agents rule', writers, ['settings/agentSettings.ts', 'settings/startsRule.ts']),
      ...TOOL_NAMES.filter((name) => /(^|_)start|limit/.test(name) && name !== 'start_in_space' && name !== 'cancel_start').map((name) => `The door's ${name} starts or limits runs: only start_in_space and cancel_start may.`),
    ]
  },
}

export const AGENT_CONFIG: Check = {
  name: "nothing writes the agent's MCP configuration but a press on /host/agent",
  replaces: 'host-door.test.ts › agents.ts can only read / only register.ts spawns claude / the server calls a writer from the /host/agent route and from nowhere else',
  problems() {
    const out: string[] = []
    const agents = read('server/agents/agents.ts')
    for (const line of agents.match(/^import .*$/gm) ?? []) if (/writeFileSync|writeFile|appendFile|child_process|spawn|exec/.test(line)) out.push(`server/agents/agents.ts imports something that writes or spawns: ${line}`)
    if (/writeFileSync|child_process|spawn\(/.test(withoutComments(agents))) out.push('server/agents/agents.ts writes or spawns: it only reads.')
    const spawning = server().filter((file) => /spawn\(\s*['"]claude['"]/.test(read(file)))
    out.push(...sameList('files that spawn `claude`', spawning, ['server/agents/register.ts']))
    const desk = read('server/agents/agentRoutes.ts')
    if (!desk.includes("agent: { method: 'POST', path: '/host/agent' }")) out.push("server/agents/agentRoutes.ts no longer declares agent: { method: 'POST', path: '/host/agent' }: point this check at the press.")
    const start = desk.indexOf('    agent: async (request) => {')
    const end = desk.indexOf('\n    },\n', start)
    if (start < 0 || end < start) out.push('server/agents/agentRoutes.ts has no `agent: async (request) => {` handler: point this check at the press.')
    const calls = [...desk.matchAll(/\bawait (connect|disconnect|repoint)\(/g)]
    if (new Set(calls.map((hit) => hit[1])).size !== 3) out.push('connect, disconnect and repoint are not all pressed in /host/agent: point this check at where they moved.')
    for (const hit of calls) if ((hit.index ?? -1) < start || (hit.index ?? -1) > end) out.push(`agentRoutes.ts calls ${hit[1]} on line ${desk.slice(0, hit.index).split('\n').length}, outside the /host/agent route.`)
    /* The writers live in register.ts; only the /host/agent desk takes them from it. */
    const importers = server().filter((file) => /import \{[^}]*\b(?:connect|disconnect|repoint)\b[^}]*\} from '[./]*(?:agents\/)?register\.ts'/.test(read(file)))
    /* And the Settings sync (`agentSync.ts`), which connects a module's door only when the person turned on doing it
       automatically: every connect and repoint there comes after it returns for `!auto`. */
    out.push(...sameList('files that import connect, disconnect or repoint from server/agents/register.ts', importers, ['server/agents/agentRoutes.ts', 'server/agents/agentSync.ts']))
    const sync = withoutComments(read('server/agents/agentSync.ts'))
    const held = sync.indexOf('if (!auto) return')
    const writes = [...sync.matchAll(/\bawait (connect|repoint)\(/g)].map((hit) => hit.index ?? -1)
    if (held < 0 || writes.some((at) => at < held)) out.push("server/agents/agentSync.ts connects or repoints an agent's tools without first returning when the person did not turn on doing it automatically (`if (!auto) return`).")
    const survey = slice(read('server/agents/survey.ts'), 'async function survey(', '\n}\n')
    if (!survey) out.push('server/agents/survey.ts has no `async function survey(`: point this check at the sweep.')
    if (/\b(connect|disconnect|repoint|runClaude)\(/.test(withoutComments(survey))) out.push('The sweep (survey in server/agents/survey.ts) writes the agent’s configuration: only a press does.')
    return out
  },
}

export const ONE_WRITER: Check = {
  name: 'a settings pass is minted only by the page’s route; frame codes are page-only; treeReading never writes; no route writes spaces around the one writer',
  replaces: 'module-settings.test.ts:98, frame-code.test.ts:109, space-links-store.test.ts:295, spaces-one-writer.test.ts:209',
  problems() {
    const out: string[] = []
    /* A settings pass: one mint, in the desk's `set`, reached by one route, the page's alone; never the door. */
    const desk = withoutComments(read('server/modules/moduleSettings.ts'))
    if (desk.match(/passes\.issue\(/g)?.length !== 1) out.push('server/modules/moduleSettings.ts mints a settings pass other than once, in `set`.')
    const serverTs = withoutComments(read('server/server.ts'))
    if (serverTs.includes('settingsPasses.issue') || serverTs.includes('moduleSettings.set(')) out.push('server/server.ts mints a settings pass or changes a setting itself.')
    const routes = withoutComments(read('server/settings/settingsRoutes.ts'))
    if (routes.match(/moduleSettings\.set\(/g)?.length !== 1) out.push('server/settings/settingsRoutes.ts changes a module setting other than once.')
    const route = routes.indexOf('url.pathname === SETTINGS_ROUTES.settingsSet.path')
    const at = routes.indexOf('moduleSettings.set(')
    if (route < 0 || at < route || at - route > 400) out.push('moduleSettings.set( is not inside the /host/module-settings/set branch of settingsRoutes.ts.')
    for (const file of matching(door(), /moduleSettings\.set\b|passes\.issue\(/)) out.push(`${file}: the door changes a module setting or mints a pass.`)
    /* A frame code is asked by the page alone, never handed out with a module's presence. */
    if (slice(read('server/server.ts'), 'function addressed<', '\n}\n').includes('frameCode')) out.push('addressed() in server/server.ts hands a frame code out with a module: it is asked at the page-only /host/frame-code.')
    /* The space links: named by its store and the flat-file reader; written by the one store's edits; the reader writes nothing. */
    const sources = [...sourcesUnder('server', /\.(ts|tsx|mjs|js)$/), ...sourcesUnder('src', /\.(ts|tsx|mjs|js)$/)]
    const naming = sources.filter((file) => /['"`]space-links\.json['"`]|\bSPACE_LINKS_FILE\b(?!\s*=)/.test(withoutComments(read(file))))
    out.push(...sameList('files that name space-links.json', naming, ['server/base/treeReading.ts', 'server/projects/spaceLinks.ts']))
    if (/\b(writeFile|rename|unlink|rm)(Sync)?\(/.test(withoutComments(read('server/base/treeReading.ts')))) out.push('server/base/treeReading.ts writes: it only reads.')
    const writing = sources.filter((file) => /\beditSpaceLinks\(|\bfollowSpaceLinks\(/.test(read(file)))
    out.push(...sameList('files that edit the space links', writing, ['server/agents/orchestrator/takeBackLink.ts', 'server/answers/spaceMap.ts', 'server/projects/followSpaces.ts', 'server/projects/spaceLinks.ts']))
    const routesOf = read('server/projects/spaceRoutes.ts')
    const table = routesOf.slice(routesOf.indexOf('export const SPACE_ROUTES'), routesOf.indexOf('satisfies RouteTable'))
    const declared = [...table.matchAll(/method: '(\w+)', path: '([^']+)'/g)].map((hit) => `${hit[1]} ${hit[2]}`)
    out.push(...sameList('the routes of SPACE_ROUTES (one write of the spaces)', declared, ['GET /host/epics', 'POST /host/spaces', 'GET /host/dispositions']))
    return out
  },
}

export const GRANTS: Check = {
  name: 'ANSWERED_UNDECLARED is empty',
  replaces: 'grants.test.ts › no method is answered undeclared today',
  problems: () => (ANSWERED_UNDECLARED.size ? [`ANSWERED_UNDECLARED answers ${[...ANSWERED_UNDECLARED].join(', ')} to modules that did not declare them. Fix the module's manifest instead, and empty the list.`] : []),
}
