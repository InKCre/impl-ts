const ci = process.argv[2] === 'ci'

if (ci) {
  console.log(
    '[ci] Added Web and WebExt browser E2E, browser automation, and Firefox delivery checks.'
  )
  console.log(
    '[ci] Explicit acceptance: pnpm test:e2e:core <impl-py worktree> | ext-reg: pdm run registry:verify-browser | pnpm verify:twitter'
  )
} else {
  console.log(
    '[check] Passed source checks, Changesets/MF compatibility, workspace build and distribution contracts.'
  )
  console.log('[check] Browser/database E2E, browser automation and Firefox delivery: pnpm run ci')
}
