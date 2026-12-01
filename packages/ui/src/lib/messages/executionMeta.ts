const EXECUTION_FORK_CONTENT_PREFACE =
    "This message below comes from an AI agent in another session. Here is the content of the message:";

export const composeForkSessionMessage = (instructions: string, assistantContent: string): string =>
    `${instructions.trim()}\n\n${EXECUTION_FORK_CONTENT_PREFACE}\n${assistantContent}`;
