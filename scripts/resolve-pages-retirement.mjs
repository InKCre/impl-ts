const signalPath = '.github/workflows/pages-preview-closed.yml'

function positivePullNumber(value) {
  const number = Number(value)
  if (!Number.isSafeInteger(number) || number < 1) {
    throw new Error('A positive pull-request number is required.')
  }
  return number
}

export async function resolveRetirement(github, context) {
  if (context.eventName === 'workflow_dispatch') {
    return { pullNumber: positivePullNumber(context.payload.inputs.pull_number) }
  }

  const repository = `${context.repo.owner}/${context.repo.repo}`
  const { data: run } = await github.rest.actions.getWorkflowRun({
    ...context.repo,
    run_id: context.payload.workflow_run.id,
  })
  const expectedWorkflow = run.path === signalPath && run.name === 'Pages preview closed'
  const successfulClose = run.event === 'pull_request' && run.conclusion === 'success'
  const internalRun = run.head_repository?.full_name === repository
  if (!expectedWorkflow || !successfulClose || !internalRun) {
    throw new Error('Cleanup requires a successful internal Pages preview close signal.')
  }

  const match = /^Pages preview closed for PR #(\d+)$/.exec(run.display_title)
  if (!match) {
    throw new Error('The close signal does not identify a pull request.')
  }
  return {
    pullNumber: positivePullNumber(match[1]),
    headSha: run.head_sha,
    headBranch: run.head_branch,
  }
}

export async function isClosedPreview(github, context, signal) {
  const { data: pull } = await github.rest.pulls.get({
    ...context.repo,
    pull_number: signal.pullNumber,
  })
  const repository = `${context.repo.owner}/${context.repo.repo}`
  const internalMainPull =
    pull.base.ref === 'main' &&
    pull.base.repo.full_name === repository &&
    pull.head.repo?.full_name === repository
  if (context.eventName === 'workflow_dispatch') {
    if (!internalMainPull || pull.state !== 'closed') {
      throw new Error('Cleanup requires a closed same-repository PR targeting main.')
    }
    return true
  }

  return (
    internalMainPull &&
    pull.state === 'closed' &&
    pull.head.ref === signal.headBranch &&
    pull.head.sha === signal.headSha
  )
}
