import type { SessionStateRecord } from '@pialo/contracts';
import { sessionParentId } from '../session-lineage.js';
import { genericNotificationTitle, truncateNotificationText } from './message.js';
import { hasErrorMessage, isJsonObject, isNumber, isString } from './inputs.js';
import { createNeedsInputTracker, type NeedsInputNotification } from './needs-input.js';
import type { JsonValue, NotificationPayload, StoredSessionMetadata } from './contracts.js';
import type { createNotificationEmitterRuntime } from './emitter-runtime.js';
import type { createApnsRuntime } from './apns-runtime.js';
import type { createPushRuntime } from './push-runtime.js';
import type { NotificationMessageSettings } from './message.js';
import {
  notificationTexts,
  renderNotificationText,
} from './template-locales.js';

type NotificationKind = 'ready' | 'error' | 'question' | 'permission';
type PushOptions = NonNullable<Parameters<ReturnType<typeof createPushRuntime>['sendPushToAllUiSessions']>[1]>;
type WindowFocusResolver = () => boolean;
type JsonField = JsonValue | undefined;

interface PushClaim {
  sessionId: JsonValue;
  cause: JsonValue;
  native: boolean;
  nid: JsonValue;
  skipTurnStart?: boolean;
}

interface PushTagsState {
  open: [JsonValue, PushClaim][];
  cleared: [JsonValue, JsonValue][];
}

interface TriggerPushPayload {
  title: string;
  body: string;
  tag: string;
  clear?: JsonValue[];
  data: {
    url: string;
    type: NotificationKind;
    sessionId?: string | undefined;
    sessionName?: string;
    nid?: JsonValue;
  };
}

interface SessionSummaryForNotification {
  title?: string;
  modelLabel?: string;
}

interface NotificationTriggerSettings extends NotificationMessageSettings {
  locale?: JsonField;
  nativeNotificationsEnabled?: JsonField;
  notifyOnCompletion?: JsonField;
  notifyOnError?: JsonField;
  notifyOnQuestion?: JsonField;
}

export interface NotificationTriggerDependencies {
  readSettingsFromDisk: () => Promise<NotificationTriggerSettings>;
  prepareNotificationLastMessage: typeof import('./message.js').prepareNotificationLastMessage;
  emitDesktopNotification: ReturnType<typeof createNotificationEmitterRuntime>['emitDesktopNotification'];
  broadcastUiNotification: ReturnType<typeof createNotificationEmitterRuntime>['broadcastUiNotification'];
  sendPushToAllUiSessions?: (payload: TriggerPushPayload, options: PushOptions) => PromiseLike<void> | void;
  sendApnsToAllUiSessions?: ReturnType<typeof createApnsRuntime>['sendApnsToAllUiSessions'];
  clearApnsNotifications?: ReturnType<typeof createApnsRuntime>['clearApnsNotifications'] | null;
  onTagsCleared?: (tags: string[]) => void;
  getHostGeneration?: () => number;
  openPushTagsStore?: { read: () => Promise<JsonValue>; write: (state: PushTagsState) => Promise<void> } | null;
  isAnyInteractiveClientVisible?: () => boolean;
  isAnyUiVisible?: () => boolean;
  readSessionMetadata?: ((sessionId: string) => Promise<StoredSessionMetadata | undefined>) | null;
  readSessionSummary?: ((sessionId: string, directory: string) => Promise<SessionSummaryForNotification | null>) | null;
  readLastAssistantText?: ((directory: string, sessionId: string, maxLength: number) => Promise<string>) | null;
  getIsWindowFocused?: WindowFocusResolver | null;
}

const jsonField = (value: JsonField | StoredSessionMetadata, key: string): JsonField => isJsonObject(value) ? value[key] : undefined;
const isJsonArray = (value: JsonField): value is JsonValue[] => Array.isArray(value);
const errorMessage = (cause: unknown) => hasErrorMessage(cause) ? cause.message : undefined;
const localeOf = (value: JsonField) => {
  if (jsonField(value, 'trim') != null) throw new TypeError('value?.trim is not a function');
  return isString(value) ? value : undefined;
};
const savedTagPair = (value: JsonValue) => {
  if (isJsonArray(value) || isString(value)) return value;
  const description = value === null ? 'object null'
    : isNumber(value) ? `number ${value}`
      : value === true || value === false ? `boolean ${value}` : 'object';
  throw new TypeError(`${description} is not iterable (cannot read property Symbol(Symbol.iterator))`);
};

