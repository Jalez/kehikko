import { run as runCommand, type Runner } from './versions.ts'

/**
 * Which of these branches the repository at `root` has now, its own or as a remote's last heard of:
 * read-only and local, nothing is fetched. Null when git could not say (no repository, a failure): then
 * nothing is known, and a branch is not gone.
 *
 * A name is matched whole, never as git's own pattern: `fix` is not there because `fix/one` is.
 */
export async function branchesThere(root: string, names: readonly string[], run: Runner = runCommand): Promise<ReadonlySet<string> | null> {
  const plain = names.filter((one) => !/[*?[\\]/.test(one))
  if (!plain.length) return null
  const patterns = plain.flatMap((one) => [`refs/heads/${one}`, `refs/remotes/*/${one}`])
  const out = await run(['git', '-C', root, 'for-each-ref', '--format=%(refname)', ...patterns], { env: { GIT_OPTIONAL_LOCKS: '0' } }).catch(() => null)
  if (!out?.ok) return null
  const refs = new Set(out.out.split('\n').map((line) => line.replace(/^refs\/heads\//, '').replace(/^refs\/remotes\/[^/]+\//, '')))
  return new Set(plain.filter((one) => refs.has(one)))
}
