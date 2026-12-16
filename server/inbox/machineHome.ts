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
