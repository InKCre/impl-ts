import type { SolvedFile } from './schema'

export const fileFormatLabel: Record<SolvedFile['metadata']['format'], string> = {
  pdf: 'PDF',
  docx: 'DOCX',
  markdown: 'Markdown',
  org: 'Org',
  html: 'HTML',
  text: '纯文本',
}

export function fileName(path: string): string {
  return path.split('/').filter(Boolean).at(-1) || path
}
