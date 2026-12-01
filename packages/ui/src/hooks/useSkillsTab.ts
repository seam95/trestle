import React from 'react';

export type SkillsTab = 'skills' | 'prompts';

interface JumpRequest {
  page: string;
  itemId?: string | null;
}

export function useSkillsTab(jumpRequest: JumpRequest | null | undefined): readonly [SkillsTab, (tab: SkillsTab) => void] {
  const [tab, setTab] = React.useState<SkillsTab>('skills');

  React.useEffect(() => {
    if (jumpRequest?.page !== 'skills.installed') return;
    if (jumpRequest.itemId?.startsWith('prompts.')) setTab('prompts');
    else if (jumpRequest.itemId?.startsWith('skills.')) setTab('skills');
  }, [jumpRequest]);

  return [tab, setTab] as const;
}
