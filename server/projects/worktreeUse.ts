import { execFile } from 'node:child_process'
import { readdir, readFile, realpath } from 'node:fs/promises'
import { claudeSettingsFile } from '../settings/agentSettings.ts'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { promisify } from 'node:util'

async function processFolders() {
  const { stdout, stderr } = await promisify(execFile)('lsof', ['-nP', '-d', 'cwd', '-Fn0'], { timeout: 5000, maxBuffer: 8 << 20 })
  const folders = stdout.split('\0').filter(field => field.startsWith('n')).map(field => field.slice(1))
  if (stderr || !folders.length || folders.some(folder => !isAbsolute(folder))) throw Error('Incomplete process listing')
  return folders
}

export async function claudeFolders(dir = join(dirname(claudeSettingsFile()), 'sessions')) {
  const files = await readdir(dir).catch(error => {
    if (error.code === 'ENOENT') return []
    throw error
  })
  const folders: string[] = []
  for (const file of files) {
    if (!file.endsWith('.json')) continue
    const { pid, cwd } = JSON.parse(await readFile(join(dir, file), 'utf8'))
    if (!Number.isSafeInteger(pid) || pid <= 0) throw Error('Unknown session pid')
    try {
      process.kill(pid, 0)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ESRCH') continue
      throw error
    }
    if (typeof cwd !== 'string' || !isAbsolute(cwd)) throw Error('Unknown session folder')
    folders.push(await realpath(cwd))
  }
  return folders
}

/** A background session may still own its original folder after changing directory. */
export async function inUse(folder: string, sessions = claudeFolders, processes = processFolders): Promise<boolean> {
  const root = await realpath(folder)
  const inside = (path: string) => resolve(path) === root || resolve(path).startsWith(root + '/')
  return (await sessions()).some(inside) || (await processes()).some(inside)
}
