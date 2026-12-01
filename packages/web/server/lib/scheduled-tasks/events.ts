export const scheduledTaskRanEvent = (event: {
  projectId: string;
  taskId: string;
  ranAt: number;
  status: 'running' | 'sent' | 'success' | 'error';
  sessionId?: string | undefined;
}) => ({
  type: 'pialo:scheduled-task-ran',
  properties: {
    projectId: event.projectId,
    taskId: event.taskId,
    ranAt: event.ranAt,
    status: event.status,
    sessionId: event.sessionId ?? null,
  },
});
