/*
 * One host making a space's worktree, in a process of its own: `make.ts <database> <project id> <space> [hold]`.
 * Prints its outcome. With `hold`, it says so once the files are being put in and waits to be killed.
 */
import { runOwnGit } from '../../../server/git/ownGit.ts'
import { open } from '../../../server/projects/canvases.ts'
import { projectById } from '../../../server/projects/projects.ts'
import { SpaceCheckouts } from '../../../server/projects/spaceCheckout.ts'
import { SpaceCheckoutRows } from '../../../server/projects/spaceCheckoutRows.ts'

const [file, project, space, hold] = process.argv.slice(2)
const db = open(file)
const checkouts = new SpaceCheckouts({
  rows: new SpaceCheckoutRows(db),
  projectById: (id) => projectById(db, id),
  home: '/nowhere',
  git: async (folder, args, options) => {
    if (hold && args[0] === 'reset') {
      console.log('putting')
      await new Promise(() => {})
    }
    return runOwnGit(folder, args, options)
  },
})
console.log(JSON.stringify(await checkouts.spaceCheckout(Number(project), space!.split('/'), { by: 'person' })))
