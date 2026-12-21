import { OBJECTIVE_ROUTES } from './agents/objectiveWiring.ts'
import { AGENT_RELOAD_ROUTES, AGENT_RESTART_ROUTES } from './modules/agentReloads.ts'
import { AGENT_ROUTES } from './agents/agentRoutes.ts'
import { AGENT_SETTINGS_ROUTES } from './settings/agentSettings.ts'
import { ANYWAY_ROUTES } from './modules/anyway.ts'
import { ARRANGING_ROUTES } from './page/arranging.ts'
import { CALL_ROUTES } from './answers/callRoutes.ts'
import { CANVAS_ROUTES } from './projects/canvasRoutes.ts'
import { CHECKOUT_ROUTES } from './trackers/checkouts.ts'
import { CONNECT_ROUTES } from './connect/connectRoutes.ts'
import { CARE_ROUTES } from './projects/checkoutCare.ts'
import { DEVELOPMENT_ROUTES } from './modules/developmentRoutes.ts'
import { HEADER_ROUTES } from './page/headers.ts'
import { PRESS_PASS_ROUTES } from './page/pressPasses.ts'
import { HOST_ROUTES } from './page/hostRoutes.ts'
import { INBOX_ROUTES } from './inbox/inboxRoutes.ts'
import { CLEARING_ROUTES } from './inbox/clearing.ts'
import { KEHIKKO_ROUTES } from './projects/kehikkoRoutes.ts'
import { LOG_ROUTES } from './page/logRoutes.ts'
import { MCP_ROUTES } from './mcp/mcpRoutes.ts'
import { MESSAGE_ROUTES } from './messages/messageRoutes.ts'
import { MODULE_ROUTES } from './modules/moduleRoutes.ts'
import { MINE_ROUTES } from './modules/myModules.ts'
import { PERF_ROUTES } from './page/perfRoutes.ts'
import { PERSON_ROUTES } from './settings/personRoutes.ts'
import { NOTICE_ROUTES } from './notices/noticeRoutes.ts'
import { ORCHESTRATOR_ROUTES } from './agents/orchestrator/routes.ts'
import { REFILE_ROUTES } from './agents/refile.ts'
import { VISIT_ROUTES } from './projects/pickerOrder.ts'
import { PROJECT_ROUTES } from './projects/projectRoutes.ts'
import { PUBLIC_TEXT_ROUTES } from './projects/publicTextRoutes.ts'
import { RESTART_MODULE_ROUTES } from './modules/restartModule.ts'
import { RESTART_ROUTES } from './modules/restartRoutes.ts'
import type { RouteTable } from './base/routes.ts'
import { AGENT_VIEW_ROUTES } from './agents/agentViews.ts'
import { SERVER_ASK_ROUTES } from './answers/serverAsk.ts'
import { NEWS_ROUTES } from './page/newsRoute.ts'
import { SERVICE_CALL_ROUTES } from './agents/serviceCallRoutes.ts'
import { SETTINGS_ROUTES } from './settings/settingsRoutes.ts'
import { SKILL_ROUTES } from './agents/skills.ts'
import { SPACE_CHECKOUT_ROUTES } from './projects/spaceCheckout.ts'
import { SPACE_ROUTES } from './projects/spaceRoutes.ts'
import { SPACE_LIFE_ROUTES } from './projects/spaceLifecycle.ts'
import { SPACE_MAP_ROUTES } from './answers/spaceMapRoutes.ts'
import { STEP_RECORD_ROUTES } from './agents/stepRecord.ts'
import { STOP_MODULE_ROUTES } from './modules/stopModule.ts'
import { TRACKER_ROUTES } from './trackers/trackerRoutes.ts'
import { UPDATE_ROUTES } from './modules/updateRoutes.ts'

/**
 * Every desk's route table (`routes.ts`), by name: what each desk matches a request on. `PAGE_ONLY`
 * in `guard.ts` is built from the routes these declare `pageOnly` (and from `ADOPT_ROUTES`, the
 * adopt desk's own list of the paths it takes), so a desk that adds a route says here, on the route,
 * whether only this host's page may write to it.
 */
export const ROUTE_TABLES: Readonly<Record<string, RouteTable>> = {
  OBJECTIVE_ROUTES,
  AGENT_VIEW_ROUTES,
  CONNECT_ROUTES,
  AGENT_RELOAD_ROUTES,
  AGENT_RESTART_ROUTES,
  AGENT_ROUTES,
  REFILE_ROUTES,
  AGENT_SETTINGS_ROUTES,
  ANYWAY_ROUTES,
  ARRANGING_ROUTES,
  CALL_ROUTES,
  CANVAS_ROUTES,
  CARE_ROUTES,
  CHECKOUT_ROUTES,
  CLEARING_ROUTES,
  DEVELOPMENT_ROUTES,
  HEADER_ROUTES,
  PRESS_PASS_ROUTES,
  HOST_ROUTES,
  INBOX_ROUTES,
  KEHIKKO_ROUTES,
  LOG_ROUTES,
  MCP_ROUTES,
  MESSAGE_ROUTES,
  MINE_ROUTES,
  MODULE_ROUTES,
  NOTICE_ROUTES,
  ORCHESTRATOR_ROUTES,
  PERF_ROUTES,
  PERSON_ROUTES,
  PROJECT_ROUTES,
  PUBLIC_TEXT_ROUTES,
  RESTART_MODULE_ROUTES,
  RESTART_ROUTES,
  SERVER_ASK_ROUTES,
  NEWS_ROUTES,
  SERVICE_CALL_ROUTES,
  SETTINGS_ROUTES,
  SKILL_ROUTES,
  SPACE_CHECKOUT_ROUTES,
  SPACE_ROUTES,
  SPACE_LIFE_ROUTES,
  SPACE_MAP_ROUTES,
  STEP_RECORD_ROUTES,
  STOP_MODULE_ROUTES,
  TRACKER_ROUTES,
  UPDATE_ROUTES,
  VISIT_ROUTES,
}
