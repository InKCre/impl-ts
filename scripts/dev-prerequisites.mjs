import { spawnSync } from 'node:child_process'

export const svcInstallHelp =
  'SVC must be on PATH. Install it with python3 -m pip install sustainable-vibe-coding, then rerun the dev command. https://github.com/xiaoland/svc/blob/main/USER_MANUAL.md#安装与初始化-cli'

const toolHelp = {
  svc: svcInstallHelp,
  pdm: 'Install PDM from https://pdm-project.org/latest/#installation and install the selected Core worktree dependencies.',
  docker: 'Start Docker with the Compose plugin, or select an SSH provider in svc.local.json.',
  ssh: 'Make the OpenSSH client available on PATH to use the SSH database provider.',
  tar: 'Make tar available on PATH to use the SSH database provider.',
}

export function requireTool(command, args = ['--version']) {
  const result = spawnSync(command, args, { stdio: 'ignore', timeout: 5000 })
  if (result.status !== 0) throw new Error(toolHelp[command])
}

export function checkDatabaseTools(provider) {
  if (provider.kind === 'local') {
    requireTool('docker')
    requireTool('docker', ['compose', 'version', '--short'])
  }
  if (provider.kind === 'ssh') {
    requireTool('ssh', ['-V'])
    requireTool('tar')
  }
}
