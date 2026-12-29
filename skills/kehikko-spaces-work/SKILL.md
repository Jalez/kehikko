---
name: kehikko-spaces-work
description: Work through a Kehikot project's tree of spaces in both directions — hand a piece of work DOWN to the sub-space it fits (pick it or create one, write a task-specific brief, start it with start_in_space, wait for its report) instead of doing it here or with your own subagents, and report UP to your parent space's conversation once on completion, a persistent blocker or a genuine question. Use when the person types /kehikko-spaces-work (or $kehikko-spaces-work, where an agent spells skills with $), when work in front of you fits one of this space's sub-spaces, or when your part is done or stuck — at Root or at any depth.
allowed-tools: mcp__kehikko__my_place, mcp__kehikko__read_canvas, mcp__kehikko__read_orchestration, mcp__kehikko__read_messages, mcp__kehikko__read_inbox
---

Spaces form a tree, and a conversation works through it the same at Root and at every depth. Down, it delegates: work that fits one of its sub-spaces goes to that sub-space's conversation, which then has the context for just that task — its own place, its own record, and its own worktree once it needs one. Up, it reports: when its part is done, remains blocked or needs a decision, it tells its parent space's conversation. Only a conversation with no parent conversation asks the person directly.

`my_place` says where you are: your parent space and whether it has a live conversation, your sibling spaces, and your sub-spaces, each with what it is for.

## Down — delegate

1. **Pick the sub-space.** From `my_place`'s list, or `read_canvas`, which prints the whole tree with each space's path of ids. Choose the one the work is about. When two fit, or the person's words could mean either, ask in one question.
2. **None fits?** If the work is small glue between sub-spaces (a one-line wiring, a rename across two of them), do it yourself. If it is substantial, create a sub-space for it with `edit_space` (create, under this space, a short name of 1–2 words for what it is for and a `summary` of what it provides in at most 10 words, which create requires) — the person allows that call — and go on with it.
3. **Is one already on it?** `read_orchestration` says what is open in your sub-spaces. When a conversation in that sub-space is live, tell it with `send_message` instead of starting a second one.
4. **Write a task-specific brief.** Only what this task needs: the goal, what done looks like, what you already know or ruled out, the files or refs it starts from, and what to report back. Not the history of this conversation.
5. **Start it** with `start_in_space { space: [path of ids], title, brief }` (title: one line), within the limits the person set; a refusal says why in words — read it, never retry blindly. It starts in the project folder, and gets its space's worktree only by asking `my_worktree`. If the task will change code, say so in the brief ("call `my_worktree` first, then work only there"); if it only reads, reviews, plans, watches or writes through Kehikot's tools, say it needs no worktree.
6. **Wait for the report.** The child sends its handoff directly. Do other work while it runs. Check `read_orchestration` on demand for the run, its blockers and open watches. Add a `watch` only for a distinct event you need that no existing watch or handoff covers. Read “Sub-spaces · wake #N” as news. Check the current state before acting on old news or retrying.
7. **Check and integrate.** Check the result locally. Include it in your own handoff when your part is complete. Escalate a decision or persistent blocker only if you need help.

A child's program permission prompt belongs to that conversation alone. Never duplicate it with `needs-decision` or relay a grant by message. If asked, check the current operation and session in `read_orchestration` and use `jump` with that prompt's `inbox: { module, id, prompt }`. Only the person answers there. Choosing a worktree grants no command or push. Drop the reminder when the child resumes, finishes or replaces the prompt.

## Your own work — a worktree only to change code

You start in the project folder. Call `my_worktree` only when you are about to change files of the project: it gives your space's worktree (folder and branch), making it the first time, and the same one every time after. Then change to that folder and work only there, never in the project folder. A worktree you make yourself (`git worktree add`, in another repository) goes under a folder whose name ends in `.noindex`, e.g. `<repository>-worktrees.noindex/<name>`, so Spotlight never indexes it. Reading, reviewing, planning, watching and writing through Kehikot's tools need none, so do not ask for one; a space that never asks never gets one.

## Up — report

1. **When.** Send one handoff on completion. Ask a real question as soon as a decision is needed. Report a persistent blocker once when help is needed. Keep starts, progress, test runs, retries and transient permission waits local. Give progress or more detail only on explicit request. Leave the permission request in the original conversation.

   **Check your Inbox requests** as you resolve them and before handoff. In `read_inbox`, look for “raised by this conversation”. Call `close_my_items` only for resolved or superseded requests, with their exact `ids` and a short reason in `why`. Never omit `ids`. Leave genuine unanswered decisions open. Dismissal is no answer. Re-ask only if the decision is still essential. Keep routine coordination and operational issues between agents. Take persistent blockers to the starting session or parent.

2. **Done means no worktrees left.** Before you report done, every worktree your work made is gone: yours, and those your own subagents made (`git worktree list` in each repository you touched). A worktree whose work is merged and holds nothing uncommitted: `git worktree remove <folder>`, then delete its branch. One holding work: commit it and get it merged, or say in your report that it waits, with its folder and branch. `finish_space` removes the merged ones and refuses while any holds work, listing each with why: deal with those, then call it again. Spaces finished earlier: `tidy_worktrees`.
3. **To whom.** Use `send_message` to the starting session named in your brief, otherwise the live parent in `my_place` (`to: { session: { module, session } }`). A message to your own place misses the parent. With no live parent or when the person switched parent running off, work with the person directly.
4. **What.** In at most three short sentences give the outcome and ref, remaining work (including any standing worktree), and any action needed. Keep logs, private details and transcripts out of the message.
5. **Then.** If you asked for a decision, wait for the answer. Never repeat an unchanged question or blocker, decide for the person or go around your parent.

## What it never does

- Starts outside this space's own subtree, or in another project.
- Accepts a program's permission request, merges, publishes, spends money or changes the person's settings for work it started.
- Does the delegated work itself, or with its own subagents, while the sub-space is on it.
