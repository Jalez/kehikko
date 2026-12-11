import type { ModuleRoute } from '../../src/shared/moduleAddress.ts'

/**
 * A module's MCP door, and how long a request there is use.
 *
 * The host's idle stop measures from a module's last use (`Idleness` in `idleness.ts`), and an
 * agent's request at the door is use from when it arrives until its answer has ENDED: an agent's
 * client holds the door's event stream open for its whole conversation, so the arrival alone would
 * call a module idle while an agent is connected to it. `whenSent` is how the proxy hears the end.
 */

/**
 * Whether a route is a module's MCP door, on its program address: the address an agent's client is
 * given (`stableDoorUrl`), whose path the protocol's doors serve as `/mcp`. A pinned version's door
 * is not held: nothing restarts one in place.
 */
export function isMcpDoor(route: ModuleRoute): boolean {
  if (route.kind !== 'machine' || route.version) return false
  return route.path === '/mcp' || route.path.endsWith('/mcp')
}

/**
 * Whether a request at a module's program address is an agent at work, which wakes a module the host stopped and
 * is held while it starts, as a door call is (Jalez/kehikko#766): its MCP door, and anything a program POSTs
 * there — an agent module's session hooks (a guard before each command, the notes between tool calls), which
 * reach it through the host's stable address. A GET (a manifest or a health look) is not use and wakes nothing.
 * Before this, only the MCP door woke a module: once an agent's client had given up on its doors after a
 * restart, nothing that session did woke its module again, and every hook said Kehikot did not answer, for hours,
 * while the host was up.
 */
export function wakesModule(route: ModuleRoute, method: string): boolean {
  if (route.kind !== 'machine' || route.version) return false
  return isMcpDoor(route) || method.toUpperCase() === 'POST'
}

/**
 * `answer` as it is sent on, with `end` called once when its body has been sent whole, when the
 * client went away (the stream is cancelled) or when the module's side failed — at once for an
 * answer with no body. The bytes pass as they come, one read per pull: an event stream is not held
 * back.
 */
export function whenSent(answer: Response, end: () => void): Response {
  const body = answer.body
  if (!body) {
    end()
    return answer
  }
  const reader = body.getReader()
  const sent = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read()
        if (done) {
          end()
          controller.close()
          return
        }
        controller.enqueue(value)
      } catch (error) {
        end()
        controller.error(error)
      }
    },
    cancel(reason) {
      end()
      return reader.cancel(reason)
    },
  })
  return new Response(sent, { status: answer.status, statusText: answer.statusText, headers: answer.headers })
}
