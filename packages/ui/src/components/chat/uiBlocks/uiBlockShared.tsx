import * as React from 'react'
import { Textarea } from '@/components/ui/textarea'

import { useEffectiveDirectory } from '@/hooks/useEffectiveDirectory'
import { cn } from '@/lib/utils'

import { MarkdownContent } from '../MarkdownRenderer'
import { MarkdownPresentationContext } from '../markdown/MarkdownPresentationContext'


function Markdown({ source, className }: { source?: string; className?: string }) {
  const presentation = React.useContext(MarkdownPresentationContext);
  if (presentation?.purpose === 'image') {
    return source ? <MarkdownContent content={source} purpose="image" theme={presentation.theme}
      preparedHighlights={presentation.preparedHighlights} onExportCode={presentation.onExportCode}
      className={cn('tr-ui-block-text', className)}
    /> : null;
  }
  return <ScreenMarkdown source={source} className={className} />;
}

function ScreenMarkdown({ source, className }: { source?: string; className?: string }) {
  const directory = useEffectiveDirectory() ?? '';
  if (!source) return null;
  return <MarkdownContent content={source} mode="static" settled directory={directory} className={cn('tr-ui-block-text', className)} />;
}
function CardTitle({ title, className }: { title: string; className?: string }) {
  return <Markdown source={title} className={cn('tr-ui-block-title font-medium', className)} />
}

function ShortTextarea(props: React.ComponentProps<typeof Textarea>) {
  return <Textarea {...props} />
}

export { Markdown, ScreenMarkdown, CardTitle, ShortTextarea }
