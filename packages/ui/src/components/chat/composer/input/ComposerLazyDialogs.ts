import React from 'react';
import { lazyWithChunkRecovery } from '@/lib/chunkLoadRecovery';

export const ToolOutputDialog: React.LazyExoticComponent<typeof import('../../message/ToolOutputDialog').default> = lazyWithChunkRecovery(() => import('../../message/ToolOutputDialog'));
