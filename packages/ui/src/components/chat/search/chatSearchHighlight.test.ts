import { describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';

import { createChatSearchHighlighter, findTextRanges, rangesInElement } from './chatSearchHighlight';

describe('chat search ranges', () => {
  test('finds every case-insensitive occurrence and merges overlaps', () => {
    expect(findTextRanges('Needle in the needle stack', ['needle'])).toEqual([
      { start: 0, end: 6 },
      { start: 14, end: 20 },
    ]);
    expect(findTextRanges('auth token and token', ['auth token', 'token'])).toEqual([
      { start: 0, end: 10 },
      { start: 15, end: 20 },
    ]);
  });

  test('maps a folded character back to the original text', () => {
    const text = 'İstanbul needle';
    const ranges = findTextRanges(text, ['needle']);
    expect(ranges).toEqual([{ start: 9, end: 15 }]);
    expect(text.slice(9, 15)).toBe('needle');
    expect(findTextRanges('İ', ['i̇'])).toEqual([{ start: 0, end: 1 }]);
  });

  test('walks text nodes and keeps ranges inside the element', () => {
    const window = new Window();
    const previousDocument = globalThis.document;
    const previousNode = globalThis.Node;
    const previousNodeFilter = globalThis.NodeFilter;
    Object.defineProperty(globalThis, 'document', { configurable: true, value: window.document });
    Object.defineProperty(globalThis, 'Node', { configurable: true, value: window.Node });
    Object.defineProperty(globalThis, 'NodeFilter', { configurable: true, value: window.NodeFilter });
    try {
      const host = document.createElement('div');
      host.innerHTML = '<p>first needle</p><p>second <strong>needle</strong></p>';
      const ranges = rangesInElement(host, ['needle']);
      expect(ranges).toHaveLength(2);
      expect(ranges.map((range) => range.toString())).toEqual(['needle', 'needle']);
    } finally {
      Object.defineProperty(globalThis, 'document', { configurable: true, value: previousDocument });
      Object.defineProperty(globalThis, 'Node', { configurable: true, value: previousNode });
      Object.defineProperty(globalThis, 'NodeFilter', { configurable: true, value: previousNodeFilter });
    }
  });

  test('clear is safe when the Custom Highlight API is missing', () => {
    const highlighter = createChatSearchHighlighter('test');
    highlighter.clear();
    highlighter.paint([], null);
    expect(highlighter.supported).toBe(false);
  });
});
