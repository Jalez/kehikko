---
name: kehikko-structure-spaces
description: How to structure a Kehikot space's work as sub-spaces — when to split, an ordered chain of sub-spaces to "done", parallel only with a reason, one deliverable per space, names and depth, when not to split — and how to create, link and hand them out (edit_space with follows, link_spaces, start_in_space). Use when the person types /kehikko-structure-spaces (or $kehikko-structure-spaces), when you are about to split work into sub-spaces, when my_place says sub-spaces are not linked to any sibling, or when work in front of you needs parts no sub-space holds — at Root or at any depth.
allowed-tools: mcp__kehikko__my_place, mcp__kehikko__read_canvas, mcp__kehikko__read_orchestration
---

Kehikot's way of working is sub-space-driven, the same at Root and at every depth: a space hands work to its sub-spaces whenever the work belongs to one, and its own conversation plans, splits, hands out, reviews and integrates. Sub-spaces work best as an **ordered chain to done**: each one after the one before it, ending in the one whose completion means the parent is done.

`my_place` says your space, its sub-spaces with their paths, which of them is **next up**, and which are **not linked** to any sibling. `read_canvas` prints the whole tree with every path of ids.

## When to split

- The work has two or more pieces that each end in something you could show or check on its own. Each becomes a sub-space.
- A piece is big enough that its own conversation, with only its own brief, would do it better than this one doing everything.
- **When not to split:** a small fix, glue between two sub-spaces, a one-line rename, or a piece smaller than its brief. Do that here. Never split just to have a tree; never a sub-space for one step of a few minutes.

## One space, one deliverable

- Each sub-space ends in one deliverable with a clear "done": a merged change, a document, a decision, a passing check. Write that done in its first brief.
- Name it for what it delivers, in 1–2 plain words a non-developer understands ("Sign in", "Invoices"), not the parent's word again, no codes, tickets or dates.
- Siblings alike in kind and size; about 3–9 at one level. Go deeper only when a sub-space itself splits by the same rules; depth is earned, not planned ahead.

## The ordered chain

1. Order the pieces as a path to done: what has to exist before what. The last one is the one whose completion means this space is done.
2. Parallel is the exception: two pieces sit side by side only when neither needs the other's result. Say why when you leave them unlinked.
3. A sub-space with no link to any sibling is flagged as unconnected, with a suggestion of where it fits. Link it, or say why it stands alone. Nobody forces you.
4. A space is done when its last link is done.

## Create and link

- Create each with `edit_space` `create: { parent: <this space's path>, name, follows: <sibling id> }` on the kehikko door. `follows` puts it after that sibling in the chain (a blocks link, the person can take it back) and right after it in the tree; leave it out only for the first. `precedes: <sibling id>` puts it before one.
- Link sub-spaces that exist already with `edit_space` `move: { path, follows }` (or `precedes`), which only adds the link and places it beside that sibling; or with `link_spaces` where a module's door offers it. The order of one plan's steps is that plan's; change it in the plan's module.
- Show the person the chain as a short numbered list before creating more than a couple; they can say no.

## Hand out along the chain

- Start the **next up** sub-space with `start_in_space { space: [path], title, brief }`: a brief for just that task — the goal, what done looks like, what you know, where to start, what to report back. Or `send_message` to its live conversation.
- Start the next when one finishes; run two at once only for parallel pieces. The person's limits, depth and never-list hold.
- While a sub-space works, do not do its work here. Read what comes back, check it and integrate it.
- When you change files or tracker items that a sub-space holds, Kehikot tells you once: "this belongs to <path>; hand it out with start_in_space". A small fix can stay; anything more goes to that sub-space.

See also `/kehikko-spaces-work` for delegating down and reporting up, and `/kehikko-reorganize-spaces` for moving existing spaces.
