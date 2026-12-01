import React from 'react';
import type { WireBackgroundCommand } from '@pialo/contracts';
import { useI18n } from '@/lib/i18n';
import { toast } from '@/components/ui';
import { useBackgroundShellsStore } from '@/sync/background-shells';
import { stopBackgroundCommand, useBackgroundCommandStopping } from '@/sync/background-command-actions';
import type { ToolPartProps } from './types';
import { ToolPartContent } from './ToolPartContent';
import { toBackgroundCommandPart, inputCommandOf, type BackgroundCommandPhase } from '../backgroundCommandPart';
import { useBackgroundCommandOutput } from '@/hooks/useBackgroundCommandOutput';

const endedCommandOf = (ended: {
  id: string;
  command: string;
  startedAt: number;
  endedAt: number;
  exit?: number;
  status: string;
} | undefined): WireBackgroundCommand | undefined => {
  if (!ended || ended.status === 'unknown') return undefined;
  const status = ended.status === 'failed' || ended.status === 'timeout' || ended.status === 'killed'
    ? 'failed'
    : ended.status === 'stopped'
      ? 'stopped'
      : 'exited';
  const command: WireBackgroundCommand = {
    id: ended.id,
    command: ended.command,
    status,
    startedAt: ended.startedAt,
    endedAt: ended.endedAt,
    truncated: false,
  };
  if (ended.exit !== undefined) command.exitCode = ended.exit;
  return command;
};

export const BackgroundCommandToolPartContent: React.FC<ToolPartProps & { commandId: string }> = ({ commandId, ...props }) => {
  const { t } = useI18n();
  const running = useBackgroundShellsStore((state) => state.byId.get(commandId));
  const ended = useBackgroundShellsStore((state) => state.ended.get(commandId));
  const stopping = useBackgroundCommandStopping(commandId);
  const live = useBackgroundCommandOutput(props.part.sessionID, commandId, props.isExpanded);

  const endedCommand = endedCommandOf(ended);
  const phase = React.useMemo((): BackgroundCommandPhase => {
    if (running) return { kind: 'running', output: live.output };
    if (endedCommand) return { kind: 'ended', command: endedCommand, output: live.command?.status === endedCommand.status ? live.output : '' };
    if (live.command && live.command.status !== 'running') return { kind: 'ended', command: live.command, output: live.output };
    return { kind: 'unknown' };
  }, [endedCommand, live.command, live.output, running]);
  const command = phase.kind === 'ended' ? phase.command.command : running?.command ?? ended?.command ?? live.command?.command ?? inputCommandOf(props.part);
  const part = React.useMemo(
    () => toBackgroundCommandPart(props.part, phase, t('chat.toolPart.background.stoppedNotice')),
    [phase, props.part, t],
  );

  const stop = React.useCallback(() => {
    if (!running) return;
    void stopBackgroundCommand(props.part.sessionID, commandId).catch(() => {
      toast.error(t('chat.toolPart.background.stopFailed'));
    });
  }, [commandId, props.part.sessionID, running, t]);

  return (
    <ToolPartContent
      {...props}
      part={part}
      header={{
        label: endedCommand?.status === 'stopped' ? 'stopped' : 'background',
        durationUnknown: phase.kind === 'unknown',
        stop: running && !stopping ? { onStop: stop, ariaLabel: t('chat.toolPart.background.stop') } : undefined,
        command,
      }}
    />
  );
};
