export interface TextMatchRange {
  start: number;
  end: number;
}

interface FoldedText {
  folded: string;
  offsets: number[];
}

function foldWithOffsets(text: string): FoldedText {
  let folded = '';
  const offsets: number[] = [];
  for (let index = 0; index < text.length;) {
    const codePoint = text.codePointAt(index) ?? 0;
    const char = String.fromCodePoint(codePoint);
    const lower = char.toLowerCase();
    folded += lower;
    for (let unit = 0; unit < lower.length; unit += 1) offsets.push(index);
    index += char.length;
  }
  return { folded, offsets };
}

export function findTextRanges(text: string, terms: readonly string[]): TextMatchRange[] {
  const active = terms.filter((term) => term.length > 0);
  if (active.length === 0 || text.length === 0) return [];
  const { folded, offsets } = foldWithOffsets(text);
  const ranges: TextMatchRange[] = [];
  for (const term of active) {
    let from = 0;
    while (from <= folded.length - term.length) {
      const at = folded.indexOf(term, from);
      if (at < 0) break;
      const start = offsets[at] ?? 0;
      const last = offsets[at + term.length - 1] ?? start;
      ranges.push({ start, end: last + 1 });
      from = at + Math.max(1, term.length);
    }
  }
  ranges.sort((left, right) => left.start - right.start || right.end - left.end);
  const merged: TextMatchRange[] = [];
  for (const range of ranges) {
    const previous = merged[merged.length - 1];
    if (previous && range.start <= previous.end) {
      previous.end = Math.max(previous.end, range.end);
      continue;
    }
    merged.push({ ...range });
  }
  return merged;
}

function highlightSupported(): boolean {
  return typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight !== 'undefined';
}

export interface ChatSearchHighlighter {
  supported: boolean;
  paint: (ranges: readonly Range[], current?: Range | null) => void;
  clear: () => void;
}

export function createChatSearchHighlighter(name: string): ChatSearchHighlighter {
  const supported = highlightSupported();
  const matchHighlight = supported ? new Highlight() : null;
  const currentHighlight = supported ? new Highlight() : null;
  return {
    supported,
    paint: (ranges, current) => {
      if (!supported || !matchHighlight || !currentHighlight) return;
      matchHighlight.clear();
      for (const range of ranges) matchHighlight.add(range);
      currentHighlight.clear();
      if (current) currentHighlight.add(current);
      CSS.highlights.set(`${name}-matches`, matchHighlight);
      CSS.highlights.set(`${name}-current`, currentHighlight);
    },
    clear: () => {
      if (!supported) return;
      CSS.highlights.delete(`${name}-matches`);
      CSS.highlights.delete(`${name}-current`);
    },
  };
}

export function rangesInElement(root: HTMLElement, terms: readonly string[]): Range[] {
  if (typeof document === 'undefined') return [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const ranges: Range[] = [];
  let node = walker.nextNode();
  while (node) {
    if (node.nodeType === Node.TEXT_NODE && node.nodeValue) {
      for (const match of findTextRanges(node.nodeValue, terms)) {
        const range = document.createRange();
        range.setStart(node, match.start);
        range.setEnd(node, match.end);
        ranges.push(range);
      }
    }
    node = walker.nextNode();
  }
  return ranges;
}
