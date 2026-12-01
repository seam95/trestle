import { describe, expect, test } from 'bun:test'

import { inlineRenderPageImages, renderPageImageSources } from './renderPageImages'

const PAGE = [
  '<img src="/Users/me/Screen Shot 1.png">',
  '<div style="background:url(/tmp/bg.webp)"></div>',
  '<div style="background:url( \'/tmp/quoted.jpg\' )"></div>',
  '<img src="//cdn.test/remote.png"><img src="https://cdn.test/remote.png"><img src="data:image/png;base64,AAAA">',
  '<script>const shot = `C:\\\\shots\\\\after.JPG`; const other = "file:///tmp/other.gif";</script>',
  '<img src="/a/b.png"><img src="/x/a/b.png"><img src="/a/b.png">',
].join('')

describe('renderPageImageSources', () => {
  test('finds the absolute local image paths a page names, once each, and no remote or inline ones', () => {
    expect(renderPageImageSources(PAGE)).toEqual([
      '/Users/me/Screen Shot 1.png',
      '/tmp/bg.webp',
      '/tmp/quoted.jpg',
      'C:\\\\shots\\\\after.JPG',
      'file:///tmp/other.gif',
      '/a/b.png',
      '/x/a/b.png',
    ])
  })

  test('discovers and inlines complete local paths in a script image map', () => {
    const page = `<script>const images = { a: '/tmp/a.png', b: '/tmp/b.png' }; image.src = images[key];</script>`
    expect(renderPageImageSources(page)).toEqual(['/tmp/a.png', '/tmp/b.png'])
    expect(inlineRenderPageImages(page, new Map([
      ['/tmp/a.png', 'data:image/png;base64,A'],
      ['/tmp/b.png', 'data:image/png;base64,B'],
    ]))).toBe('<script>const images = { a: \'data:image/png;base64,A\', b: \'data:image/png;base64,B\' }; image.src = images[key];</script>')
  })

  test('lists every image a page names, past twelve; the server decides what fits by weight', () => {
    const page = Array.from({ length: 19 }, (_, index) => `<img src="/tmp/${index}.png">`).join('')
    expect(renderPageImageSources(page)).toHaveLength(19)
  })

  test('reads a quoted path that holds a quote other than the one around it, as a folder name can', () => {
    const page = [
      '<img src="C:/preview/chef\'s/icon.png">',
      '<img src=\'C:/preview/chef"s/icon.png\'>',
      '<script>const shot = `/tmp/it\'s.png`;</script>',
    ].join('')
    expect(renderPageImageSources(page)).toEqual([
      "C:/preview/chef's/icon.png",
      'C:/preview/chef"s/icon.png',
      "/tmp/it's.png",
    ])
  })

  test('needs the closing quote of the string it opened, so prose before a path is not one', () => {
    expect(renderPageImageSources('<p>Don\'t look at /tmp/a.png here</p>')).toEqual([])
    expect(renderPageImageSources('<img src="/tmp/unclosed.png')).toEqual([])
  })
})

describe('inlineRenderPageImages', () => {
  test('swaps each loaded path for its data URL and leaves the rest as written', () => {
    const images = new Map([
      ['/tmp/bg.webp', 'data:image/webp;base64,BG'],
      ['/a/b.png', 'data:image/png;base64,AB'],
    ])
    const inlined = inlineRenderPageImages('<div style="background:url(/tmp/bg.webp)"></div><img src="/a/b.png"><img src="/x/a/b.png"><img src="/a/b.png">', images)
    expect(inlined).toBe('<div style="background:url(data:image/webp;base64,BG)"></div><img src="data:image/png;base64,AB"><img src="/x/a/b.png"><img src="data:image/png;base64,AB">')
  })

  test('keeps the quotes around a path that holds a quote of its own', () => {
    const inlined = inlineRenderPageImages('<img src="C:/preview/chef\'s/icon.png">', new Map([
      ["C:/preview/chef's/icon.png", 'data:image/png;base64,AA'],
    ]))
    expect(inlined).toBe('<img src="data:image/png;base64,AA">')
  })
})
