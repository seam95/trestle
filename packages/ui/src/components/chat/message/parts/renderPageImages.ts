const LOCAL_IMAGE_RE = /(["'`])((?:file:\/\/|\/(?!\/)|[A-Za-z]:[\\/])(?:(?!\1)[^<>\n])*?\.(?:png|jpe?g|gif|webp))\1|url\(\s*((?:file:\/\/|\/(?!\/)|[A-Za-z]:[\\/])[^"'`<>()\s]*?\.(?:png|jpe?g|gif|webp))\s*\)/gi

export function renderPageImageSources(html: string): string[] {
  const sources = new Set<string>()
  for (const match of html.matchAll(LOCAL_IMAGE_RE)) {
    const source = match[2] ?? match[3]
    if (source) sources.add(source)
  }
  return [...sources]
}

export function inlineRenderPageImages(html: string, images: ReadonlyMap<string, string>): string {
  return html.replace(LOCAL_IMAGE_RE, (match: string, quote: string | undefined, quoted: string | undefined, bare: string | undefined) => {
    const url = images.get(quoted ?? bare ?? '')
    if (!url) return match
    return quote ? `${quote}${url}${quote}` : `url(${url})`
  })
}
