import type { useI18n } from '@/lib/i18n';
import type { useComposerSessionScope } from './useComposerSessionScope';
import type { useComposerSendAvailability } from './useComposerSendAvailability';
import type { useComposerSelection } from './useComposerSelection';
import type { useComposerQueueState } from './useComposerQueueState';
import type { useComposerPreferences } from './useComposerPreferences';
import type { useComposerMentionAttachments } from './useComposerMentionAttachments';
import type { useComposerLanguage } from './useComposerLanguage';
import type { useComposerInlineContext } from './useComposerInlineContext';
import type { useComposerEditorState } from './useComposerEditorState';
import type { useComposerDraftText } from './useComposerDraftText';
import type { useComposerDraftHistory } from './useComposerDraftHistory';
import type { useComposerAttachmentWork } from './useComposerAttachmentWork';
import type { ComposerSendHandlers } from './composerSendHandlers';
import React from 'react';
import { type QueuedContextPart } from '@/stores/messageQueueStore';
import { useSelectionStore } from '@/sync/selection-store';
import { prepareUserMessageResume } from '@/sync/user-message-resume';
import { attachedImagesAsPathNotes, ImageSaveForTextModelError, modelCannotReadImages } from '@/sync/text-model-images';
import { useInputStore, type SyntheticContextPart } from '@/sync/input-store';
import { useInlineCommentDraftStore } from '@/stores/useInlineCommentDraftStore';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { CONTEXT_METADATA_KEY, draftFromContextPayload } from '@/lib/messages/contextParts';
import { toast } from '@/components/ui';
import { collectRunningActions, planRunningActionsNote } from '../../lib/runningActionsNote';
import { buildBtwSyntheticTexts } from '@/lib/btw';
import { type SessionReference } from '../../composer/sessionReferences';
import { piClient } from '@/lib/pi/client';
import { buildSkillMentionInstruction } from '@/lib/skillMentionInstruction';
import { withMissingCitations } from '@/lib/attachmentIdentity';
import { filterMissingInlineAttachments } from '../../composer/attachments/inlineMentionAttachments';
import { buildComposerContext } from '../../composer/submit/buildOutgoingMessage';
import { planLocalSlashCommand } from '../../composer/submit/slashCommands';
import type { ChatInputProps } from './chatInputProps';
import { collectInlineSkillMentions } from './composerMentionTokens';

type Dependencies = {
    inlineContext: Pick<ReturnType<typeof useComposerInlineContext>, 'isMobileCommentOpen' | 'hasDrafts' | 'attachmentsToSend' | 'inlineDraftTarget' | 'consumeDrafts'>;
    attachmentWork: Pick<ReturnType<typeof useComposerAttachmentWork>, 'waitForPendingAttachments'>;
    i18n: Pick<ReturnType<typeof useI18n>, 't'>;
    draftText: Pick<ReturnType<typeof useComposerDraftText>, 'setMessage' | 'confirmedMentionsRef' | 'composerText'>;
    editorState: Pick<ReturnType<typeof useComposerEditorState>, 'composerRef'>;
    sendHandlers: Pick<ComposerSendHandlers, 'handleQueueMessageRef' | 'handleSubmitRef'>;
    sendAvailability: Pick<ReturnType<typeof useComposerSendAvailability>, 'getCurrentInputSnapshot'>;
    sessionScope: Pick<ReturnType<typeof useComposerSessionScope>, 'inputMode' | 'sendHeldByMissingFolderRef' | 'consumePendingSyntheticParts' | 'projectActionsRef' | 'clearAttachedFiles' | 'chatDraftIdentity' | 'isBtwActive' | 'isPromotedBtwSession'>;
    queueState: Pick<ReturnType<typeof useComposerQueueState>, 'messageQueueTarget' | 'addToQueue' | 'popQueuedToInput'>;
    language: Pick<ReturnType<typeof useComposerLanguage>, 'readSessionMentionsBeforeSend' | 'availableSkills' | 'sessionMentionsIn' | 'rememberSessionMentions'>;
    selection: Pick<ReturnType<typeof useComposerSelection>, 'currentProviderId' | 'currentModelId' | 'mailboxTarget' | 'currentVariant' | 'effectiveBtwSelection'>;
    mentionAttachments: Pick<ReturnType<typeof useComposerMentionAttachments>, 'sanitizeAttachmentsForSend' | 'prepareReadOnSendMentions' | 'extractInlineFileMentions'>;
    draftHistory: Pick<ReturnType<typeof useComposerDraftHistory>, 'restoreDraft'>;
    props: Pick<ChatInputProps, 'scrollToLatest'>;
    preferences: Pick<ReturnType<typeof useComposerPreferences>, 'isMobile'>;
};

