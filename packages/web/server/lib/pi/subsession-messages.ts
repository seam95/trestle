export interface SubsessionFirstMessageInput {
  prompt: string;
  background?: string | undefined;
}

export function formatSubsessionFirstMessage(input: SubsessionFirstMessageInput): string {
  const head = `Task (from the session that started this one):\n\n${input.prompt}`;
  return input.background === undefined || input.background.length === 0
    ? head
    : `${head}\n\nBackground:\n${input.background}`;
}

export function formatHandOffTask(remainingPlan: string): string {
  return `Continue the task you were in the middle of in this conversation — it was handed off to you so the user could keep talking in the original session. Pick up where the work stopped and finish it. If this session runs in its own fresh worktree, uncommitted edits from before the hand-off stayed in the original checkout.\n\nRemaining plan:\n${remainingPlan}`;
}

export function formatProposalStartedNote(input: { title: string; sessionId: string; name?: string | undefined }): string {
  return `The user started your proposed session "${input.title}" (${input.sessionId}, name: ${input.name ?? input.sessionId}). It runs on its own; you will get a note here when its turn ends.`;
}
