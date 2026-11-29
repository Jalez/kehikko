import { z } from 'zod'
import { spaceRow, subjectFrom, type ProjectSubject, type SubjectEdit } from '../shared/subject.ts'

/** The page's request that changes what a kehikko is about. The rules are `subject.ts`. */

/** Write one project's subject. The server answers with what it now is. */
export async function editSubject(project: number, edit: SubjectEdit): Promise<ProjectSubject> {
  const response = await fetch('/host/subject', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ project, ...edit }),
  })
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: unknown } | null
    throw new Error(typeof body?.error === 'string' ? body.error : `the host's server answered ${response.status}`)
  }
  const parsed = z
    .object({
      subject: z.object({
        epic: z.string().nullable(),
        scope: z.enum(['epic', 'project']).optional(),
        parts: z.array(z.string()).default([]),
        selection: z.array(z.string()),
        space: spaceRow,
      }),
    })
    .parse(await response.json())
  return subjectFrom(parsed.subject)
}
