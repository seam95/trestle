import React from 'react';
import { HighlightedCode } from '@/components/code/HighlightedCode';
import { Icon } from '@/components/icon/Icon';
import { Spinner } from '@/components/ui/spinner';
import { useI18n } from '@/lib/i18n';
import type { ReplyCommandRun } from '@/lib/chat/reply-command';
import { cn } from '@/lib/utils';
import { useRunningShell } from '@/sync/background-shells';
import { renderTerminalOutput } from '../message/parts/toolOutput';
import { keepTail, useShellOutput } from '../message/parts/useShellOutput';
import { useReplyCommand } from './useReplyCommand';

type Outcome = { kind: 'running' | 'finished' | 'stopped' } | { kind: 'failed'; code: number };

const outcomeOf = ({ shell, completion }: ReplyCommandRun): Outcome => {
  if (shell.status === 'running') return { kind: 'running' };
  if (shell.status === 'killed' || completion?.state === 'cancelled') return { kind: 'stopped' };
  const code = shell.exit ?? 0;
  return code === 0 ? { kind: 'finished' } : { kind: 'failed', code };
};

const TRANSPARENT: React.CSSProperties = { background: 'transparent', backgroundColor: 'transparent' };

const OUTCOME_LOOK = {
  running: { icon: null, className: 'text-muted-foreground' },
  finished: { icon: 'check', className: 'text-[var(--status-success)]' },
  stopped: { icon: 'stop', className: 'text-muted-foreground' },
  failed: { icon: 'error-warning', className: 'text-[var(--status-error)]' },
} as const;

function ReplyCommandOutput({ run }: { run: ReplyCommandRun }) {
  const { t } = useI18n();
  const { shell } = run;
  const running = shell.status === 'running';
  const tracked = useRunningShell(running ? shell.shellID : undefined);
  const live = useShellOutput(shell.shellID, tracked?.directory, running && tracked !== undefined);
  const outcome = outcomeOf(run);
  const raw = running || outcome.kind === 'stopped' ? live : keepTail(shell.output?.output ?? '');
  const output = React.useMemo(() => renderTerminalOutput(raw).trimEnd(), [raw]);
  const look = OUTCOME_LOOK[outcome.kind];

  const scroller = React.useRef<HTMLDivElement | null>(null);
  React.useLayoutEffect(() => {
    if (running && scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight;
  }, [output, running]);

  return (
    <div data-reply-command-output className="border-t border-[color-mix(in_srgb,var(--border)_70%,transparent)]">
      <div className={cn(
        'flex min-h-8 items-center gap-1.5 px-3 typography-meta',
        output && 'border-b border-[color-mix(in_srgb,var(--border)_70%,transparent)]',
        look.className,
      )}>
        {look.icon ? <Icon name={look.icon} className="size-3.5 shrink-0" /> : <Spinner className="size-3.5 shrink-0" />}
        <span>
          {outcome.kind === 'failed'
            ? t('markdownRenderer.code.run.failed', { code: outcome.code })
            : t(`markdownRenderer.code.run.${outcome.kind}`)}
        </span>
      </div>
      {output ? (
        <div
          ref={scroller}
          className="max-h-80 overflow-auto px-3 py-2.5 font-mono text-[length:var(--text-code)] text-foreground"
        >
          {running
            ? <pre className="m-0 whitespace-pre-wrap break-words">{output}</pre>
            : <HighlightedCode language="bash" code={output} style={TRANSPARENT} wrap />}
        </div>
      ) : null}
    </div>
  );
}

export type RenderedCommand = { output: React.ReactNode };

export function ReplyCommandCode({ reply, directory, source, children }: {
  reply: { sessionId: string; messageId: string };
  directory: string;
  source: string;
  children: (command: RenderedCommand) => React.ReactNode;
}) {
  const run = useReplyCommand(reply, directory, source);
  return children({
    output: run ? <ReplyCommandOutput key={run.shell.id} run={run} /> : null,
  });
}
