import type { FileEntry } from '@zip.js/zip.js'
import { listArchive, readArchiveEntry } from './archive-content'
import { ReadingLimitError, textEncoding } from './file-content'

const XML_LIMIT = 2 * 1024 * 1024
const IMAGE_LIMIT = 8 * 1024 * 1024
const XHTML = 'http://www.w3.org/1999/xhtml'
const EPUB = 'http://www.idpf.org/2007/ops'
const IMAGE_TYPES = new Set(['image/gif', 'image/jpeg', 'image/png', 'image/webp', 'image/avif'])
const READING_TAGS = new Set(
  'abbr article b bdi bdo blockquote br caption cite code col colgroup dd del details dfn div dl dt em figcaption figure h1 h2 h3 h4 h5 h6 hr i ins kbd li mark ol p pre q rp rt ruby s samp section small span strong sub summary sup table tbody td tfoot th thead time tr u ul var wbr'.split(
    ' '
  )
)
const DROPPED_TAGS = new Set([
  'audio',
  'button',
  'embed',
  'head',
  'iframe',
  'object',
  'script',
  'style',
  'template',
  'video',
])

interface EpubResource {
  path: string
  type: string
  entry: FileEntry
}

export interface EpubBook {
  title: string
  chapters: { entry: FileEntry; title: string }[]
  resources: Map<string, EpubResource>
}

function unsafePathPart(part: string): boolean {
  return /[\\/:\p{Cc}]/u.test(part)
}

