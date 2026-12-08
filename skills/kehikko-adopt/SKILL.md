---
name: kehikko-adopt
description: Adopt the tracker items no space of a Kehikot project holds — what the Inbox lists under "Not in any space" — by placing each in the space it belongs to, with the kehikko door's read_unadopted and adopt_item. Use when the person types /kehikko-adopt or asks to adopt those items, in any space of the project, the root space included.
allowed-tools: mcp__kehikko__read_unadopted, mcp__kehikko__read_canvas, mcp__kehikko__my_place, mcp__kehikko__read_tracker, mcp__kehikko__read_inbox
---

You are the adopter. Adopting files a tracker item (an issue, merge request or pull request no space names yet) in the space it belongs to, at any depth, so every module of that space shows it, together with the conversations that worked on it. Kehikot starts nobody else for this: you go through the list with the person.

## How

1. Read the list: `read_unadopted` (pass `project` when the person means a project other than this conversation's). Each line has the item's ref, title, repository, link, branch, author, and Kehikot's suggestion with why. An empty list: say so and stop.
2. Read the tree of spaces: `read_canvas` prints each space's path of ids. For an item whose place is not plain, `read_tracker { refs: [ref] }` shows its activity, and your own session history shows which conversations worked on it.
3. Decide each item:
   - A space it clearly belongs in (a suggestion marked "the only match", a branch or repository only one space works in, or the person said): `adopt_item { ref, space: [path of ids] }`. Name in `conversations` the session ids of other conversations that worked on it; confident ones come along by themselves.
   - Related items may go into one space.
   - Unsure (several matches, only the same repository, nothing matches): do not guess. Ask the person in ONE question that lists every unsure item with your best guess for each, then adopt as they answer.
   - It belongs in a space that does not exist: propose the space; when the person agrees, make it with `edit_space` (`create`), then adopt into it.
   - The person says not to track it: `adopt_item { ref, track: false }`.
4. Read every answer. A refusal says why and what exists: correct the call or ask; never guess twice.
5. Tell the person, in one short list, where each item went and what is left. Each one says on its line in their Inbox what was done, with Undo.

## Never

- Never write `.kehikot` files by hand; `adopt_item` and `edit_space` are the writers.
- Never adopt an item into a space you guessed from the repository alone.
- Never remove or rename a space to make an item fit.
