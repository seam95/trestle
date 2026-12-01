import type { Metadata, Part } from '@/lib/pi/model';
import { changeRequestCheckSource, changeRequestCommentSource, readContextPart, type ContextPartPayload } from './contextParts';
import { extractTerminalContexts } from './terminalContext';

function quoteContext(source: string, body: string, comment: string, codeLanguage?: string): string {
  let content = body;
  if (codeLanguage !== undefined) {
    let fenceLength = 3;
    for (const match of content.matchAll(/`+/g)) fenceLength = Math.max(fenceLength, match[0].length + 1);
    const fence = '`'.repeat(fenceLength);
    content = `${fence}${codeLanguage.replace(/[^\w+#.-]/g, '')}\n${content}\n${fence}`;
  }
  const quote = content.split('\n').map((line) => `> ${line}`).join('\n');
  return `${source}\n\n${quote}${comment.trim() ? `\n\n**User comment:**\n\n${comment}` : ''}`;
}

function formatContext(payload: ContextPartPayload, originalText: string): string {
  switch (payload.kind) {
    case 'code-comment':
      return quoteContext(
        `Quoted from \`${payload.fileLabel}\`, lines ${payload.startLine}-${payload.endLine}${payload.side ? `, ${payload.side}` : ''}:`,
        payload.code, payload.text, payload.language,
      );
    case 'file-quote':
      return quoteContext(
        `Quoted from \`${payload.fileLabel}\`${payload.startLine != null ? `, lines ${payload.startLine}-${payload.endLine ?? payload.startLine}` : ''}:`,
        payload.quote, payload.text,
      );
    case 'chat-quote':
      return quoteContext('Quoted from an earlier message:', payload.quote, payload.text);
    case 'browser-annotation':
      return quoteContext(`Browser annotation on ${payload.pageUrl}:`, payload.prompt, payload.text);
    case 'pr-comment':
      return quoteContext(`${changeRequestCommentSource(payload.provider)}, ${payload.label}:`, payload.body, payload.text);
    case 'pr-check':
      return quoteContext(`${changeRequestCheckSource(payload.provider)}, ${payload.label}:`, payload.output, payload.text, '');
    case 'terminal':
      return quoteContext(`Terminal ${payload.terminalLabel}, lines ${payload.startLine}-${payload.endLine}:`, payload.output, '', '');
    case 'repository-issue':
    case 'repository-discussion':
    case 'change-request':
    case 'tracker-item':
    case 'guest-issue':
    case 'guest-pr':
    case 'session':
    case 'session-message':
    case 'shared-page':
      return originalText;
  }
}

export function formatMessageText(
  parts: readonly Part[],
  options: { user?: boolean } = {},
): string {
  const blocks: string[] = [];
  for (const part of parts) {
    if (part.type !== 'text') continue;
    const context = options.user ? readContextPart(part) : null;
    if (context) {
      blocks.push(formatContext(context, part.text));
      continue;
    }
    if (!options.user) {
      blocks.push(part.text);
      continue;
    }
    const terminal = extractTerminalContexts(part.text);
    blocks.push(terminal.visibleText);
    for (const item of terminal.contexts) {
      blocks.push(quoteContext(`Terminal ${item.terminalLabel}, lines ${item.startLine}-${item.endLine}:`, item.text, '', ''));
    }
  }
  return blocks.map((block) => block.trim()).filter(Boolean).join('\n\n');
}

export function formatContextMessage(
  message: { text: string; metadata?: Metadata },
): string {
  const payload = readContextPart(message);
  return payload ? formatContext(payload, message.text) : message.text;
}
