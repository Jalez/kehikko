import { list, obj, str } from './common.ts'

/** GitHub refusing a query for a field it does not have — here, `linkedBranches` on an older Enterprise Server. */
export function lacksLinkedBranches(answer: unknown, ran: { err: string; out: string }): boolean {
  const said = [...list(obj(answer).errors).map((e) => str(obj(e).message)), ran.err, ran.out].join('\n')
  return /linkedBranches/.test(said) && /doesn't exist|undefinedField|Field '/i.test(said) && !Object.keys(obj(obj(answer).data)).length
}

/** GitHub refusing a query for a scope the token lacks — here, only ever `read:project`. */
export function lacksProjectScope(answer: unknown, ran: { err: string; out: string }): boolean {
  const errors = list(obj(answer).errors).map(obj)
  if (errors.some((e) => str(e.type) === 'INSUFFICIENT_SCOPES')) return true
  return /read:project/.test(`${ran.err}\n${ran.out}`) && !Object.keys(obj(obj(answer).data)).length
}
