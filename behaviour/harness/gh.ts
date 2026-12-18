/**
 * GitHub, as the person's own `gh` reaches it, for a scenario: the `gh` the host finds first on its `PATH` once a
 * scenario asks for it (`Host.github`). It keeps the issues it is given in one file (`BEHAVIOUR_GITHUB`) and answers
 * the three questions the host asks `gh` when a person sends feedback or proposes a module: is a repository public,
 * which issues are there, and file this one. It also reads a repository and its files (`gh api repos/<repo>` and
 * `…/contents/<path>`), as "My modules" checks one before adding it: the folders beside that file (`Host.repository`),
 * each private, and a 404 for any other. Anything else is a command this GitHub does not know, and fails as a `gh`
 * that is not logged in would.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export interface Filed {
  repo: string
  number: number
  title: string
  body: string
  url: string
}

const file = process.env.BEHAVIOUR_GITHUB
if (!file) {
  console.error('BEHAVIOUR_GITHUB is not set')
  process.exit(1)
}
const issues: Filed[] = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : []
const args = process.argv.slice(2)
const after = (flag: string) => args[args.indexOf(flag) + 1] ?? ''
const [what, how] = args

if (what === 'repo' && how === 'view') {
  console.log(JSON.stringify({ visibility: 'PUBLIC' }))
} else if (what === 'issue' && how === 'list') {
  const repo = after('--repo')
  const at = '2026-12-18T00:00:00Z'
  console.log(JSON.stringify(issues.filter((one) => one.repo === repo).map(({ number, title, url }) => ({ number, title, url, state: 'OPEN', stateReason: null, createdAt: at, updatedAt: at }))))
} else if (what === 'api' && args.some((one) => one.startsWith('repos/'))) {
  /* A repository and its files as `gh api` reads them: the folders `Host.repository` made, private to this login. */
  const asked = args.find((one) => one.startsWith('repos/'))!.split('?')[0]!.slice('repos/'.length)
  const [owner, name, contents, ...path] = asked.split('/')
  const folder = join(dirname(file), 'github', `${owner}`, `${name}`)
  const found = !existsSync(folder) ? null : contents === undefined ? JSON.stringify({ full_name: `${owner}/${name}`, private: true }) : contents === 'contents' && existsSync(join(folder, ...path)) ? readFileSync(join(folder, ...path), 'utf8') : null
  if (found === null) {
    console.error('gh: Not Found (HTTP 404)')
    process.exit(1)
  }
  process.stdout.write(found)
} else if (what === 'issue' && how === 'create') {
  const repo = after('--repo')
  const title = args.find((one) => one.startsWith('--title='))!.slice('--title='.length)
  const body = await new Response(Bun.stdin.stream()).text()
  const number = issues.filter((one) => one.repo === repo).length + 1
  const url = `https://github.com/${repo}/issues/${number}`
  issues.push({ repo, number, title, body, url })
  writeFileSync(file, JSON.stringify(issues))
  console.log(url)
} else {
  console.error('To get started with GitHub CLI, please run:  gh auth login')
  process.exit(4)
}