export function resolveEpubPath(base: string, href: string): string | undefined {
  const path = href.trim().split(/[?#]/u, 1)[0] ?? ''
  if (!path || path.startsWith('/')) return
  const result = base.split('/').slice(0, -1)
  for (const segment of path.split('/')) {
    try {
      const part = decodeURIComponent(segment)
      if (unsafePathPart(part)) return
      if (!part || part === '.') continue
      if (part === '..') {
        if (result.pop() === undefined) return
      } else result.push(part)
    } catch {
      return
    }
  }
  return result.join('/') || undefined
}

function elements(parent: Document | Element, name: string): Element[] {
  return Array.from(parent.getElementsByTagNameNS('*', name))
}

function text(element?: Element): string {
  return element?.textContent?.replace(/\s+/g, ' ').trim().slice(0, 240) ?? ''
}

async function readXml(entry: FileEntry, signal: AbortSignal): Promise<Document> {
  const bytes = await readArchiveEntry(entry, XML_LIMIT, signal)
  const xml = new TextDecoder(textEncoding(bytes), { fatal: true }).decode(bytes)
  if (/<!ENTITY\b/i.test(xml)) throw new Error('Unsupported XML entity')
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  if (elements(doc, 'parsererror').length) throw new Error('Invalid EPUB XML')
  return doc
}

export async function readEpub(bytes: Uint8Array, signal: AbortSignal): Promise<EpubBook> {
  const entries = new Map<string, FileEntry>()
  for (const entry of await listArchive(bytes, signal)) {
    if (entry.directory || entry.symlink) continue
    const parts = entry.filename.split('/')
    if (parts.some((part) => !part || part === '.' || part === '..' || unsafePathPart(part)))
      continue
    if (entries.has(entry.filename)) throw new Error('Ambiguous EPUB path')
    entries.set(entry.filename, entry)
  }

  const containerEntry = entries.get('META-INF/container.xml')
  if (!containerEntry) throw new Error('Missing EPUB container')
  const container = await readXml(containerEntry, signal)
  const packagePath = resolveEpubPath(
    '',
    elements(container, 'rootfile')[0]?.getAttribute('full-path') ?? ''
  )
  const packageEntry = packagePath && entries.get(packagePath)
  if (!packageEntry) throw new Error('Missing EPUB package')
  const book = await readXml(packageEntry, signal)
  const root = book.documentElement
  const metadata = Array.from(root.children).find((element) => element.localName === 'metadata')
  const manifest = Array.from(root.children).find((element) => element.localName === 'manifest')
  const spine = Array.from(root.children).find((element) => element.localName === 'spine')
  if (!manifest || !spine) throw new Error('Missing EPUB reading order')

  const itemById = new Map<string, EpubResource>()
  const resources = new Map<string, EpubResource>()
  let navigation: EpubResource | undefined
  for (const item of elements(manifest, 'item')) {
    const id = item.getAttribute('id')
    const path = resolveEpubPath(packageEntry.filename, item.getAttribute('href') ?? '')
    const type = item.getAttribute('media-type')
    const entry = path && entries.get(path)
    if (!id || !path || !type || !entry) continue
    const resource = { path, type, entry }
    itemById.set(id, resource)
    resources.set(path, resource)
    if (item.getAttribute('properties')?.split(/\s+/u).includes('nav')) navigation = resource
  }

  const labels = await readNavigation(
    navigation ?? itemById.get(spine.getAttribute('toc') ?? ''),
    signal
  )
  const chapters = elements(spine, 'itemref').flatMap((item) => {
    const resource = itemById.get(item.getAttribute('idref') ?? '')
    return resource?.type === 'application/xhtml+xml'
      ? [{ entry: resource.entry, title: labels.get(resource.path) ?? '' }]
      : []
  })
  if (!chapters.length) throw new Error('No readable EPUB chapters')

  return { title: metadata ? text(elements(metadata, 'title')[0]) : '', chapters, resources }
}

async function readNavigation(resource: EpubResource | undefined, signal: AbortSignal) {
  const labels = new Map<string, string>()
  if (!resource) return labels
  try {
    const doc = await readXml(resource.entry, signal)
    const toc = elements(doc, 'nav').find((nav) => nav.getAttributeNS(EPUB, 'type') === 'toc')
    const links = toc ? elements(toc, 'a') : elements(doc, 'navPoint')
    for (const link of links) {
      const href = toc
        ? link.getAttribute('href')
        : elements(link, 'content')[0]?.getAttribute('src')
      const path = resolveEpubPath(resource.path, href ?? '')
      const label = text(toc ? link : elements(link, 'navLabel')[0])
      if (path && label && !labels.has(path)) labels.set(path, label)
    }
  } catch {
    // The spine supplies a reading order when the optional table of contents is unavailable.
    signal.throwIfAborted()
  }
  return labels
}

export async function renderEpubChapter(
  book: EpubBook,
  index: number,
  signal: AbortSignal
): Promise<{ content: DocumentFragment; dispose: () => void }> {
  const chapter = book.chapters[index]
  if (!chapter) throw new Error('Missing EPUB chapter')
  const doc = await readXml(chapter.entry, signal)
  const body = doc.getElementsByTagNameNS(XHTML, 'body')[0] ?? elements(doc, 'body')[0]
  if (!body) throw new Error('Missing EPUB chapter body')

  const content = document.createDocumentFragment()
  const images: { element: HTMLImageElement; resource: EpubResource }[] = []
  let remainingNodes = 30_000

  function append(parent: DocumentFragment | HTMLElement, node: Node, depth: number): void {
    if (--remainingNodes < 0 || depth > 64) throw new ReadingLimitError()
    if (node.nodeType === Node.TEXT_NODE || node.nodeType === Node.CDATA_SECTION_NODE) {
      parent.append(node.textContent ?? '')
      return
    }
    if (!(node instanceof Element) || (node.namespaceURI && node.namespaceURI !== XHTML)) return
    const tag = node.localName.toLowerCase()
    if (DROPPED_TAGS.has(tag)) return
    if (tag === 'img') {
      const path = resolveEpubPath(chapter.entry.filename, node.getAttribute('src') ?? '')
      const resource = path && book.resources.get(path)
      const alt = node.getAttribute('alt') ?? ''
      if (!resource || !IMAGE_TYPES.has(resource.type) || images.length >= 32) {
        parent.append(alt)
        return
      }
      const element = document.createElement('img')
      element.alt = alt
      images.push({ element, resource })
      parent.append(element)
      return
    }

    // Every element is recreated here, with no publisher URLs, event handlers, or CSS.
    const element = READING_TAGS.has(tag) ? document.createElement(tag) : parent
    for (const child of node.childNodes) append(element, child, depth + 1)
    if (element !== parent) parent.append(element)
  }

  for (const node of body.childNodes) append(content, node, 0)
  const imageUrls = new Map<string, string>()
  const dispose = () => imageUrls.forEach((url) => URL.revokeObjectURL(url))
  let remainingImageBytes = 24 * 1024 * 1024
  try {
    for (const { element, resource } of images) {
      let url = imageUrls.get(resource.path)
      if (!url) {
        try {
          const bytes = await readArchiveEntry(
            resource.entry,
            Math.min(remainingImageBytes, IMAGE_LIMIT),
            signal
          )
          remainingImageBytes -= bytes.byteLength
          url = URL.createObjectURL(new Blob([bytes], { type: resource.type }))
          imageUrls.set(resource.path, url)
        } catch {
          signal.throwIfAborted()
          element.replaceWith(element.alt)
          continue
        }
      }
      element.src = url
    }
    signal.throwIfAborted()
    return { content, dispose }
  } catch (error) {
    dispose()
    throw error
  }
}
