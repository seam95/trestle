import * as React from 'react'

import { useEffectiveDirectory } from '@/hooks/useEffectiveDirectory'
import type { ToolPart } from '@/lib/pi/model'
import {
  inlineRenderPageImages,
  renderPageImageSources,
} from '@/components/chat/message/parts/renderPageImages'
import { prepareLocalMarkdownImages, loadPreparedImageAsDataUrl } from '@/components/chat/markdown/markdownImageAssets'

const PAGE_IMAGE_BUDGET_BYTES = 25 * 1024 * 1024

async function loadRenderPageImages({ sources, sessionId, messageId, callId, directory, signal }: {
  sources: string[]
  sessionId: string
  messageId: string
  callId: string
  directory: string
  signal: AbortSignal
}): Promise<Map<string, string>> {
  const images = new Map<string, string>()
  const prepared = await prepareLocalMarkdownImages({ sources, directory, sessionId, messageId, callId, signal })
  let shownBytes = 0
  for (const source of sources) {
    const image = prepared.get(source)
    if (image?.status !== 'ready') continue
    const url = await loadPreparedImageAsDataUrl(image, directory, signal).catch(() => null)
    if (url === null) continue
    const bytes = Math.floor((url.length - url.indexOf(',') - 1) * 3 / 4)
    if (shownBytes + bytes > PAGE_IMAGE_BUDGET_BYTES) break
    shownBytes += bytes
    images.set(source, url)
  }
  return images
}

const MAX_REMEMBERED_CHARACTERS = 100 * 1024 * 1024
const rememberedPages = new Map<string, { html: string; inlined: string }>()
let rememberedCharacters = 0

const forgetPage = (partId: string) => {
  const page = rememberedPages.get(partId)
  if (!page) return
  rememberedPages.delete(partId)
  rememberedCharacters -= page.inlined.length
}

const rememberPage = (partId: string, html: string, inlined: string) => {
  forgetPage(partId)
  rememberedPages.set(partId, { html, inlined })
  rememberedCharacters += inlined.length
  for (const oldest of rememberedPages.keys()) {
    if (rememberedCharacters <= MAX_REMEMBERED_CHARACTERS || oldest === partId) break
    forgetPage(oldest)
  }
}

export function useRenderPageHtml(part: ToolPart, html: string): string | null {
  const directory = useEffectiveDirectory() ?? ''
  const sources = React.useMemo(() => renderPageImageSources(html), [html])
  const [loaded, setLoaded] = React.useState(() => rememberedPages.get(part.id) ?? null)
  const { id: partId, sessionID: sessionId, messageID: messageId, callID: callId, entryID } = part
  const entryId = entryID ?? messageId

  React.useEffect(() => {
    if (sources.length === 0) return
    const remembered = rememberedPages.get(partId)
    if (remembered?.html === html) {
      setLoaded(remembered)
      return
    }
    const controller = new AbortController()
    loadRenderPageImages({ sources, sessionId, messageId: entryId, callId, directory, signal: controller.signal })
      .catch(() => new Map<string, string>())
      .then((images) => {
        if (controller.signal.aborted) return
        if (images.size === 0) return
        const page = { html, inlined: inlineRenderPageImages(html, images) }
        rememberPage(partId, page.html, page.inlined)
        setLoaded(page)
      })
    return () => controller.abort()
  }, [callId, directory, entryId, html, partId, sessionId, sources])

  if (sources.length === 0) return html
  return loaded?.html === html ? loaded.inlined : null
}
