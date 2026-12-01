import type { UIStoreSlice } from './types';
import type { SubsessionNewTaskPrompt } from '@pialo/contracts';

export const createAgentActions: UIStoreSlice<
  | 'setAgentControlToolEnabled'
  | 'setAgentScheduleToolEnabled'
  | 'setAgentKnowledgeToolEnabled'
  | 'setAgentTodosToolEnabled'
  | 'setPermissionDefaultMode'
  | 'setAgentNotifyToolEnabled'
  | 'setAgentTerminalToolEnabled'
  | 'setAgentRenderToolEnabled'
  | 'setAgentBackgroundCommandsToolEnabled'
  | 'setSubsessionNewTaskPrompt'
  | 'setProjectContextTab'
  | 'openProjectKnowledgePlan'
  | 'clearProjectKnowledgePlanRequest'
> = (set, get) => ({
  setAgentControlToolEnabled: (value) => {
    set({ agentControlToolEnabled: value });
  },

  setAgentScheduleToolEnabled: (value) => {
    set({ agentScheduleToolEnabled: value });
  },

  setAgentKnowledgeToolEnabled: (value) => {
    set({ agentKnowledgeToolEnabled: value });
  },

  setAgentTodosToolEnabled: (value) => {
    set({ agentTodosToolEnabled: value });
  },

  setPermissionDefaultMode: (value) => {
    set({ permissionDefaultMode: value });
  },

  setAgentNotifyToolEnabled: (value) => {
    set({ agentNotifyToolEnabled: value });
  },

  setAgentTerminalToolEnabled: (value) => {
    set({ agentTerminalToolEnabled: value });
  },

  setAgentRenderToolEnabled: (value) => {
    set({ agentRenderToolEnabled: value });
  },

  setAgentBackgroundCommandsToolEnabled: (value) => {
    set({ agentBackgroundCommandsToolEnabled: value });
  },

  setSubsessionNewTaskPrompt: (value: SubsessionNewTaskPrompt) => {
    set({ subsessionNewTaskPrompt: value });
  },

  setProjectContextTab: (value) => {
    set({ projectContextTab: value });
  },

  openProjectKnowledgePlan: (directory, projectContextId, planId) => {
    set({ projectContextTab: 'plans', projectKnowledgePlanRequest: { projectContextId, planId } });
    get().openContextPanelTab(directory, { mode: 'notes' });
  },

  clearProjectKnowledgePlanRequest: () => {
    set({ projectKnowledgePlanRequest: null });
  },
});