export function useComposerQueueActions({
    inlineContext, attachmentWork, i18n, draftText, editorState, sendHandlers, sendAvailability,
    sessionScope, queueState, language, selection, mentionAttachments, props, preferences, draftHistory,
}: Dependencies) {
    const { isMobileCommentOpen, hasDrafts, attachmentsToSend, inlineDraftTarget, consumeDrafts } = inlineContext;
    const { waitForPendingAttachments } = attachmentWork;
    const { t } = i18n;
    const { setMessage, confirmedMentionsRef, composerText } = draftText;
    const { composerRef } = editorState;
    const { handleQueueMessageRef, handleSubmitRef } = sendHandlers;
    const { getCurrentInputSnapshot } = sendAvailability;
    const {
        inputMode, sendHeldByMissingFolderRef, consumePendingSyntheticParts,
        projectActionsRef, clearAttachedFiles, chatDraftIdentity, isBtwActive, isPromotedBtwSession,
    } = sessionScope;
    const { messageQueueTarget, addToQueue, popQueuedToInput } = queueState;
    const {
        readSessionMentionsBeforeSend, availableSkills,
        sessionMentionsIn, rememberSessionMentions,
    } = language;
    const { currentProviderId, currentModelId, mailboxTarget, currentVariant, effectiveBtwSelection } = selection;
    const {
        sanitizeAttachmentsForSend, prepareReadOnSendMentions,
        extractInlineFileMentions,
    } = mentionAttachments;
    const { scrollToLatest } = props;
    const { isMobile } = preferences;
    const { restoreDraft } = draftHistory;

    const handleQueueMessage = React.useCallback(async () => {
        if (isMobileCommentOpen()) return;
        if (await waitForPendingAttachments()) {
            void handleQueueMessageRef.current();
            return;
        }
        const inputSnapshot = getCurrentInputSnapshot();
        if (!inputSnapshot.hasContent || !messageQueueTarget) return;

        if (planLocalSlashCommand(inputSnapshot.message, inputMode, hasDrafts, true)) {
            void handleSubmitRef.current();
            return;
        }
        if (sendHeldByMissingFolderRef.current()) return;
        const queueRuntimeKey = getRuntimeKey();
        const queueTarget = messageQueueTarget;
        const queueSessionId = queueTarget.sessionId;
        const queueProviderId = (isBtwActive ? effectiveBtwSelection.model?.providerId : currentProviderId) ?? '';
        const queueModelId = (isBtwActive ? effectiveBtwSelection.model?.modelId : currentModelId) ?? '';
        const queueVariant = isBtwActive ? effectiveBtwSelection.variant : currentVariant;
        const settleModelPick = useSelectionStore.getState().captureSessionModelPickSettlement(
            queueSessionId, queueProviderId, queueModelId, queueRuntimeKey,
        );
        const resumeAfterQueue = prepareUserMessageResume(queueSessionId, queueRuntimeKey);
        const messageToQueue = inputSnapshot.message.replace(/^\n+|\n+$/g, '');
        if (!(await readSessionMentionsBeforeSend(messageToQueue))) return;
        const composerAttachments = sanitizeAttachmentsForSend(attachmentsToSend(messageToQueue));

        const readOnSendMentions = await prepareReadOnSendMentions(
            isBtwActive ? [] : [messageToQueue],
            new Set(composerAttachments.map((attachment) => attachment.filename)),
            queueRuntimeKey,
            composerAttachments,
        );
        if (readOnSendMentions.status === 'runtime-changed') return;
        if (readOnSendMentions.status === 'failed') {
            toast.error(t('chat.chatInput.toast.attachNamedFailed', { name: readOnSendMentions.filename }));
            return;
        }
        // external: #3898 the host rejects the entire prompt when an inline file mention does not exist.
        const { sendable: mentionAttachments } = await filterMissingInlineAttachments(
            isBtwActive ? [] : extractInlineFileMentions(messageToQueue, readOnSendMentions.prepared).attachments,
            piClient,
        );
        let attachmentsToQueue = [...composerAttachments, ...mentionAttachments];
        if (modelCannotReadImages(queueProviderId, queueModelId)) {
            try {
                attachmentsToQueue = await attachedImagesAsPathNotes(attachmentsToQueue, queueTarget.directory);
            } catch (error) {
                if (!(error instanceof ImageSaveForTextModelError)) throw error;
                toast.error(t('chat.chatInput.toast.textModelImageSaveFailed', { files: error.filenames.join(', ') }));
                return;
            }
            if (getRuntimeKey() !== queueRuntimeKey) return;
        }
        const availableSkillNames = new Set(
            availableSkills.map((skill) => skill.name),
        );
        const skillInstruction = buildSkillMentionInstruction(collectInlineSkillMentions(messageToQueue, availableSkillNames));
        const textToQueue = messageToQueue;

        const syntheticParts = isBtwActive ? [] : consumePendingSyntheticParts(mailboxTarget) ?? [];
        const draftTarget = inlineDraftTarget;
        const drafts = draftTarget ? consumeDrafts(draftTarget) : [];
        const actionsNote = isBtwActive ? null : queueSessionId
            ? planRunningActionsNote(queueSessionId, collectRunningActions(projectActionsRef.current))
            : null;
        const context = buildComposerContext({
            inlineComments: drafts,
            syntheticTexts: [
                ...buildBtwSyntheticTexts({ isBtwActive, isPromotedBtwSession }),
                ...syntheticParts.map((part) => part.text),
                ...(actionsNote?.text ? [actionsNote.text] : []),
            ],
            references: isBtwActive ? [] : [...sessionMentionsIn(messageToQueue)],
        }, skillInstruction);

        scrollToLatest?.();

        setMessage('');
        confirmedMentionsRef.current.clear();
        if (composerAttachments.length > 0) {
            clearAttachedFiles(chatDraftIdentity);
        }
        if (!isMobile) {
            composerRef.current?.focus();
        }

        try {
            await addToQueue(queueTarget, {
                content: messageToQueue,
                text: textToQueue,
                attachments: attachmentsToQueue.length > 0 ? attachmentsToQueue : undefined,
                context: context.length > 0 ? context : undefined,
                sendConfig: queueProviderId && queueModelId ? {
                    providerID: queueProviderId,
                    modelID: queueModelId,
                    variant: queueVariant ?? undefined,
                } : undefined,
            });
        } catch (error) {
            console.warn('[queue] failed to queue message:', error);
            toast.error(t('chat.queuedMessage.toast.queueFailed'));
            const currentInput = composerRef.current?.getValue() ?? composerText.get();
            if (!currentInput) {
                setMessage(messageToQueue);
            } else {
                useInputStore.getState().setPendingInputText(messageToQueue, 'append', mailboxTarget);
            }
            if (composerAttachments.length > 0) {
                useInputStore.getState().restoreAttachedFiles(composerAttachments, chatDraftIdentity);
            }
            if (draftTarget && drafts.length > 0) {
                useInlineCommentDraftStore.getState().restoreDrafts(draftTarget, drafts);
            }
            if (syntheticParts.length > 0) {
                useInputStore.getState().setPendingSyntheticParts(syntheticParts, mailboxTarget);
            }
            return;
        }
        if (inputMode !== 'shell') settleModelPick();
        void resumeAfterQueue().catch(console.warn);
        if (queueSessionId) actionsNote?.commit(queueSessionId);
    }, [getCurrentInputSnapshot, messageQueueTarget, isBtwActive, isPromotedBtwSession, effectiveBtwSelection, inputMode, hasDrafts, attachmentsToSend, sanitizeAttachmentsForSend, prepareReadOnSendMentions, extractInlineFileMentions, availableSkills, consumePendingSyntheticParts, mailboxTarget, inlineDraftTarget, consumeDrafts, scrollToLatest, clearAttachedFiles, chatDraftIdentity, isMobile, isMobileCommentOpen, addToQueue, currentProviderId, currentModelId, currentVariant, t, readSessionMentionsBeforeSend, sessionMentionsIn, composerText, setMessage, waitForPendingAttachments, projectActionsRef, handleSubmitRef, handleQueueMessageRef, confirmedMentionsRef, sendHeldByMissingFolderRef, composerRef]);

    const restoreQueuedContext = React.useCallback((context: readonly QueuedContextPart[]) => {
        const synthetic: SyntheticContextPart[] = [];
        const mentions: SessionReference[] = [];
        for (const part of context) {
            if (part.kind === 'synthetic') {
                synthetic.push({ text: part.text, synthetic: true });
                continue;
            }
            if (part.kind !== 'context') continue;
            const payload = part.metadata[CONTEXT_METADATA_KEY];

            if (payload.kind === 'session' || payload.kind === 'session-message') {
                if (part.text) mentions.push({ ...payload, contextText: part.text });
            } else {
                const draft = draftFromContextPayload(payload);
                if (draft && inlineDraftTarget) {
                    useInlineCommentDraftStore.getState().addDraft(inlineDraftTarget, draft, { written: true });
                }
            }
        }
        rememberSessionMentions(mentions);
        if (synthetic.length > 0) {
            const pending = useInputStore.getState().getPendingSyntheticParts(mailboxTarget) ?? [];
            useInputStore.getState().setPendingSyntheticParts([...pending, ...synthetic], mailboxTarget);
        }
    }, [inlineDraftTarget, mailboxTarget, rememberSessionMentions]);

    const handleQueuedMessageEdit = React.useCallback((messageId: string) => {
        if (!messageQueueTarget) return;
        const owner = chatDraftIdentity;
        void popQueuedToInput(messageQueueTarget, messageId).then((queued) => {
            if (!queued) return;
            if (queued.attachments && queued.attachments.length > 0) {
                useInputStore.getState().restoreAttachedFiles(queued.attachments, owner);
            }
            restoreDraft(owner, withMissingCitations(queued.content, queued.attachments ?? []), new Set());
            restoreQueuedContext(queued.context ?? []);
            setTimeout(() => {
                composerRef.current?.focus();
            }, 0);
        }).catch((error) => {
            console.warn('[queue] failed to move the message to the composer:', error);
            toast.error(t('chat.queuedMessage.toast.takeFailed'));
        });
    }, [chatDraftIdentity, composerRef, messageQueueTarget, popQueuedToInput, restoreDraft, restoreQueuedContext, t]);

    const handleQueuedMessageSend = React.useCallback((messageId: string) => {
        if (!messageQueueTarget) return;
        void handleSubmitRef.current({ queuedOnly: true, queuedMessageId: messageId, delivery: 'steer' });
    }, [handleSubmitRef, messageQueueTarget]);

    return {
        handleQueueMessage,
        handleQueuedMessageEdit,
        handleQueuedMessageSend,
    };
}
