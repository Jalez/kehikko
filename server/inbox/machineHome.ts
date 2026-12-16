/**
 * Where a MACHINE-LEVEL host item lives: in ONE project.
 *
 * The Inbox record is per project, but some of what the host says is about this computer and not a project: a
 * retired module still installed, the agent setup's lines and its trouble, an agent's uninstall with Reinstall.
 * Since the panel shows every project's items (`useInbox.ts`, "Every project, not only the open one"), such an
 * item put in each project the person had open was drawn once per project: the same question three times.
 *
 * So it has one home, and the panel shows it there, wherever the person stands:
 *
 *  - the project it is already open in (the first, by id), so it does not move when the person switches project;
 *  - else the first project the person is looking at (`where`);
 *  - none when there is no project at all.
 *
 * Every other project holding it open has it cleared (`strays`). Pure.
 */
export function machineHome(held: readonly number[], where: readonly number[]): number | null {
  return held[0] ?? where[0] ?? null
}

/** The projects that hold the item open and are not its home: each is cleared. */
export function strays(held: readonly number[], home: number | null): number[] {
  return held.filter((project) => project !== home)
}

/** What `sayOnce` needs of the Inbox, and who to wake. */
export interface SayOnceDeps {
  inbox: { notice(project: number, module: string, name: string, line: { epic: string; message: string; level: 'done' | 'attention'; refs: string[] }, kehikko: string | undefined, priority: 'low' | 'normal', origin: 'host'): { rev: number } }
  /** The projects the person is looking at, first the one to say it in (`settingsProjects`). */
  where(): readonly number[]
  changed(project: number, rev: number): void
}

/**
 * A line the host says about this COMPUTER (a release stepped back, a registration pointed elsewhere, a version
 * that did not start), said ONCE, born done, in its one home: never in every project, which the every-project
 * panel would show once per project. Nothing is said with no project at all. `test/machine-inbox-once.test.ts`.
 */
export function sayOnce(deps: SayOnceDeps, by: { module: string; name: string }, message: string, priority: 'low' | 'normal' = 'normal', level: 'done' | 'attention' = 'done'): void {
  const project = machineHome([], deps.where())
  if (project === null) return
  const out = deps.inbox.notice(project, by.module, by.name, { epic: '', message, level, refs: [] }, undefined, priority, 'host')
  deps.changed(project, out.rev)
}