const NOTIFICATION_BODY_MAX_CHARS = 1000;

export const createNotificationTriggerRuntime = (deps: NotificationTriggerDependencies) => {
  const {
    readSettingsFromDisk,
    prepareNotificationLastMessage,
    emitDesktopNotification,
    broadcastUiNotification,
    sendPushToAllUiSessions,
    sendApnsToAllUiSessions,
    clearApnsNotifications = null,
    openPushTagsStore = null,
    isAnyInteractiveClientVisible,
    isAnyUiVisible = () => false,
    readSessionMetadata = null,
    readSessionSummary = null,
    readLastAssistantText = null,
  } = deps;

  const needsInputTracker = createNeedsInputTracker();
  const activeCompletions = new Map<string, string>();
  const runningTurns = new Map<string, string | null>();

  const pendingPushTags = new Set<string>();
  const clearPendingPushBadge = () => {
    pendingPushTags.clear();
  };
  const trackPushAndCountBadge = (tag: string) => {
    if (tag.length > 0) {
      pendingPushTags.add(tag);
    }
    return pendingPushTags.size;
  };

  const OPEN_PUSH_TAGS_LIMIT = 500;
  const RECENTLY_CLEARED_TAGS_LIMIT = 20;
  const openPushTags = new Map<JsonValue, PushClaim>();
  const recentlyClearedTags = new Map<JsonValue, JsonValue>();
  const claimedOver = new WeakMap<PushClaim, PushClaim | null>();
  const sessionClearedAt = new Map<string, number>();
  const notifiedCompletions = new Map<string, number>();
  const NOTIFIED_COMPLETIONS_LIMIT = 2000;
  let lastNotificationId = 0;

  const keepNewest = <Key, Value>(map: Map<Key, Value>, limit: number) => {
    while (map.size > limit) {
      const oldest = map.keys().next();
      if (!oldest.done) map.delete(oldest.value);
    }
  };

  const nextNotificationId = () => {
    lastNotificationId = Math.max(Date.now(), lastNotificationId + 1);
    return String(lastNotificationId);
  };

  let persistQueued = false;
  let persistChain = Promise.resolve();
  const persistOpenPushTags = () => {
    if (!openPushTagsStore || persistQueued) return;
    persistQueued = true;
    persistChain = persistChain.then(async () => {
      persistQueued = false;
      try {
        await openPushTagsStore.write({ open: [...openPushTags], cleared: [...recentlyClearedTags] });
      } catch (error) {
        console.warn('[Push] failed to save open notification tags:', errorMessage(error) ?? error);
      }
    });
  };

  const restoredOpenPushTags = openPushTagsStore
    ? Promise.resolve()
      .then(() => openPushTagsStore.read())
      .then((saved) => {
        const savedOpen = jsonField(saved, 'open');
        const restoredOpen: PushTagsState['open'] = [];
        for (const value of isJsonArray(savedOpen) ? savedOpen : []) {
          const [tag, entry] = savedTagPair(value);
          const sessionId = jsonField(entry, 'sessionId');
          if (tag && sessionId && !openPushTags.has(tag)) restoredOpen.push([tag, {
            sessionId,
            cause: jsonField(entry, 'cause') ?? null,
            native: jsonField(entry, 'native') === true,
            nid: jsonField(entry, 'nid') ?? null,
            skipTurnStart: jsonField(entry, 'skipTurnStart') === true,
          }]);
        }
        const merged = new Map([...restoredOpen, ...openPushTags]);
        openPushTags.clear();
        for (const [tag, entry] of merged) openPushTags.set(tag, entry);
        keepNewest(openPushTags, OPEN_PUSH_TAGS_LIMIT);

        const savedCleared = jsonField(saved, 'cleared');
        const cleared: PushTagsState['cleared'] = [];
        for (const value of isJsonArray(savedCleared) ? savedCleared : []) {
          const [tag, entry] = savedTagPair(value);
          if (tag && entry && !recentlyClearedTags.has(tag) && !openPushTags.has(tag)) cleared.push([tag, entry]);
        }
        const mergedCleared = new Map([...cleared, ...recentlyClearedTags]);
        recentlyClearedTags.clear();
        for (const [tag, entry] of mergedCleared) recentlyClearedTags.set(tag, entry);
        keepNewest(recentlyClearedTags, RECENTLY_CLEARED_TAGS_LIMIT);
      })
      .catch((error) => {
        console.warn('[Push] failed to read open notification tags:', error?.message ?? error);
      })
    : Promise.resolve();

  const claimPushTag = async (tag: string, { sessionId, cause = null }: { sessionId: string; cause?: JsonValue }) => {
    await restoredOpenPushTags;
    const previous = openPushTags.get(tag) ?? null;
    const claim: PushClaim = { sessionId, cause, native: previous?.native === true, nid: previous?.nid ?? null };
    openPushTags.delete(tag);
    openPushTags.set(tag, claim);
    keepNewest(openPushTags, OPEN_PUSH_TAGS_LIMIT);
    claimedOver.set(claim, previous);
    return claim;
  };
  const isClaimCurrent = (tag: string, claim: PushClaim) => openPushTags.get(tag) === claim;
  const releaseClaim = (tag: string, claim: PushClaim) => {
    if (!isClaimCurrent(tag, claim)) return;
    const previous = claimedOver.get(claim);
    openPushTags.delete(tag);
    if (previous) openPushTags.set(tag, previous);
  };

  const clearPushTags = (tags: JsonValue[]) => {
    if (tags.length === 0) return;
    const nativeEntries = [];
    for (const tag of tags) {
      const open = openPushTags.get(tag);
      openPushTags.delete(tag);
      if (isString(tag)) pendingPushTags.delete(tag);
      if (!open?.nid) continue;
      const entry = `${tag}@${open.nid}`;
      if (open.native) nativeEntries.push(entry);
      recentlyClearedTags.delete(tag);
      recentlyClearedTags.set(tag, entry);
    }
    keepNewest(recentlyClearedTags, RECENTLY_CLEARED_TAGS_LIMIT);
    deps.onTagsCleared?.(tags.filter(isString));
    persistOpenPushTags();
    if (nativeEntries.length === 0 || !clearApnsNotifications) return;
    Promise.resolve(clearApnsNotifications({ tags: nativeEntries, badge: pendingPushTags.size })).catch((error) => {
      console.warn('[APNs] clearing failed:', errorMessage(error) ?? error);
    });
  };

  const clearSessionPushNotifications = async (sessionId: string, { turnStart = false, isHostCurrent = (): boolean => true } = {}) => {
    if (!sessionId) return;
    sessionClearedAt.delete(sessionId);
    sessionClearedAt.set(sessionId, Date.now());
    keepNewest(sessionClearedAt, OPEN_PUSH_TAGS_LIMIT);
    await restoredOpenPushTags;
    if (!isHostCurrent()) return;
    const tags = [];
    for (const [tag, open] of openPushTags) {
      if (open.sessionId !== sessionId) continue;
      if (turnStart && open.skipTurnStart) {
        open.skipTurnStart = false;
        persistOpenPushTags();
        continue;
      }
      tags.push(tag);
    }
    clearPushTags(tags);
  };

  const genericTitleOf = (payload: TriggerPushPayload) => genericNotificationTitle(payload.data.type);

  const toApnsGenericPayload = (payload: TriggerPushPayload & { phoneBody: string; nid: JsonField }) => {
    const data = payload.data;
    const knownSessionName = data.sessionName?.trim() ?? '';
    const sessionName = knownSessionName || 'Session';
    const phoneBody = payload?.phoneBody ?? '';
    return {
      title: genericTitleOf(payload),
      body: sessionName,
      sealed: phoneBody
        ? { title: knownSessionName || genericTitleOf(payload), body: phoneBody }
        : undefined,
      badge: trackPushAndCountBadge(payload.tag),
      tag: payload?.tag,
      data: {
        sessionId: data.sessionId,
        tag: payload?.tag,
        nid: payload?.nid,
        clear: payload?.clear?.join(','),
      },
    };
  };

  const phoneBodyOf = (prefix: string, text: string) => {
    const detail = truncateNotificationText((text ?? '').trim());
    if (!detail) return '';
    return prefix ? `${prefix}: ${detail}` : detail;
  };

  const fanoutPush = ({ phoneBody, claim, ...pushPayload }: TriggerPushPayload & { phoneBody: string; claim?: PushClaim }, options: PushOptions) => {
    const tag = pushPayload.tag ?? '';
    if (options.isCurrent?.() === false || (claim && !isClaimCurrent(tag, claim))) return Promise.resolve();
    const isCurrent = () => options.isCurrent?.() !== false && (!claim || isClaimCurrent(tag, claim));
    const deliveryOptions = { ...options, isCurrent };
    const interactiveVisible = isAnyInteractiveClientVisible?.() === true;
    recentlyClearedTags.delete(tag);
    const clear = [...recentlyClearedTags.values()];
    const payload = clear.length > 0 ? { ...pushPayload, clear } : pushPayload;
    if (claim) {
      claim.nid = nextNotificationId();
      if (!interactiveVisible) claim.native = true;
      persistOpenPushTags();
    }
    return Promise.all([
      Promise.resolve(sendPushToAllUiSessions?.(claim ? { ...payload, data: { ...payload.data, nid: claim.nid } } : payload, deliveryOptions)).catch((error) => {
        console.warn('[Push] web-push fanout failed:', errorMessage(error) ?? error);
      }),
      interactiveVisible
        ? Promise.resolve()
        : Promise.resolve(sendApnsToAllUiSessions?.(toApnsGenericPayload({ ...payload, phoneBody, nid: claim?.nid }), deliveryOptions)).then(async () => {
            if (claim?.nid && !isCurrent()) await clearApnsNotifications?.({ tags: [`${tag}@${claim.nid}`], badge: pendingPushTags.size });
          }).catch((error) => {
            console.warn('[APNs] fanout failed:', errorMessage(error) ?? error);
          }),
    ]);
  };

  const showInOpenClients = (payload: NotificationPayload) => {
    if (payload.requireHidden && isAnyUiVisible()) return;
    const desktopNotificationDelivered = emitDesktopNotification(payload);
    broadcastUiNotification(payload, { desktopNotificationDelivered });
  };

  let getIsWindowFocused = deps.getIsWindowFocused ?? null;

  const setGetIsWindowFocused = (cb: WindowFocusResolver | null | undefined) => {
    getIsWindowFocused = cb ?? null;
  };

  const buildSessionDeepLinkUrl = (sessionId: string | undefined) => {
    if (!sessionId) {
      return '/';
    }
    return `/?session=${encodeURIComponent(sessionId)}`;
  };

  const isSubtask = async (sessionId: string) => {
    if (!readSessionMetadata) return false;
    try {
      const metadata = await readSessionMetadata(sessionId);
      return sessionParentId({ metadata }) !== null;
    } catch {
      return false;
    }
  };

  const readSessionContext = async (record: SessionStateRecord) => {
    const summary = await readSessionSummary?.(record.sessionId, record.directory).catch(() => null) ?? null;
    let lastMessage = '';
    if (readLastAssistantText) {
      lastMessage = await readLastAssistantText(record.directory, record.sessionId, NOTIFICATION_BODY_MAX_CHARS)
        .catch(() => '');
    }
    return {
      sessionTitle: summary?.title ?? '',
      modelLabel: summary?.modelLabel ?? 'Assistant',
      lastMessage,
    };
  };

  const terminalCompletionSeen = (sessionId: string, completionId: string) => {
    const key = `${sessionId}\0${completionId}`;
    if (notifiedCompletions.has(key)) return true;
    notifiedCompletions.set(key, Date.now());
    keepNewest(notifiedCompletions, NOTIFIED_COMPLETIONS_LIMIT);
    return false;
  };

  const handleCompletion = async (record: SessionStateRecord, isHostCurrent: () => boolean) => {
    const state = record.state;
    if (state.execution === 'running') return;
    const completion = state.completion;
    if (!completion || !state.completionUnread) return;
    if (completion.outcome !== 'succeeded' && completion.outcome !== 'failed') return;
    if (terminalCompletionSeen(record.sessionId, completion.completionId)) return;
    const turnStillCurrent = () => isHostCurrent() && activeCompletions.get(record.sessionId) === completion.completionId;

    const settings = await readSettingsFromDisk();
    if (!turnStillCurrent()) return;
    if (completion.outcome === 'succeeded') {
      if (settings.notifyOnCompletion === false) return;
      if (await isSubtask(record.sessionId)) return;
      if (!turnStillCurrent()) return;
      if (getIsWindowFocused?.()) return;

      const now = Date.now();

      const readyTag = `ready-${record.sessionId}`;
      const claim = await claimPushTag(readyTag, { sessionId: record.sessionId, cause: completion.completionId });
      if (!turnStillCurrent() || (sessionClearedAt.get(record.sessionId) ?? 0) > now) {
        releaseClaim(readyTag, claim);
        return;
      }

      const context = await readSessionContext(record);
      if (!turnStillCurrent()) { releaseClaim(readyTag, claim); return; }
      const texts = notificationTexts(localeOf(settings.locale));
      const titleText = renderNotificationText(texts.readyTitle, { agent_name: 'Assistant' });
      const bodyText = renderNotificationText(texts.readyMessage, { model_name: context.modelLabel });
      const sessionName = context.sessionTitle;
      const reply = await prepareNotificationLastMessage({ message: context.lastMessage, settings }).catch(() => '');

      if (!isClaimCurrent(readyTag, claim)) return;
      if (!turnStillCurrent()) {
        releaseClaim(readyTag, claim);
        return;
      }

      if (settings.nativeNotificationsEnabled) {
        showInOpenClients({
          title: titleText,
          body: bodyText,
          tag: readyTag,
          kind: 'ready',
          sessionId: record.sessionId,
          directory: record.directory,
          requireHidden: true,
        });
      }

      await fanoutPush(
        {
          title: titleText,
          body: bodyText,
          phoneBody: phoneBodyOf('', reply),
          claim,
          tag: readyTag,
          data: {
            url: buildSessionDeepLinkUrl(record.sessionId),
            sessionId: record.sessionId,
            sessionName,
            type: 'ready',
          },
        },
        { requireNoSse: true, isCurrent: turnStillCurrent },
      );
      return;
    }

    if (settings.notifyOnError === false) return;
    if (getIsWindowFocused?.()) return;

    const now = Date.now();

    const errorTag = `error-${record.sessionId}`;
    const claim = await claimPushTag(errorTag, { sessionId: record.sessionId, cause: completion.completionId });
    if (!turnStillCurrent() || (sessionClearedAt.get(record.sessionId) ?? 0) > now) {
      releaseClaim(errorTag, claim);
      return;
    }

    const context = await readSessionContext(record);
    if (!turnStillCurrent()) { releaseClaim(errorTag, claim); return; }
    const texts = notificationTexts(localeOf(settings.locale));
    const titleText = texts.errorTitle;
    const sessionName = context.sessionTitle;
    const errorText = await prepareNotificationLastMessage({ message: context.lastMessage, settings }).catch(() => '');
    const bodyText = errorText || texts.errorBody;

    if (!isClaimCurrent(errorTag, claim)) return;
    if (!turnStillCurrent()) {
      releaseClaim(errorTag, claim);
      return;
    }

    if (settings.nativeNotificationsEnabled) {
      showInOpenClients({
        title: titleText,
        body: bodyText,
        tag: errorTag,
        kind: 'error',
        sessionId: record.sessionId,
        directory: record.directory,
        requireHidden: true,
      });
    }

    await fanoutPush(
      {
        title: titleText,
        body: bodyText,
        phoneBody: phoneBodyOf('Error', errorText),
        claim,
        tag: errorTag,
        data: {
          url: buildSessionDeepLinkUrl(record.sessionId),
          sessionId: record.sessionId,
          sessionName,
          type: 'error',
        },
      },
      { requireNoSse: true, isCurrent: turnStillCurrent },
    );
  };

  const notifyNeedsInput = async (
    record: SessionStateRecord,
    notification: NeedsInputNotification,
    epoch: number,
    isHostCurrent: () => boolean,
  ) => {
    const isCurrent = () => isHostCurrent() && needsInputTracker.isCurrent(
      record.sessionId,
      notification.interactionId,
      epoch,
    );
    if (!isCurrent()) return;
    const settings = await readSettingsFromDisk();
    if (!isCurrent()) return;
    if (settings.notifyOnQuestion === false) return;
    if (getIsWindowFocused?.()) return;

    const tag = notification.tag;
    const claim = await claimPushTag(tag, { sessionId: record.sessionId });
    if (!isCurrent()) {
      releaseClaim(tag, claim);
      return;
    }
    const context = await readSessionContext(record);
    if (!isCurrent()) {
      releaseClaim(tag, claim);
      return;
    }
    const texts = notificationTexts(localeOf(settings.locale));
    const titleText = notification.kind === 'permission' ? texts.permissionTitle : texts.questionTitle;
    const defaultBody = notification.kind === 'permission' ? texts.permissionBody : texts.questionBody;
    const bodyText = notification.detail.trim() || defaultBody;
    const sessionName = context.sessionTitle;

    if (!isCurrent()) {
      releaseClaim(tag, claim);
      return;
    }
    if (settings.nativeNotificationsEnabled) {
      showInOpenClients({
        title: titleText,
        body: bodyText,
        tag,
        kind: notification.kind,
        sessionId: record.sessionId,
        directory: record.directory,
        requireHidden: true,
      });
    }

    await fanoutPush(
      {
        title: titleText,
        body: bodyText,
        phoneBody: bodyText,
        claim,
        tag,
        data: {
          url: buildSessionDeepLinkUrl(record.sessionId),
          sessionId: record.sessionId,
          sessionName,
          type: notification.kind,
        },
      },
      { requireNoSse: true, isCurrent },
    );
  };

  const handleSessionState = async (record: SessionStateRecord) => {
    const { sessionId, state } = record;
    const generation = deps.getHostGeneration?.();
    const isHostCurrent = () => deps.getHostGeneration?.() === generation;
    const inputChange = needsInputTracker.reconcile(sessionId, state.needsInput);
    if (inputChange.clearTags.length > 0) clearPushTags(inputChange.clearTags);
    if (state.execution === 'idle' && state.completionUnread && state.completion) {
      activeCompletions.set(sessionId, state.completion.completionId);
      keepNewest(activeCompletions, OPEN_PUSH_TAGS_LIMIT);
    } else {
      activeCompletions.delete(sessionId);
    }
    if (state.execution === 'running') {
      const newTurn = runningTurns.get(sessionId) !== state.runId;
      runningTurns.set(sessionId, state.runId);
      keepNewest(runningTurns, OPEN_PUSH_TAGS_LIMIT);
      if (newTurn) await clearSessionPushNotifications(sessionId, { turnStart: true, isHostCurrent });
    } else {
      runningTurns.delete(sessionId);
    }
    if (state.completion && !state.completionUnread) {
      await restoredOpenPushTags;
      if (!isHostCurrent()) return;
      clearPushTags([`ready-${sessionId}`, `error-${sessionId}`].filter((tag) => openPushTags.get(tag)?.cause === state.completion?.completionId));
    }
    if (inputChange.notify) {
      await notifyNeedsInput(record, inputChange.notify, inputChange.epoch, isHostCurrent)
        .catch((error) => {
          console.warn('[Notification] needs-input notification failed:', errorMessage(error) ?? error);
        });
    }
    await handleCompletion(record, isHostCurrent);
  };

  const invalidateSession = (sessionId: string) => {
    activeCompletions.delete(sessionId);
    runningTurns.delete(sessionId);
    clearPushTags(needsInputTracker.reconcile(sessionId, null).clearTags);
    void clearSessionPushNotifications(sessionId);
  };

  return {
    handleSessionState,
    invalidateSession,
    setGetIsWindowFocused,
    clearPendingPushBadge,
    clearSessionPushNotifications,
  };
};
