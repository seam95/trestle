import { isString } from '../shared/object-guards.js';

export type ActivitySettings = {
  activityRenderMode?: 'collapsed' | 'summary' | 'compact' | 'standard' | 'detailed' | 'verbose';
  activityCollapseTiming?: 'completion' | 'next-input';
};

type ActivitySettingsCandidate = {
  activityRenderMode?: unknown;
  activityCollapseTiming?: unknown;
};

export const sanitizeActivitySettings = (candidate: ActivitySettingsCandidate, result: ActivitySettings): void => {
  if (isString(candidate.activityRenderMode)) {
    const mode = candidate.activityRenderMode.trim();
    if (mode === 'collapsed' || mode === 'summary' || mode === 'compact'
      || mode === 'standard' || mode === 'detailed' || mode === 'verbose') {
      result.activityRenderMode = mode;
    }
  }
  if (isString(candidate.activityCollapseTiming)) {
    const timing = candidate.activityCollapseTiming.trim();
    if (timing === 'completion' || timing === 'next-input') {
      result.activityCollapseTiming = timing;
    }
  }
};
