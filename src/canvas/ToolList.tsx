import type { AgentAwareness } from '@/host/registry.ts'

/** What the host's server said about one module's door. Mirrors `/host/tools`. */
export interface AtTheDoor {
  ok: true
  module: string
  /**
   * Whose door the server answered for. Optional because a server older than
   * this page answers without it, and every such server only ever answered
   * for modules.
   */
  about?: 'module' | 'host'
  as: string
  url: string
  transport: string
  agent: AgentAwareness
  writesTo: string
  configuredIn: { scope: 'user' } | { scope: 'local'; project: string } | null
  command: string
  tools:
    | { ok: true; tools: { name: string; description: string }[] }
    | { ok: false; why: 'silent' | 'refused' | 'not-mcp'; says: string }
}

/**
 * The tools themselves, or the reason there are none to show.
 *
 * Three failures and three sentences, because they send a person to three
 * different places: nothing listening, something listening that is not an MCP
 * server, and a working door with an empty list. The last is not a fault and is
 * not drawn as one.
 *
 * No `Badge` anywhere near a description. shadcn's badge has `whitespace-nowrap`
 * in its base, and a tool description is exactly the variable-length string that
 * turns that into a min-content floor wider than the window it sits in.
 */
export function ToolList({
  tools,
  name,
  at,
  about,
}: {
  tools: AtTheDoor['tools']
  name: string
  at: string
  about: 'module' | 'host'
}) {
  if (!tools.ok) {
    /* For the host's own door, `silent` is a state this window should never be
       able to show: the process that answered `/host/tools` a moment ago is the
       process that serves `/mcp`, and a dead host serves no page to draw this
       on. It is kept rather than special-cased away because the code path is
       shared and because "should never" is not "cannot" — a host under enough
       load to time out on its own loopback would land here — and the sentence
       says where the door is instead of citing a manifest the host does not
       have. */
    return (
      <div className="min-w-0 space-y-1">
        <p className="text-sm font-medium">
          {tools.why === 'silent'
            ? 'Its door did not answer.'
            : tools.why === 'refused'
              ? 'Its door refused the question.'
              : 'Something is answering at that address and it is not speaking MCP.'}
        </p>
        <p className="text-muted-foreground min-w-0 text-xs leading-relaxed break-words">
          {tools.says}
        </p>
        <p className="text-muted-foreground min-w-0 text-xs leading-relaxed break-words">
          {about === 'host'
            ? `Kehikot serves its own tools at ${at}, on the same port that answered this window — so if they did not answer, the reason is in the terminal Kehikot was started from.`
            : tools.why === 'not-mcp'
              ? `${name} says its MCP door is at ${at}. A dev server answering its own index page at that path looks exactly like this.`
              : `${name}'s manifest says its door is at ${at}.`}
        </p>
      </div>
    )
  }

  if (tools.tools.length === 0) {
    return (
      <p className="text-muted-foreground min-w-0 text-sm leading-relaxed break-words">
        {name} serves an MCP door and offers no tools through it. That is not a fault — the door
        answered correctly, with an empty list — but connecting it would give an agent nothing.
      </p>
    )
  }

  return (
    <div className="min-w-0 space-y-2">
      <p className="text-sm font-medium">
        {tools.tools.length} {tools.tools.length === 1 ? 'tool' : 'tools'}
      </p>
      <ul className="min-w-0 space-y-2">
        {tools.tools.map((tool) => (
          <li key={tool.name} className="min-w-0 rounded-md border p-2.5">
            <p className="min-w-0 font-mono text-xs font-medium break-all">{tool.name}</p>
            {tool.description ? (
              <p className="text-muted-foreground mt-1 min-w-0 text-xs leading-relaxed break-words">
                {tool.description}
              </p>
            ) : (
              <p className="text-muted-foreground mt-1 text-xs italic">
                It ships without a description, so an agent has only the name to go on.
              </p>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
