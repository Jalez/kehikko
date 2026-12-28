---
name: kehikko-spaces-work
description: Work through a Kehikot project's tree of spaces in both directions — hand a piece of work DOWN to the sub-space it fits (pick it or create one, write a task-specific brief, start it with start_in_space, wait for its report) instead of doing it here or with your own subagents, and report UP to your parent space's conversation when you finish, are blocked or need a decision. Use when the person types /kehikko-spaces-work (or $kehikko-spaces-work, where an agent spells skills with $), when work in front of you fits one of this space's sub-spaces, or when your part is done or stuck — at Root or at any depth.
allowed-tools: mcp__kehikko__my_place, mcp__kehikko__read_canvas, mcp__kehikko__read_orchestration, mcp__kehikko__read_messages
---

Spaces form a tree, and a conversation works through it the same at Root and at every depth. Down, it delegates: work that fits one of its sub-spaces goes to that sub-space's conversation, which then has the context for just that task — its own place, its own record, and its own worktree once it needs one. Up, it reports: when its part is done, blocked or needs a decision, it tells its parent space's conversation. Only a conversation with no parent conversation asks the person directly.

`my_place` says where you are: your parent space and whether it has a live conversation, your sibling spaces, and your sub-spaces, each with what it is for.

## Down — delegate

1. **Pick the sub-space.** From `my_place`'s list, or `read_canvas`, which prints the whole tree with each space's path of ids. Choose the one the work is about. When two fit, or the person's words could mean either, ask in one question.
2. **None fits?** If the work is small glue between sub-spaces (a one-line wiring, a rename across two of them), do it yourself. If it is substantial, create a sub-space for it with `edit_space` (create, under this space, a short name of 1–2 words for what it is for and a `summary` of what it provides in at most 10 words, which create requires) — the person allows that call — and go on with it.
3. **Is one already on it?** `read_orchestration` says what is open in your sub-spaces. When a conversation in that sub-space is live, tell it with `send_message` instead of starting a second one.
4. **Write a task-specific brief.** Only what this task needs: the goal, what done looks like, what you already know or ruled out, the files or refs it starts from, and what to report back. Not the history of this conversation.
5. **Start it** with `start_in_space { space: [path of ids], title, brief }` (title: one line), within the limits the person set; a refusal says why in words — read it, never retry blindly. It starts in the project folder, and gets its space's worktree only by asking `my_worktree`. If the task will change code, say so in the brief ("call `my_worktree` first, then work only there"); if it only reads, reviews, plans, watches or writes through Kehikot's tools, say it needs no worktree.
6. **Wait for the report.** It reports back to you when it is done or blocked, with its worktrees gone (Up, step 2): a report of done that leaves one standing is not done yet. `watch { about: { space }, when }` that sub-space if you want to be told once; its news comes headed "Sub-spaces · wake #N", and never repeats a report, which reaches you as a message. Meanwhile do other work, never the same work: do not duplicate what the sub-space is doing.
7. **Work the result through** with your own parent, or, with no parent conversation, with the person: in one or two sentences, what came back and what is theirs to decide.

A child's program permission prompt belongs to that conversation alone. Never duplicate it with `needs-decision` or relay a grant by message. If asked, check the current operation and session in `read_orchestration` and use `jump` with that prompt's `inbox: { module, id, prompt }`. Only the person answers there. Choosing a worktree grants no command or push. Drop the reminder when the child resumes, finishes or replaces the prompt.

## Your own work — a worktree only to change code

You start in the project folder. Call `my_worktree` only when you are about to change files of the project: it gives your space's worktree (folder and branch), making it the first time, and the same one every time after. Then change to that folder and work only there, never in the project folder. A worktree you make yourself (`git worktree add`, in another repository) goes under a folder whose name ends in `.noindex`, e.g. `<repository>-worktrees.noindex/<name>`, so Spotlight never indexes it. Reading, reviewing, planning, watching and writing through Kehikot's tools need none, so do not ask for one; a space that never asks never gets one.

## Up — report

1. **When.** Your part is done; you are blocked; or something needs a decision that is not yours.
2. **Done means no worktrees left.** Before you report done, every worktree your work made is gone: yours, and those your own subagents made (`git worktree list` in each repository you touched). A worktree whose work is merged and holds nothing uncommitted: `git worktree remove <folder>`, then delete its branch. One holding work: commit it and get it merged, or say in your report that it waits, with its folder and branch. `finish_space` removes the merged ones and refuses while any holds work, listing each with why: deal with those, then call it again. Spaces finished earlier: `tidy_worktrees`.
3. **To whom.** Your parent space's conversation, named in `my_place`, with `send_message` to its session (`to: { session: { module, session } }`), never to your own place: a place message reaches that space and under it, so your parent does not read one sent to your space. If your parent has no live conversation, or you are at Root, or the person switched the parent's running off, you work with the person directly: say it to them.
4. **What.** Three short parts: what was done (with the refs or branch), what is left (any worktree still standing among it), and what is needed from whom. No transcript.
5. **Then.** Wait for the answer; do not take the decision yourself, and do not go around your parent to the person.

## What it never does

- Starts outside this space's own subtree, or in another project.
- Accepts a program's permission request, merges, publishes, spends money or changes the person's settings for work it started.
- Does the delegated work itself, or with its own subagents, while the sub-space is on it.
