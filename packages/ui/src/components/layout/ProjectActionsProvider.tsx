import React from 'react';
import { useProjectActionsContext } from '@/hooks/useProjectActionsContext';
import { ProjectActionsScope } from './ProjectActionsScope';

export const ProjectActionsProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const context = useProjectActionsContext();
  const projectRef = context?.projectRef ?? null;
  const directory = context?.directory ?? '';
  return (
    <ProjectActionsScope projectRef={projectRef} directory={directory}>
      {children}
    </ProjectActionsScope>
  );
};
