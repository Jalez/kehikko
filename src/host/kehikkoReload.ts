/**
 * "Reload this kehikko" (the bar's ⟳, `canvas/PlaceNav.tsx`): every container's page on the open kehikko gets a new
 * document — the same as each one's "Reload page", for all of them at once. A page's document is its frame's
 * generation (`useFrames`), so this is one more generation for each module on the kehikko and for nothing else:
 * no page of another kehikko, no module's server, not the app.
 */
export function reloadedAll(generations: Readonly<Record<string, number>>, modules: readonly string[]): Record<string, number> {
  const next = { ...generations }
  for (const id of new Set(modules)) next[id] = (generations[id] ?? 0) + 1
  return next
}
