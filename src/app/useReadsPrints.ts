import { useEffect, useState } from 'react'

import { onReadsChanged, readsPrints } from '@/host/readsNews.ts'

/**
 * The print of what the page reads alongside each project's inbox (`reads` on `/host/watch`, #548), by project: it
 * moves only when those reads answer differently, so a read keyed on it is made again only then.
 */
export function useReadsPrints(): ReadonlyMap<number, string> {
  const [prints, setPrints] = useState(readsPrints)
  useEffect(() => onReadsChanged(() => setPrints(readsPrints())), [])
  return prints
}
