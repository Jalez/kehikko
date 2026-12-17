import type { RouteRow } from '../../../src/shared/connect.ts'
import { pathSaid, type RouteEdit } from '../../connect/routing.ts'
import type { Answer, Door } from '../door.ts'
import { doorTool } from '../tool.ts'

/**
 * Connected apps at the door (`docs/kehikot-connector.md` §3): what each sends and where it goes, and one edit of a
 * route through the writer the page uses (`editRoutes`). No answer here holds a key or its fingerprint; a new key and
 * a revoke are the person's, on the page.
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
