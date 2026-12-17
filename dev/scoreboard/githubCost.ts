/**
 * What GitHub charges a GraphQL query, worked out from its text: a point per hundred requests GitHub would make to
 * fill every connection it names to its `first` or `last`, whatever comes back, and one point at least. A connection
 * inside another is asked once per item of the outer one, so the nested ones are what cost. Held to what GitHub said
 * of the host's own queries (`test/scoreboard-budgets.test.ts`).
 */
export function graphqlCost(query: string): number {
  let requests = 0
  /* How many items each open brace stands for, outermost first. */
  const within: number[] = [1]
  let next = 1
  const step = /"(?:[^"\\]|\\.)*"|\((?:[^()"]|"(?:[^"\\]|\\.)*")*\)|[{}]/g
  for (const [word] of query.matchAll(step)) {
    if (word === '{') {
      within.push(within.at(-1)! * next)
      next = 1
    } else if (word === '}') {
      within.pop()
      next = 1
    } else if (word.startsWith('(')) {
      const size = Number(/\b(?:first|last): (\d+)/.exec(word)?.[1] ?? 0)
      next = size || 1
      if (size) requests += within.at(-1)!
    }
  }
  return Math.max(1, Math.round(requests / 100))
}
