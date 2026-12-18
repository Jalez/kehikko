/**
 * `bun run check:security`: the host's security guards that are not behaviour — what its own source must and must not
 * do. Behaviour (a request refused, a module held) is a scenario in `behaviour/features/`; this is the build-time half:
 *
 *  - the door's orchestrator guard runs in `call()` before any tool (and classifies every tool, asserted at load);
 *  - PAGE_ONLY and the route tables agree, and the page-only paths are the ones listed;
 *  - no host code removes a folder, and no door tool reaches the checkout code or Reopen;
 *  - one writer each: the agents-start-agents rule, the agent's MCP configuration, a settings pass, the space links;
 *  - the shipped skills pre-approve only reading;
 *  - folders are made under a project only by makeUnderRoot;
 *  - no method is answered to a module that did not declare it.
 *
 * Each check names the deleted test it replaced (Jalez/kehikko #1092). Run by `bun run verify` (its `security` step).
 */
import { PROJECT_FOLDERS } from './security/folders.ts'
import { ORCHESTRATOR_GUARD, ROUTE_TABLES_AGREE } from './security/routes.ts'
import { AGENT_CONFIG, GRANTS, NO_FOLDER_DELETES, ONE_WRITER, STARTS_RULE } from './security/scans.ts'
import { SHIPPED_SKILLS } from './security/skills.ts'
import type { Check } from './security/source.ts'

const CHECKS: readonly Check[] = [ORCHESTRATOR_GUARD, ROUTE_TABLES_AGREE, NO_FOLDER_DELETES, STARTS_RULE, AGENT_CONFIG, ONE_WRITER, SHIPPED_SKILLS, PROJECT_FOLDERS, GRANTS]

let failed = 0
for (const check of CHECKS) {
  const problems = check.problems()
  if (!problems.length) {
    console.log(`ok    ${check.name}`)
    continue
  }
  failed += 1
  console.error(`FAIL  ${check.name}  (replaces ${check.replaces})`)
  for (const one of problems) console.error(process.env.CI === 'true' ? `::error::${one}` : `      ${one}`)
}
console.log(failed ? `security: ${failed} of ${CHECKS.length} checks failed.` : `security: ${CHECKS.length} checks hold.`)
process.exit(failed ? 1 : 0)
