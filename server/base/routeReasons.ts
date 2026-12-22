/**
 * Why this host is asked what it is asked, by route (`traffic.ts` names a row of `in` with it). Kept
 * apart from the traffic record because the vocabulary grows with every route and the record does not.
 */

/**
 * What a received request is about, by route: the reason a row of `in` gets when nothing more exact
 * is known. A fixed vocabulary, read through `routeReason`: a route under one of these (`/host/canvases/3`
 * under `/host/canvases`) is about the same thing. Every route `server/` answers has one
 * (`dev/check-route-reasons.ts`, in verify); a route not here is "no reason given".
 */
export const ROUTE_REASONS: Readonly<Record<string, string>> = {
  '/host/call': 'a module asks',
  '/host/watch': 'the page waits for news',
  '/host/news': 'a module’s server follows news',
  '/host/news/feeds': 'how the modules’ news feeds stand',
  '/host/modules': 'the page reads the modules',
  '/host/frame-code': 'the page asks a fresh code to open a module’s frame with',
  '/host/session': 'the page asks the nonce for its writes',
  '/host/module-addresses': 'the page reads whether modules have stable addresses',
  '/host/module-addresses/check': 'the page says whether a frame address reached this host',
  '/host/quiet': 'the page asks whether modules are quiet',
  '/host/canvases': 'the page reads or saves the kehikot',
  '/host/connections': 'the person switches how a kehikko’s modules affect each other',
  '/host/connect/apps': 'the person’s connected apps',
  '/host/connect/routes': 'where a connected app’s events go',
  '/connect/v1': 'a connected app delivers what it relays',
  '/host/subject': 'the page says which space is open',
  '/host/spaces': 'the page edits the project’s spaces',
  '/host/layouts': 'the page’s suggested layouts',
  '/host/kehikko-skills': 'the person’s skills for a kehikko',
  '/host/kehikot/elsewhere': 'the page reads other projects’ kehikot',
  '/host/kehikot/copy': 'the page makes a kehikko from another project’s',
  '/host/kehikko-settings': 'a kehikko’s own settings',
  '/host/space-kehikot': 'the kehikko each space uses',
  '/host/instance-view': 'how a module’s container is set up in a space',
  '/host/projects': 'the page reads the projects',
  '/host/projects/followed': 'the page reads the projects',
  '/host/projects/locate': 'a person locates a project',
  '/host/folders': 'a person picks a folder',
  '/host/base-branch': 'a project’s base branch',
  '/host/agent-views': 'the page reads which agents’ conversations it can show',
  '/host/step-record': 'the page reads a step’s record',
  '/host/orchestrator': 'the page reads the spaces that run their sub-spaces',
  '/host/sessions/movable': 'the page reads which sessions the person may move to another space',
  '/host/sessions/move': 'the person moves a session to another space',
  '/host/orchestrator/settings': 'the person sets the limits for spaces that run their sub-spaces',
  '/host/orchestrator/switch': 'the person switches a space’s running of its sub-spaces',
  '/host/orchestrator/stop': 'the person stops a space’s running of its sub-spaces',
  '/host/orchestrator/start': 'the person starts a space’s running of its sub-spaces',
  '/host/orchestrator/take-back': 'the person takes back an act of a space’s conversation',
  '/host/epics': 'the page reads the epics',
  '/host/checkouts': 'the page reads the spaces’ git checkouts',
  '/host/tracker': 'the page reads the tracker reading',
  '/host/tracker/refresh': 'tracker refresh asked',
  '/host/trackers': 'a project’s tracker sources',
  '/host/dispositions': 'the page reads why refs closed',
  '/host/updates': 'update check',
  '/host/steps': 'install and update progress',
  '/host/steps/cancel': 'install and update progress',
  '/host/module-release': 'a module’s release details',
  '/host/release-notes': 'release notes',
  '/host/releases': 'release list',
  '/host/official': 'the official module list',
  '/host/official/install': 'a person installs a module',
  '/host/official/propose': 'a person proposes a module',
  '/host/mine': 'my modules',
  '/host/development': 'where the official modules run from (Kehikko development)',
  '/host/unused-folders': 'a person clears the folders Kehikot no longer uses',
  '/host/feedback': 'a person sends feedback',
  '/host/feedback/diagnostics': 'a person looks at the diagnostics they may add to feedback',
  '/host/is-project': 'a module asks whether a folder is a project',
  '/host/project-named': 'a module asks for a project by its name or id',
  '/host/public-text': 'an agent module checks a text before it is posted',
  '/host/place': 'a session’s place',
  '/host/settings-pass': 'a module checks a settings pass',
  '/host/agent-setup/carried': 'an agent module carries over the agent setup choice',
  '/host/server-ask': 'a module’s server asks',
  '/host/headers': 'the page reports a module’s header',
  '/host/agent-reload': 'whether agents may reload a module’s page',
  '/host/agent-restart': 'whether agents may restart a module',
  '/host/agent-restarts': 'the marks of agents’ restarts on containers',
  '/host/arranging': 'the page says the person is arranging a kehikko',
  '/host/pressed': 'the page reports a press',
  /* Minted on the page's own press, vouched for any program that asks (`page/pressPasses.ts`, protocol 2.170.0). */
  '/host/merge-stack': 'the person’s ordered merge readiness objective',
  '/host/objective': 'the person’s checklist maintenance in this space',
  '/host/press-pass': 'a pass for the person’s own press',
  '/host/open': 'the page says what it has open',
  '/host/start': 'start a module',
  '/host/restart': 'restart a module',
  '/host/restart-anyway': 'restart a module',
  '/host/restart-module': 'restart a module',
  '/host/stop-module': 'stop a module',
  '/host/uninstall': 'uninstall a module',
  '/host/agent': 'an agent’s place',
  '/host/inbox/report': 'the page reports a module’s Inbox items',
  '/host/inbox/notice': 'the page reports a module’s notice',
  '/host/inbox/act': 'a person acts on the Inbox',
  '/host/inbox/log': 'the page reads the Inbox',
  '/host/inbox/migrate': 'the page reads the Inbox',
  '/host/inbox': 'the page reads the Inbox',
  '/host/messages': 'the page reads the messages between agents',
  '/host/messages/clear': 'a person clears the messages between agents',
  '/host/notices': 'the page reads a project’s notice board',
  '/host/notices/act': 'a person keeps, declines or ends a notice',
  '/host/notices/reply': 'a person replies to a notice’s author',
  '/host/notices/use': 'a person turns a module’s notices off or on',
  '/host/notices/write': 'a person writes a notice',
  '/host/health': 'is Kehikot up',
  '/host/hello': 'is Kehikot here',
  '/host/startup': 'when each step of this start happened',
  '/host/log': 'the page’s log lines, batched',
  '/host/logs': 'the last lines of a log',
  '/host/logs/open': 'the person opens the logs folder',
  '/host/diagnostics': 'the person copies recent diagnostics',
  '/host/perf': 'the person records performance',
  '/host/tools': 'a module’s tools',
  '/host/skills': 'a module’s skills',
  '/host/versions': 'a module’s versions',
  '/host/whats-new/mentions': 'what’s new: are you mentioned',
  '/host/whats-new': 'what’s new',
  '/host/onboarding': 'the introduction and the tour',
  '/host/module-intro': 'a module\'s introduction, read without running it',
  '/host/pinned-places': 'the person’s pinned places',
  '/host/settings': 'settings',
  '/host/service-calls/offer': 'a module asks to have something started',
  '/host/service-calls/start': 'the person starts an agent for a module',
  '/host/service-calls/drafts': 'the conversations preparing a module’s draft',
  '/host/server-pass': 'a module checks that Kehikot called it',
  '/host/visits': 'when places were last visited',
  '/host/module-settings': 'a module’s settings',
  '/host/storage': 'the storage overview',
  '/host/storage/before': 'removing what is left from before the move to the tree',
  '/mcp': 'an agent asks Kehikot',
}

/** What the page's own files are fetched for, when this host serves them (the desktop app's). */
export const PAGE_FILES_REASON = 'the page loads Kehikot'

/**
 * The reason for a request to `pathname`: its route's, else the route it is under, else — for
 * anything outside `/host/` and `/mcp` — the page's own files. Null for an unknown `/host/` path.
 */
export function routeReason(pathname: string): string | null {
  const exact = ROUTE_REASONS[pathname]
  if (exact) return exact
  for (let at = pathname.lastIndexOf('/'); at > 0; at = pathname.lastIndexOf('/', at - 1)) {
    const under = ROUTE_REASONS[pathname.slice(0, at)]
    if (under) return under
  }
  if (pathname === '/host' || pathname.startsWith('/host/') || pathname === '/mcp' || pathname.startsWith('/mcp/')) return null
  return PAGE_FILES_REASON
}
