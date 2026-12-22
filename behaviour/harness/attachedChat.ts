import type { Entry } from '../../src/shared/inbox.ts'

export function attachedChat(address: { module: string; session: string }): Entry {
  return { ...address, name: 'Agent', id: address.session, label: 'Attached', state: 'attention', priority: 'normal',
    place: { space: [] }, refs: [], entered: 1, opened: 1, closed: null, how: null, seen: null, dismissed: null, origin: 'activity' }
}
