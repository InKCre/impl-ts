// Called by the trusted controller immediately before handing the artifact to Pages.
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
