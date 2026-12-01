import { SharedTrustConfirmDialog } from '@/components/projects/SharedTrustConfirmDialog';
import { OperatorChildrenDoneDialog } from '@/components/session/OperatorChildrenDoneDialog';
import { PiSubagentTranscriptDialog } from '@/components/chat/subagents/PiSubagentTranscriptDialog';

export const GlobalQuestionDialogs = () => (
  <>
    <SharedTrustConfirmDialog />
    <OperatorChildrenDoneDialog />
    <PiSubagentTranscriptDialog />
  </>
);
