export function selectPagesPreview(pull, repository, headSha) {
  if (
    pull.base.repo?.full_name !== repository ||
    pull.head.repo?.full_name !== repository ||
    pull.base.ref !== 'main'
  ) {
    throw new Error('Unexpected preview PR repository or target branch.')
  }
  if (!/^[a-f0-9]{40}$/.test(pull.head.sha) || (pull.state !== 'open' && pull.state !== 'closed')) {
    throw new Error('Invalid preview PR state or head.')
  }
  return pull.state === 'open' && pull.head.sha === headSha
}

export async function checkedPreviewPull(github, repo, runId) {
  const { data: run } = await github.rest.actions.getWorkflowRun({ ...repo, run_id: runId })
  if (run.name !== 'App checks' || run.path !== '.github/workflows/ci.yml') {
    throw new Error('Unexpected Pages preview validation workflow.')
  }
  const repository = `${repo.owner}/${repo.repo}`
  if (
    run.conclusion !== 'success' ||
    run.event !== 'pull_request' ||
    run.head_repository?.full_name !== repository
  ) {
    return
  }
  const { data: pulls } = await github.rest.repos.listPullRequestsAssociatedWithCommit({
    ...repo,
    commit_sha: run.head_sha,
  })
  return pulls.find(
    (pull) =>
      run.pull_requests.some(({ number }) => number === pull.number) &&
      pull.base.ref === 'main' &&
      pull.base.repo?.full_name === repository &&
      pull.head.repo?.full_name === repository &&
      selectPagesPreview(pull, repository, run.head_sha)
  )
}
