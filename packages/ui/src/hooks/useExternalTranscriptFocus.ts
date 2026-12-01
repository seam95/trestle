import * as React from 'react';

export function useExternalTranscriptFocus(
  rootRef: React.RefObject<HTMLElement | null>,
  focusEntryId: string | null | undefined,
  focusQuery: string | null | undefined,
  messages: readonly unknown[],
): void {
  React.useEffect(() => {
    const root = rootRef.current;
    if (!root || !focusEntryId) return;
    const escape = (value: string) => value.replace(/["\\]/g, '\\$&');
    const target = root.querySelector<HTMLElement>(`[data-entry-id="${escape(focusEntryId)}"]`)
      ?? root.querySelector<HTMLElement>(`[data-message-id="${escape(focusEntryId)}"]`);
    if (!target) return;
    target.scrollIntoView?.({ block: 'center' });
    target.setAttribute('data-search-hit', 'true');

    const query = focusQuery?.trim();
    if (query) {
      const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT);
      const nodes: Text[] = [];
      let node = walker.nextNode();
      while (node) {
        if (node.textContent?.toLowerCase().includes(query.toLowerCase())) {
          // SAFETY: SHOW_TEXT makes the walker yield text nodes only.
          nodes.push(node as Text);
        }
        node = walker.nextNode();
      }
      for (const textNode of nodes) {
        const text = textNode.textContent ?? '';
        const index = text.toLowerCase().indexOf(query.toLowerCase());
        if (index < 0) continue;
        const mark = document.createElement('mark');
        mark.textContent = text.slice(index, index + query.length);
        mark.setAttribute('data-search-query-hit', 'true');
        const after = textNode.splitText(index);
        after.splitText(query.length);
        after.parentNode?.replaceChild(mark, after);
      }
    }

    return () => {
      target.removeAttribute('data-search-hit');
      root.querySelectorAll('[data-search-query-hit="true"]').forEach((mark) => {
        const parent = mark.parentNode;
        if (!parent) return;
        parent.replaceChild(document.createTextNode(mark.textContent ?? ''), mark);
        parent.normalize();
      });
    };
  }, [focusEntryId, focusQuery, messages, rootRef]);
}
