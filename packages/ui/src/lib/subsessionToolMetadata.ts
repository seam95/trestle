type SubsessionToolMetadata = {
  displayName: string;
  category: 'ai';
  outputLanguage: 'markdown';
  inputFields: {
    key: string;
    label: string;
    type: 'text';
  }[];
};

export const SUBSESSION_TOOL_METADATA = {
  start_session: {
    displayName: 'Start Session',
    category: 'ai',
    outputLanguage: 'markdown',
    inputFields: [
      { key: 'title', label: 'Title', type: 'text' },
      { key: 'prompt', label: 'Instructions', type: 'text' },
      { key: 'name', label: 'Name', type: 'text' }
    ]
  },
  hand_off_to_session: {
    displayName: 'Hand Off Task',
    category: 'ai',
    outputLanguage: 'markdown',
    inputFields: [
      { key: 'title', label: 'Title', type: 'text' },
      { key: 'remaining_plan', label: 'Remaining Plan', type: 'text' }
    ]
  },
  dismiss_task: {
    displayName: 'Dismiss Proposal',
    category: 'ai',
    outputLanguage: 'markdown',
    inputFields: [
      { key: 'task_id', label: 'Proposal', type: 'text' },
      { key: 'reason', label: 'Reason', type: 'text' }
    ]
  },
  session_list: {
    displayName: 'Linked Sessions',
    category: 'ai',
    outputLanguage: 'markdown',
    inputFields: []
  },
  session_read: {
    displayName: 'Read Session',
    category: 'ai',
    outputLanguage: 'markdown',
    inputFields: [
      { key: 'target', label: 'Target', type: 'text' }
    ]
  },
  session_send: {
    displayName: 'Message Session',
    category: 'ai',
    outputLanguage: 'markdown',
    inputFields: [
      { key: 'target', label: 'Target', type: 'text' },
      { key: 'message', label: 'Message', type: 'text' }
    ]
  }
} satisfies Record<string, SubsessionToolMetadata>;
