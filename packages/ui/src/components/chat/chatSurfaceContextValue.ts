import React from 'react';

export type ChatSurfaceMode = 'default' | 'peek';

export const ChatSurfaceContext = React.createContext<ChatSurfaceMode>('default');
