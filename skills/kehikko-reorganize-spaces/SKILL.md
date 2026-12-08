---
name: kehikko-reorganize-spaces
description: Reorganize a Kehikot project's tree of spaces — move, rename, create, nest or un-nest spaces at any depth — with the kehikko door's edit_space tool, then tell the spaces once with reorganization_complete. Use when the person asks to clean up, restructure, regroup or tidy the spaces of a project ("put Billing under Payments", "this sub-space should be its own top-level space", "overhaul the space tree").
allowed-tools: mcp__kehikko__my_place, mcp__kehikko__read_canvas, mcp__kehikko__read_map
---

A Kehikot project holds one tree of spaces, to any depth, under the root space (**Root**). Every space works the same at every depth: any space can move under any other space, or to the top, and everything filed under it — refs, steps, documents, what modules keep for it — goes with it.

## Read the tree first

- `read_canvas` prints the project's whole tree, each space with its name and its path of ids (`auth/login/errors`). Use those paths; never guess an id.
- `my_place` says which space this conversation belongs to, with its parent, siblings, sub-spaces and links.
- `read_map` shows the links between spaces, if the restructure should respect them.

## Names and shape

- Titles in plain everyday words a non-developer understands: 1–2 words (3 only when unavoidable). No jargon, codes, ticket numbers or dates.
- Nouns for areas of the product or the work ("Billing", "Sign in"). Do not repeat the parent's word in a child ("Billing › Invoices", not "Billing › Billing invoices").
- Siblings alike in kind and size; one idea per space.
- Group by what the person thinks about. Keep each level to a handful of children (about 3–9): add a grouping space instead of a long flat list, and no more depth than helps finding things.
- Move rather than recreate: what is filed under a space follows it.

## Ask before a big change

For more than a couple of spaces, or when the intent is unclear, show the person the whole new tree as a short indented list and wait for their yes. Small, explicit asks ("move Login under Auth") need no extra question.

## Make the edits with `edit_space`, one per call

- Move: `move: { path, parent, after? }`. `parent` is the path of the new parent at any depth; `[]` is the top level. `after` is the sibling id it goes right after, `null` for first; leave out `parent` to only reorder among siblings.
- Rename: `rename: { path, name }`. Ids never change; only the name does.
- Create: `create: { parent, name, after? }` (`parent: []` for a top-level space).
- Remove: `remove: { path, confirm }` marks the space and everything under it deleted: out of the tree, under Deleted with all that is filed under it kept, restorable by the person, who alone deletes permanently. Never remove unless the person asked for that exact removal; without `confirm: true` the answer lists what is filed under it, per kind.
- Finish: `finish_space { path }` folds a space whose work is done (yours, or one under it) under Finished; the person can reopen it.
- Paths change as you move things: after each answer, use the paths it prints (or `read_canvas` again), not the ones from before.
- A refusal says why (into itself, a sibling with the same id, too deep, no such space): correct the call or ask the person; never guess twice.
- `create_epic` and `set_parts` are older names for edits at the top two levels; use `edit_space`.

## Finish with `reorganization_complete`

When the restructure is done, call `reorganization_complete` once, with `summary`: one line on why ("Grouped billing work under Payments"). Only then are the live conversations of the spaces you changed told — one line each: where their space now is, a rename, or that its sub-spaces changed, and that `my_place` gives the rest. A reorder among siblings tells nobody, and you are not told your own edits. If you forget, they are told when your turn ends; call it anyway, so the summary goes with the note.

Then tell the person, in a sentence or two, what changed.
