import React from 'react';

export type BtwComposerScope =
  | { owner: 'main' }
  | { owner: 'side'; parentSessionId: string };

export const BtwComposerOwnerContext = React.createContext<BtwComposerScope>({ owner: 'main' });
