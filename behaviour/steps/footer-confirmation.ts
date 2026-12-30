import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'
import type { Header } from '../harness/header.ts'

export const footerConfirmationSteps = defineSteps<Header>((define) => {
  define('changing a footer action or arming another cancels confirmation and holding Enter cannot confirm', () => {
    const result = Bun.spawnSync(['bun', 'behaviour/harness/footerConfirmation.tsx'])
    if (result.exitCode) throw Error(result.stderr.toString())
  })
})
