import type { useI18n } from '@/lib/i18n';
import type { useComposerPreferences } from './useComposerPreferences';
import type { useComposerMobileShell } from './useComposerMobileShell';
import type { useComposerMobilePanels } from './useComposerMobilePanels';
import type { useComposerFilePicker } from './useComposerFilePicker';
import type { useComposerDraftTarget } from './useComposerDraftTarget';
import type { useComposerAttachmentPreview } from './useComposerAttachmentPreview';
import React from 'react';
import { MobileOverlayPanel } from '@/components/ui/MobileOverlayPanel';
import { MobileSheetRow } from '@/components/ui/MobileSheetList';
import { MobileDraftTargetSheets } from '../../composer/ui/DraftTargetSelectors';
import { NewWorktreeDialog } from '@/components/session/NewWorktreeDialog';
import { AttachmentPickerInput } from './ComposerAttachmentPickerInput';
import { ToolOutputDialog } from './ComposerLazyDialogs';

type Dependencies = {
    mobileShell: Pick<ReturnType<typeof useComposerMobileShell>, 'mobileShell'>;
    attachmentPreview: Pick<ReturnType<typeof useComposerAttachmentPreview>, 'attachmentPreviewMounted' | 'attachmentPreview' | 'handleAttachmentPreviewOpenChange'>;
    preferences: Pick<ReturnType<typeof useComposerPreferences>, 'isMobile' | 'currentTheme'>;
    filePicker: Pick<ReturnType<typeof useComposerFilePicker>, 'fileInputRef' | 'handleLocalFileSelect' | 'handlePickLocalFiles'>;
    mobilePanels: Pick<ReturnType<typeof useComposerMobilePanels>, 'mobileAttachMenuOpen' | 'setMobileAttachMenuOpen' | 'mobileDraftPicker'>;
    i18n: Pick<ReturnType<typeof useI18n>, 't'>;
    draftTarget: Pick<ReturnType<typeof useComposerDraftTarget>, 'showDraftTargetSelectors' | 'selectedDraftProject' | 'draftProjects' | 'selectedDraftDirectory' | 'selectedDraftBranchLabel' | 'selectedDraftBranchIsKnown' | 'selectedDraftDirectoryHasUncommittedChanges' | 'projectRootBranchOption' | 'worktreeBranchOptions' | 'draftBranchItems' | 'shouldShowDraftBranchSelector' | 'handleDraftProjectChange' | 'handleDraftDirectoryChange' | 'handleCreateCustomWorktree' | 'handleMobileDraftPickerChange' | 'newWorktreeProject' | 'setNewWorktreeProject' | 'handleCustomWorktreeCreated'>;
};

export function renderComposerDialogs({
    mobileShell: mobile, attachmentPreview: preview, preferences,
    filePicker, mobilePanels, i18n, draftTarget,
}: Dependencies) {
    const { mobileShell } = mobile;
    const { attachmentPreviewMounted, attachmentPreview, handleAttachmentPreviewOpenChange } = preview;
    const { isMobile, currentTheme } = preferences;
    const { fileInputRef, handleLocalFileSelect, handlePickLocalFiles } = filePicker;
    const { mobileAttachMenuOpen, setMobileAttachMenuOpen, mobileDraftPicker } = mobilePanels;
    const { t } = i18n;
    const {
        showDraftTargetSelectors, selectedDraftProject, draftProjects, selectedDraftDirectory,
        selectedDraftBranchLabel, selectedDraftBranchIsKnown,
        selectedDraftDirectoryHasUncommittedChanges, projectRootBranchOption, worktreeBranchOptions,
        draftBranchItems, shouldShowDraftBranchSelector, handleDraftProjectChange,
        handleDraftDirectoryChange, handleCreateCustomWorktree,
        handleMobileDraftPickerChange, newWorktreeProject,
        setNewWorktreeProject, handleCustomWorktreeCreated,
    } = draftTarget;

    return (
        <>


        {attachmentPreviewMounted ? (
            <React.Suspense fallback={null}>
                <ToolOutputDialog
                    popup={attachmentPreview}
                    onOpenChange={handleAttachmentPreviewOpenChange}
                    isMobile={isMobile}
                />
            </React.Suspense>
        ) : null}

        <AttachmentPickerInput ref={fileInputRef} onChange={handleLocalFileSelect} />

        {isMobile ? (
            <MobileOverlayPanel
                open={mobileAttachMenuOpen}
                title={t('chat.chatInput.actions.addAttachment')}
                onClose={() => setMobileAttachMenuOpen(false)}
            >
                <MobileSheetRow
                    icon="attachment-2"
                    onClick={() => {
                        mobileShell.cancelOverlayCloseRestore();
                        setMobileAttachMenuOpen(false);
                        requestAnimationFrame(handlePickLocalFiles);
                    }}
                >
                    {t('chat.chatInput.actions.attachFiles')}
                </MobileSheetRow>
            </MobileOverlayPanel>
        ) : null}

        {isMobile && showDraftTargetSelectors && selectedDraftProject ? (
            <MobileDraftTargetSheets
                projects={draftProjects}
                selectedProject={selectedDraftProject}
                selectedDirectory={selectedDraftDirectory}
                selectedBranchLabel={selectedDraftBranchLabel}
                selectedBranchIsKnown={selectedDraftBranchIsKnown}
                hasUncommittedChanges={selectedDraftDirectoryHasUncommittedChanges}
                projectRootBranchOption={projectRootBranchOption}
                worktreeBranchOptions={worktreeBranchOptions}
                branchItems={draftBranchItems}
                showBranchSelector={shouldShowDraftBranchSelector}
                onProjectChange={handleDraftProjectChange}
                onDirectoryChange={handleDraftDirectoryChange}
                onCreateCustomWorktree={handleCreateCustomWorktree}
                theme={currentTheme}
                openPicker={mobileDraftPicker}
                onOpenPickerChange={handleMobileDraftPickerChange}
            />
        ) : null}
        {newWorktreeProject ? (
            <NewWorktreeDialog
                open
                onOpenChange={(open) => { if (!open) setNewWorktreeProject(null); }}
                project={newWorktreeProject}
                onWorktreeCreated={handleCustomWorktreeCreated}
            />
        ) : null}
        </>
    );
}
