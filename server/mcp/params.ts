/**
 * The arguments most tools share, described once.
 *
 * Every tool that acts on a kehikko takes an optional `kehikko` and an optional `project` and says, in
 * every answer, which kehikko it acted on and how it decided — see `decide` in `where.ts`. `project`
 * reaches any project the host knows whichever one is on screen, so an agent asked to work elsewhere
 * uses these tools rather than writing the project's `.kehikot/host/` files by hand.
 */
export const KEHIKKO_PROPERTY = {
  project: {
    type: 'string',
    description:
      'Project name, id or absolute folder. Defaults to this conversation’s project regardless of screen. A supplied kehikko must belong to it. '
      + 'An unknown folder with its own .git or .kehikot is added as a project and the answer says so.',
  },
  kehikko: {
    type: 'number',
    description:
      'Which kehikko (canvas) this is about, as the whole number read_canvas prints. Left out: the one a page of '
      + 'this host has open, when exactly one page has one open. Every answer says which kehikko it acted on.',
  },
} as const
