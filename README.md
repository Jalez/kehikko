<p align="center">
  <img src="docs/images/kehikot-icon.png" width="96" height="96" alt="Kehikot">
</p>

<h1 align="center">Kehikot</h1>

<p align="center">
  <strong>One workbench for you and your coding agent: the same project, the same view.</strong>
</p>

<p align="center">
  <a href="https://github.com/Jalez/kehikko-desktop/releases/latest"><img src="https://img.shields.io/badge/Download-Kehikot%20for%20macOS-1f2937?style=for-the-badge&logo=apple&logoColor=white" alt="Download Kehikot for macOS"></a>
</p>

<p align="center">
  Releases: see this repo's <a href="https://github.com/Jalez/kehikko/releases">Releases</a>; downloads are attached to <a href="https://github.com/Jalez/kehikko-desktop/releases">Jalez/kehikko-desktop</a>'s.
</p>

---

When you work with a coding agent, the two of you are usually looking at
different things. You have the plan open, the agent has the code, and the
checklist lives somewhere neither of you can both see. Kehikot puts it all on
one canvas. You arrange small tools side by side, such as a checklist, notes, a
diff or a terminal, and your agent can read and use every one of them too.

<p align="center">
  <img src="docs/images/kehikot-canvas.png" alt="A Kehikot canvas with a journey, a checklist and notes side by side">
</p>

## What you can do

- **Share one view with your agent.** Everything on your canvas is something
  your agent can read and work with, so you stop copying and pasting context.
- **Build a workspace for each task.** Keep one canvas for writing, one for
  review and one for code, and switch between them with a click.
- **Hold work to a checklist.** Your agent ticks items off and says how it
  knows, and you watch the progress as it happens.
- **Leave notes on the exact passage.** A note stays attached to the words it
  is about, so you and your agent talk about the same line.
- **Keep your work on your machine.** Everything runs locally, with no account.
  Your data stays in your project folder, as plain files.

## Tools

Each tool is a small program of its own. Install the ones you want and leave
out the rest.

| | |
|---|---|
| [Journeys](https://github.com/Jalez/kehikko-journeys) | what has to become true for your users, step by step |
| [Checklist](https://github.com/Jalez/kehikko-checklist) | what a change has to meet before it is done |
| [Notes](https://github.com/Jalez/kehikko-notes) | notes pinned to a passage of any document |
| [Terminal](https://github.com/Jalez/kehikko-terminal) | a real shell, right on the canvas |
| [Review](https://github.com/Jalez/kehikko-review) | the changes you have selected, with every review comment under its line |
| [References](https://github.com/Jalez/kehikko-references) | your project's issues and pull requests |
| [Paper](https://github.com/Jalez/kehikko-paper) | your paper or thesis, as real pages |
| [Queue](https://github.com/Jalez/kehikko-queue) | test suites, builds and other heavy work, started when there's room |

And more: citations, notifications, learning questions, an orchestrator that
starts agent sessions. Or build your own: read
[Building a module](https://github.com/Jalez/kehikko-protocol/blob/main/docs/building-a-module.md), or type
`/kehikot-module` in Claude Code and Kehikot walks you through it, from the
first question to its first release.

## Getting started

1. **[Download Kehikot](https://github.com/Jalez/kehikko-desktop/releases/latest)**
   and drag it to your Applications folder.
2. **Open it.** It keeps itself up to date from then on.
3. **Add a project.** Click the button at the end of the project list and pick
   a folder you work in.
4. **Add tools.** Open **Kehikko modules** in the top bar, press **Install** on
   a tool you want, then add it to your canvas. **Tools…** in its header's
   Container menu connects your agent. A module of your own, or one in a private
   repository, goes in with **Install from repository…** at the foot of the
   same list.

## About this repository

This repository is the source of the Kehikot workbench. To use Kehikot,
download the app from
[kehikko-desktop](https://github.com/Jalez/kehikko-desktop/releases/latest).
To help build it, read [CONTRIBUTING.md](CONTRIBUTING.md); to report a
security problem, [SECURITY.md](SECURITY.md).
How well it runs is [the scoreboard](docs/scoreboard.md): every number with
the budget CI holds it to, which only goes down, and each budget it has had.

---

<p align="center">
  <a href="docs/README.md">Technical guide</a> ·
  <a href="https://github.com/Jalez/kehikko-desktop">The macOS app</a> ·
  <a href="https://github.com/Jalez/kehikko-protocol/blob/main/docs/building-a-module.md">Build your own module</a>
</p>

<p align="center"><sub><em>Kehikko</em> is Finnish for a frame. <em>Kehikot</em> are the frames.</sub></p>
