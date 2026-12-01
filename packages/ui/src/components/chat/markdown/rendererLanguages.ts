import type { MarkdownPresentation } from './MarkdownPresentationContext';

export const drawsInRenderer = (
  language: string,
  uiBlocks: boolean | undefined,
  purpose: MarkdownPresentation['purpose'],
): boolean => language === 'mermaid' || (language === 'openui-lang' && (uiBlocks === true || purpose === 'image'));
