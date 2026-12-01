import React from 'react';
import { Icon } from '@/components/icon/Icon';


type SessionRowTooltipBodyProps = {
  sessionTitle: string;
  updatedLabel: string;
  compactUpdatedLabel: string;
  projectLabel: string | null;
  branchLabel: string | null;
};

export function SessionRowTooltipBody({
  sessionTitle,
  updatedLabel,
  compactUpdatedLabel,
  projectLabel,
  branchLabel,
}: SessionRowTooltipBodyProps): React.ReactNode {
  return (
    <div className="flex min-w-44 flex-col gap-1.5 text-start text-xs">
      <div className="flex items-center justify-between gap-3">
        <span dir="auto" className="tr-ui-start-align min-w-0 truncate font-medium text-foreground">{sessionTitle}</span>
        <span className="flex-shrink-0 text-muted-foreground" title={updatedLabel}>{compactUpdatedLabel}</span>
      </div>
      {projectLabel ? (
        <div className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
          <Icon name="folder" className="h-3 w-3 flex-shrink-0" />
          <span className="min-w-0 truncate">{projectLabel}</span>
        </div>
      ) : null}
      {branchLabel ? (
        <div className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
          <Icon name="git-branch" className="h-3 w-3 flex-shrink-0" />
          <span className="min-w-0 truncate">{branchLabel}</span>
        </div>
      ) : null}
    </div>
  );
}
