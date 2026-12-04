/**
 * "Map and flows", a project's setting (protocol 2.121.0), where the rest of the host reaches it. It is kept in the
 * project's own settings file beside the base branch, whose reader and writer it shares (`server/git/baseBranch.ts`):
 * one file, one discipline (keys it does not know kept, a file that will not read never written over).
 */
export { MAP_AND_FLOWS_KEY, MAP_AND_FLOWS_OFF, mapAndFlowsOn, setMapAndFlows } from '../git/baseBranch.ts'
