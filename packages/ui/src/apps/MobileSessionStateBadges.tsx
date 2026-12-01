import React from 'react';

import { Icon } from '@/components/icon/Icon';
import { useI18n } from '@/lib/i18n';
import type { PendingRequests } from './usePendingRequests';

export const MobileSessionPendingBadges: React.FC<PendingRequests> = ({ hasPermission, hasForm }) => {
  const { t } = useI18n();
  if (!hasPermission && !hasForm) return null;
  return (
    <>
      {hasPermission ? (
        <span
          className="inline-flex shrink-0 items-center text-status-warning"
          aria-label={t('sessions.sidebar.session.status.permissionRequired')}
        >
          <Icon name="shield" className="size-3" />
        </span>
      ) : null}
      {hasForm ? (
        <span
          className="inline-flex shrink-0 items-center text-status-warning"
          aria-label={t('sessions.sidebar.session.status.questionPending')}
        >
          <Icon name="question" className="size-3" />
        </span>
      ) : null}
    </>
  );
};
