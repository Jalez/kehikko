/**
 * Only `server/base/projectRoot.ts` makes folders under a project.
 *
 * A project's folder is made again by exactly one kind of call: one that makes folders (`mkdirSync(…, { recursive: true })`,
 * `cpSync`, `fs/promises`' `mkdir`) with a path under a root that is gone. A write of a file cannot — it fails when its
 * folder is not there. So every call of that kind in the server is either `makeUnderRoot` (which never makes the root and
 * refuses a ghost) or one of the machine-level writers below, each with where it writes. A new one fails until it goes
 * through `makeUnderRoot` or is listed.
 */
import { type Check, read, sourcesUnder } from './source.ts'

const MAKES_FOLDERS = /\b(?:mkdirSync|cpSync|mkdir|mkdirp|ensureDir)\s*\(/

/** `file: the line's code` → where it writes, which is never a project. */
const MACHINE_LEVEL: Record<string, string> = {
  'projects/formerName.ts: mkdirSync(dirname(dest), { recursive: true })': 'the module registry (writeLike, registrations)',
  'projects/formerName.ts: cpSync(before, tmp, { recursive: true, force: true })': 'a temporary folder inside .kehikot/host/, made by makeUnderRoot on the line above',
  'modules/materialisers.ts: mkdirSync(home, { recursive: true })': 'the versions directory',
  'modules/versionRuns.ts: mkdirSync(join(this.#root, id), { recursive: true })': 'the versions directory',
  'base/moduleLog.ts: mkdirSync(dirname(file), { recursive: true })': 'the logs directory',
  'base/hostLog.ts: mkdirSync(dirname(this.file), { recursive: true })': 'the logs directory (host.log, page.log)',
  'page/logRoutes.ts: mkdirSync(dir, { recursive: true })': 'the logs directory, made before it is opened for the person (/host/logs/open)',
  'base/perfRecorder.ts: await mkdir(dir, { recursive: true })': 'a performance recording’s folder, under the logs directory',
  'modules/installSources.ts: mkdirSync(deps.root, { recursive: true })': 'the installed-modules directory',
  'modules/installs.ts: mkdirSync(deps.registry, { recursive: true })': 'the module registry',
  'modules/installSources.ts: mkdirSync(join(deps.root, INCOMING), { recursive: true })': 'a release being cloned beside an installed module, under the installed-modules directory',
  'modules/moduleBundles.ts: mkdirSync(incoming, { recursive: true })': 'a bundle being checked and unpacked, under the installed-modules directory (installsDir/.incoming)',
  'modules/moduleBundles.ts: mkdirSync(landing, { recursive: true })': 'a bundle being checked and unpacked, under the installed-modules directory or beside a pinned version (versionsDir/<module>/.incoming)',
  'modules/moduleBundles.ts: mkdirSync(previous, { recursive: true })': 'the version before an installed module, kept for rollback (installsDir/.previous)',
  "projects/canvasesSchema.ts: if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true })": 'frame.sqlite',
  'modules/officialSource.ts: mkdirSync(dirname(deps.cache), { recursive: true })': 'the official list cache',
  'modules/appProtocols.ts: mkdirSync(dirname(deps.cache), { recursive: true })': 'the app version → protocol cache',
  'base/launchSecret.ts: await mkdir(dir, { recursive: true, mode: 0o700 })': 'the launch secret folder, in the machine directory (launchDir; KEHIKOT_LAUNCH_DIR moves it)',
  'trackers/shots.ts: await mkdir(dirname(file), { recursive: true, mode: 0o700 })': 'the archives of CI pictures the person opened, in the machine directory (shotsDir; KEHIKOT_SHOTS_DIR moves it)',
  'modules/updateFeed.ts: mkdirSync(dirname(deps.cache), { recursive: true })': 'the signed update feed cache (update-feed.json), in the machine directory',
  'git/github.ts: await mkdir(dirname(file), { recursive: true })': 'the GitHub answers cache, in the machine directory (githubCacheFile)',
  'git/ownCheckout.ts: mkdirSync(container)': '<repository>-worktrees beside a repository that is there (`space-worktrees` in dev/storage-boundary.ts): one level, never recursive, so it makes no root that is gone',
  'git/githubAccount.ts: await mkdir(dirname(file), { recursive: true })': "what Kehikot spent of its share of the person's GitHub limit, in the machine directory (githubAccountFile)",
  'modules/myModules.ts: mkdirSync(dirname(file), { recursive: true })': 'the My modules list, in the machine directory',
  'projects/layouts.ts: mkdirSync(dir, { recursive: true })': "the person's own layouts, in the machine directory (layoutsDir)",
  'modules/versionHosting.ts: mkdirSync(registry, { recursive: true })': 'the module registry',
  'modules/agentUninstalls.ts: await mkdir(this.#deps.registry, { recursive: true })': 'the module registry (Reinstall of an agent’s uninstall)',
  'agents/skills.ts: mkdirSync(root, { recursive: true })': "Claude Code's skills directory (~/.claude/skills)",
  'agents/skills.ts: mkdirSync(tmp)': "a temporary folder inside Claude Code's skills directory",
  'moduleHost/workers.ts: mkdirSync(folder, { recursive: true, mode: 0o700 })': "the module host's socket folder, in the machine directory (runDir)",
}

export const PROJECT_FOLDERS: Check = {
  name: 'folders under server/ are made only by makeUnderRoot or a listed machine-level writer',
  replaces: 'project-writes.test.ts',
  problems() {
    const found: string[] = []
    for (const file of sourcesUnder('server', /\.ts$/)) {
      const name = file.replace(/^server\//, '')
      if (name === 'base/projectRoot.ts') continue
      for (const line of read(file).split('\n')) {
        const code = line.trim()
        if (code.startsWith('*') || code.startsWith('//') || code.startsWith('/*')) continue
        if (MAKES_FOLDERS.test(code)) found.push(`${name}: ${code}`)
      }
    }
    return [
      ...found.filter((one) => !(one in MACHINE_LEVEL)).map((one) => `server/${one} makes folders and is not makeUnderRoot or a listed machine-level writer (dev/security/folders.ts). A project's folder is made only by makeUnderRoot.`),
      ...Object.keys(MACHINE_LEVEL).filter((one) => !found.includes(one)).map((one) => `${one} is listed in dev/security/folders.ts and no longer there: take it off.`),
    ]
  },
}
