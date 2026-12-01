type SessionToolMetadata = {
  displayName: string;
  category: 'ai';
  outputLanguage: 'text';
  inputFields: [];
};

export const SESSION_TODO_TOOL_METADATA = {
  todowrite: {
    displayName: 'Tasks',
    category: 'ai',
    outputLanguage: 'text',
    inputFields: [],
  },
} satisfies Record<string, SessionToolMetadata>;
