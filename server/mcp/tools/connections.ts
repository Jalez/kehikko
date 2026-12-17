import type { RouteRow } from '../../../src/shared/connect.ts'
import { CONNECT_ENV } from '../../connect/connectApp.ts'
import { pathSaid, type RouteEdit } from '../../connect/routing.ts'
import type { Answer, Door } from '../door.ts'
import { doorTool } from '../tool.ts'

/**
 * Connected apps at the door (`docs/kehikot-connector.md` §3): what each sends and where it goes, and one edit of a
 * route through the writer the page uses (`editRoutes`), and an app connected with its key written to its env file
 * (`connectApp`). No answer here holds a key or its fingerprint; a new key and a revoke are the person's.
 */

const none: Answer = { text: 'This host has no connected apps to answer about.', failed: true }

const routeSaid = ({ route }: Pick<RouteRow, 'route'>): string =>
  !route ? 'no route (the target it names, else the Inbox, not placed)'
    : `${route.spaces.length ? `${route.spaces.join(', ')} → ${route.to.join(' and ')}` : 'no space (the target it names, else the Inbox, not placed)'}${route.start ? ', starts a conversation when nobody is there' : ''}`

function readAt(door: Door): Answer {
  if (!door.connections) return none
  const apps = door.connections.list()
  if (!apps.length) return { text: 'No app is connected.', failed: false }
  const text = apps.map((app) =>
    [
      `${app.id} — ${app.name}${app.said && app.said !== app.name ? ` (calls itself “${app.said}”)` : ''}: delivers to ${app.projects.join(', ') || 'no project'}; ${app.events} events, last ${app.lastAt ? new Date(app.lastAt).toISOString() : 'never'}.`,
      ...app.rows.map((row) => `- ${row.kind} (${row.said}): ${routeSaid(row)}`),
    ].join('\n'),
  )
  return { text: text.join('\n\n'), failed: false }
}

export const readConnections = doorTool({
  name: 'read_connections',
  schema: {
    description: 'The person’s connected apps: the kinds each sends, how many and when last, and where each goes. Never a key.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { title: 'Read the connected apps', readOnlyHint: true, openWorldHint: false },
  },
  run: ({ door }) => readAt(door),
})

export const setConnectionRoute = doorTool({
  name: 'set_connection_route',
  schema: {
    description:
      'Set where one kind of a connected app’s events goes, from its next event. One kind per call; what is left out stays. A new key and a revoke are the person’s.',
    inputSchema: {
      type: 'object',
      properties: {
        app: { type: 'string', description: 'Its id, from read_connections.' },
        kind: { type: 'string', description: 'A kind it sends, or * for its other kinds.' },
        spaces: { type: ['array', 'null'], items: { type: 'string' }, description: 'Spaces of the app’s project, as shop/checkout (/ is Root). []: the event’s own target, else the Inbox. null: no route.' },
        to: { type: 'array', items: { type: 'string', enum: ['inbox', 'agents'] } },
        start: { type: 'boolean', description: 'Start a conversation when nobody is there, within the person’s limits.' },
      },
      required: ['app', 'kind'],
    },
    annotations: { title: 'Route a connected app’s events', readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  },
  run: ({ door }, args) => {
    if (!door.connections) return none
    const done = door.connections.route(args as RouteEdit)
    if (!done.ok) return { text: done.why, failed: true }
    const { app, project, kind, route, changed } = done
    const now = routeSaid({ route: route && { ...route, spaces: route.spaces.map(pathSaid) } })
    return { text: `${changed ? 'Set' : 'Nothing to change'}: ${app.name}, ${kind}, in ${project}: ${now}.`, failed: false }
  },
})

export const connectAppTool = doorTool({
  name: 'connect_app',
  schema: {
    description:
      'Connect an app of this conversation’s project, when the person asked for it. Its URL and key are written to its env file; the key is never shown: do not read it out. The person’s Inbox says you did, with Revoke.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'What the person calls the app.' },
        kinds: {
          type: 'array',
          description: 'What it sends, as bug.runtime.',
          items: {
            type: 'object',
            properties: { kind: { type: 'string' }, summary: { type: 'string' }, severity: { type: 'string', enum: ['needs-you', 'fyi'] } },
            required: ['kind', 'summary'],
          },
        },
        envFile: { type: 'string', description: 'In the project, ignored by git, as .env.local.' },
      },
      required: ['name', 'kinds', 'envFile'],
    },
    annotations: { title: 'Connect an app', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  run: ({ door }, args) => connectAt(door, args),
})

async function connectAt(door: Door, args: Record<string, unknown>): Promise<Answer> {
  if (!door.connections) return none
  const here = door.here
  if (!here) return { text: 'Kehikot does not know which project this conversation is in: name its place with set_my_place first. Nothing was connected.', failed: true }
  const done = await door.connections.connect(here.project, args, here.via === 'token' ? here.module : null)
  if (!done.ok) return { text: done.why, failed: true }
  return {
    text: `Connected ${done.app.name} (${done.app.id}) to ${here.project.name}. ${CONNECT_ENV.url} and ${CONNECT_ENV.key} are in ${done.file}: the app reads them there; do not print them. Set where each kind goes with set_connection_route. The person’s Inbox says you connected it, with Revoke.`,
    failed: false,
  }
}
