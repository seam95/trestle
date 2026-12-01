import React from 'react';
import type { DiffViewProps, DiffScope, FileEntry } from './diffView/types';
import { useUIStore } from '@/stores/useUIStore';
import { useEffectiveDirectory } from '@/hooks/useEffectiveDirectory';
import { useNestedGitDirectory } from '@/hooks/useNestedGitDirectory';
import { useGitStore, useGitStatus, useIsGitRepo, useGitLoadingStatus } from '@/stores/useGitStore';
import { useRuntimeAPIs } from '@/hooks/useRuntimeAPIs';
import { useDeviceInfo } from '@/lib/device';
import { findDiffScrollAnchor, type DiffScrollAnchor } from './diffScrollAnchor';
import { useI18n } from '@/lib/i18n';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { useDiffViewComparisons } from './diffView/useDiffViewComparisons';
import { useDiffViewStackedViewport } from './diffView/useDiffViewStackedViewport';
import { useDiffViewRefresh } from './diffView/useDiffViewRefresh';
import { useDiffViewNavigation } from './diffView/useDiffViewNavigation';
import { useDiffViewTurnNavigation } from './diffView/useDiffViewTurnNavigation';
import { useDiffViewScrollAlignment } from './diffView/useDiffViewScrollAlignment';
import { useDiffViewTreeLayout } from './diffView/useDiffViewTreeLayout';
import { useDiffViewStackedEntries } from './diffView/useDiffViewStackedEntries';
import { useDiffViewFileSelection } from './diffView/useDiffViewFileSelection';
import { useDiffViewFind } from './diffView/useDiffViewFind';
import { useDiffViewEditor } from './diffView/useDiffViewEditor';
import { DiffViewToolbar } from './diffView/DiffViewToolbar';
import { MultiFileDiffEntry } from './diffView/MultiFileDiffEntry';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { cn } from '@/lib/utils';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import { DiffFindBar } from './diffFind/DiffFindBar';
import { EMPTY_COMPARISON_DIFF, isFindRevealFor } from './diffView/diffData';
import { FileList, FileTree } from './diffView/DiffFileNavigation';
import { GitRepositoryUnreadableState } from './git/GitRepositoryUnreadableState';
import { branchRefLabel } from './git/baseBranch';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/icon/Icon';
import { ChangeScopeSelector } from './ChangeScopeSelector';
import { CommitComparisonSelector } from './git/CommitComparisonSelector';
import { NestedRepoPicker } from './git/NestedRepoPicker';
import { BranchComparisonSelector } from './git/BranchComparisonSelector';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
export { MultiFileDiffEntry } from './diffView/MultiFileDiffEntry';

export const DiffView: React.FC<DiffViewProps> = ({
    visible = true,
    hideStackedFileSidebar = false,
    stackedDefaultCollapsedAll = false,
    pinSelectedFileHeaderToTopOnNavigate = false,
    showOpenInEditorAction = false,
    diffScope = 'all',
    onDiffScopeChange,
    targetFilePath = null,
    flushContent = false,
    directory: targetDirectory = null,
}) => {

    const { t } = useI18n();
    const { git, files } = useRuntimeAPIs();
    const panelDirectory = useEffectiveDirectory();
    const foreign = Boolean(targetDirectory);
    const rootDirectory = targetDirectory ?? panelDirectory;
    const runtimeKey = useGitStore((state) => state.runtimeKey);
    const {
        gitDirectory: nestedGitDirectory, rootIsGitRepo, repositoryOptions, repositoriesKnown,
        unreadable,
    } = useNestedGitDirectory(rootDirectory ?? null, { enabled: visible, recheckOnOpen: true });
    const effectiveDirectory = nestedGitDirectory ?? rootDirectory;
    const { screenWidth, isMobile } = useDeviceInfo();
    const isGitRepo = useIsGitRepo(effectiveDirectory ?? null);
    const status = useGitStatus(effectiveDirectory ?? null);
    const isLoadingStatus = useGitLoadingStatus(effectiveDirectory ?? null);
    const setActiveDirectory = useGitStore((state) => state.setActiveDirectory);
    const ensureStatus = useGitStore((state) => state.ensureStatus);
    const selectNestedRepo = useGitStore((state) => state.selectNestedRepo);
    const fetchStatus = useGitStore((state) => state.fetchStatus);
    const fetchBranches = useGitStore((state) => state.fetchBranches);
    const clearDiffCache = useGitStore((state) => state.clearDiffCache);
    const setDiff = useGitStore((state) => state.setDiff);
    const [displayFile, setDisplayFile] = React.useState<string | null>(null);
    const [displayFileStaged, setDisplayFileStaged] = React.useState(false);
    const [pinnedStackedTarget, setPinnedStackedTarget] = React.useState<string | null>(null);
    const [expandedFiles, setExpandedFiles] = React.useState<Set<string>>(() => new Set());
    const [mountedStackedFiles, setMountedStackedFiles] = React.useState<Set<string>>(() => new Set());
    const [scrollRequestNonce, setScrollRequestNonce] = React.useState(0);
    const [fileDiffRefreshNonce, setFileDiffRefreshNonce] = React.useState<Map<string, number>>(() => new Map());
    const [workingTreeRevision, setWorkingTreeRevision] = React.useState(0);
    const [activeDiffScope, setActiveDiffScope] = React.useState<DiffScope>(
        diffScope === null ? 'branch' : diffScope ?? 'working'
    );
    React.useEffect(() => {
        if (diffScope !== null) setActiveDiffScope(diffScope);
    }, [diffScope]);
    const pendingDiffFile = useUIStore((state) => state.pendingDiffFile);
    const pendingDiffStaged = useUIStore((state) => state.pendingDiffStaged);
    const pendingDiffScope = useUIStore((state) => state.pendingDiffScope);
    const setPendingDiffFile = useUIStore((state) => state.setPendingDiffFile);
    const pendingTurnDiffFile = useUIStore((state) => state.pendingTurnDiffFile);
    const setPendingTurnDiffFile = useUIStore((state) => state.setPendingTurnDiffFile);
    const diffLayoutPreference = useUIStore((state) => state.diffLayoutPreference);
    const diffFileLayout = useUIStore((state) => state.diffFileLayout);
    const setDiffLayoutForAllFiles = useUIStore((state) => state.setDiffLayoutForAllFiles);
    const diffWrapLinesStore = useUIStore((state) => state.diffWrapLines);
    const setDiffWrapLines = useUIStore((state) => state.setDiffWrapLines);
    const diffHideWhitespace = useUIStore((state) => state.diffHideWhitespace);
    const setDiffHideWhitespace = useUIStore((state) => state.setDiffHideWhitespace);
    const diffFileListMode = useUIStore((state) => state.diffFileListMode);
    const setDiffFileListMode = useUIStore((state) => state.setDiffFileListMode);
    const openContextFileAtLine = useUIStore((state) => state.openContextFileAtLine);
    const panelSessionId = useSessionUIStore((state) => state.currentSessionId);
    const currentSessionId = foreign ? null : panelSessionId;
    const diffWrapLines = diffWrapLinesStore;
    const forcedStaged = activeDiffScope === 'staged' ? true : activeDiffScope === 'working' ? false : null;
    const activeDiffStaged = forcedStaged ?? displayFileStaged;
    const isMobileLayout = isMobile || screenWidth <= 768;
    const showFileSidebar = !hideStackedFileSidebar && !isMobileLayout && screenWidth >= 1024;
    const diffScrollRef = React.useRef<HTMLElement | null>(null);
    const diffRootRef = React.useRef<HTMLDivElement | null>(null);
    const fileSectionRefs = React.useRef(new Map<string, HTMLDivElement | null>());
    const pendingScrollTargetRef = React.useRef<string | null>(null);
    const pendingScrollFrameRef = React.useRef<number | null>(null);
    const shouldPinAfterAlignRef = React.useRef(false);
    const lastScrollAnchorRef = React.useRef<DiffScrollAnchor | null>(null);
    const pendingScrollAnchorRestoreRef = React.useRef<DiffScrollAnchor | null>(null);
    const captureScrollAnchor = React.useCallback((): DiffScrollAnchor | null => {
        const scrollRoot = diffScrollRef.current;
        if (!scrollRoot) return null;
        const rootTop = scrollRoot.getBoundingClientRect().top;
        const sections: Array<{ path: string; top: number }> = [];
        for (const [path, node] of fileSectionRefs.current) {
            if (node) sections.push({ path, top: node.getBoundingClientRect().top });
        }
        return findDiffScrollAnchor(rootTop, sections);
    }, []);
    const cancelPendingScrollAlignment = React.useCallback(() => {
        pendingScrollTargetRef.current = null;
        shouldPinAfterAlignRef.current = false;
        setPinnedStackedTarget(null);
        if (pendingScrollFrameRef.current !== null) {
            window.cancelAnimationFrame(pendingScrollFrameRef.current);
            pendingScrollFrameRef.current = null;
        }
    }, []);
    const expandStackedFile = React.useCallback((path: string) => {
        setExpandedFiles((previous) => {
            if (previous.has(path)) {
                return previous;
            }
            const next = new Set(previous);
            next.add(path);
            return next;
        });
    }, []);
    const {
        lastTurnDiffs, turnFileCount, turnDiffLoaded, turnDiffSettled, turnDiffError, retryTurnDiff, lastTurnDiffData,
        workingFileCount, stagedFileCount, currentBranch, commitComparison, selectedCommitHash, branches,
        setBaseOverride, clearBaseOverride, qualifiedBranchBase, branchBaseSource, isBranchBaseResolved,
        showBranchOption, setComparisonRetryRevision, commentOrigin, comparison, commitFiles, commitFilesError,
        branchFiles, branchFilesError, fetchComparisonDiffEntry, loadFullComparisonDiff, comparisonDiffData,
        branchFileCount, changedFiles, changedFilePathsKey } = useDiffViewComparisons({ currentSessionId, rootDirectory,
        visible, activeDiffScope, status, effectiveDirectory, setActiveDiffScope, onDiffScopeChange, fetchBranches,
        git, isGitRepo, diffScope, expandedFiles, t,
    });
    const {
        registerSectionRef, handleStackedEntryExpandedChange, handleExpandOrCollapseAll, getLayoutForFile,
        currentLayoutForAllFiles } = useDiffViewStackedViewport({ changedFilePathsKey, effectiveDirectory,
        activeDiffScope, stackedDefaultCollapsedAll, setExpandedFiles, setMountedStackedFiles,
        visible, diffScrollRef, fileSectionRefs, expandedFiles, lastScrollAnchorRef, changedFiles,
        diffFileLayout, diffLayoutPreference, screenWidth, cancelPendingScrollAlignment,
    });
    useDiffViewRefresh({ visible, effectiveDirectory, setActiveDirectory, ensureStatus, git, runtimeKey, pendingScrollAnchorRestoreRef, captureScrollAnchor, lastScrollAnchorRef, clearDiffCache, setFileDiffRefreshNonce, setWorkingTreeRevision, fetchStatus, diffScrollRef, fileSectionRefs, fileDiffRefreshNonce });
    useDiffViewNavigation({ visible, activeDiffScope, pendingDiffScope,
        pendingDiffFile, setActiveDiffScope, setDisplayFile, setDisplayFileStaged, pendingDiffStaged, setPendingDiffFile,
        shouldPinAfterAlignRef, pendingScrollTargetRef, expandStackedFile, setScrollRequestNonce, targetFilePath,
    });
    useDiffViewTurnNavigation({
        visible, activeDiffScope, setActiveDiffScope, setDisplayFile, setDisplayFileStaged,
        shouldPinAfterAlignRef, pendingScrollTargetRef, expandStackedFile, setScrollRequestNonce,
        pendingTurnDiffFile, diffScope, currentSessionId, setPendingTurnDiffFile, turnDiffSettled, rootDirectory,
        lastTurnDiffs, onDiffScopeChange,
        effectiveDirectory, repositoriesKnown, rootIsGitRepo, repositoryOptions, selectNestedRepo, fetchStatus, git,
        changedFiles,
    });
    React.useEffect(() => {
        if (!displayFile) {
            return;
        }
        const stillExists = changedFiles.some((file) => file.path === displayFile);
        if (!stillExists) {
            setDisplayFile(null);
            setDisplayFileStaged(false);
        }
    }, [changedFiles, displayFile]);
    const { scrollToFile } = useDiffViewScrollAlignment({ fileSectionRefs, diffScrollRef,
        pendingScrollTargetRef, visible, shouldPinAfterAlignRef,
        setPinnedStackedTarget, pendingScrollFrameRef, pinSelectedFileHeaderToTopOnNavigate, scrollRequestNonce,
    });
    const isTreeMode = diffFileListMode === 'tree' && !isMobileLayout;
    const { stackedEntryCount, stackedEntriesPending } = useDiffViewStackedEntries({
        isTreeMode, effectiveDirectory, activeDiffScope, changedFiles, scrollRequestNonce,
    });
    const {
        fileTreeLayoutRef, draggingFileTree, fileTreeWidth,
        handleFileTreeResizeStart, handleFileTreeResizeKey } = useDiffViewTreeLayout();
    const {
        treeSelectedFile, handleSelectFileAndScroll, getFileStaged, handleSelectFile,
    } = useDiffViewFileSelection({ isTreeMode, changedFiles, displayFile, expandedFiles, expandStackedFile,
        cancelPendingScrollAlignment, setDisplayFile, setDisplayFileStaged, diffScrollRef, shouldPinAfterAlignRef,
        pendingScrollTargetRef, setScrollRequestNonce, scrollToFile, visible, forcedStaged, displayFileStaged,
    });
    const {
        handleFullContextChange, diffFind, findReveal, registerViewerRef, handleFindWordRequest,
        findFocusNonce } = useDiffViewFind({ effectiveDirectory, git, diffHideWhitespace, getFileStaged, activeDiffScope,
        lastTurnDiffData, comparisonDiffData, loadFullComparisonDiff, fetchComparisonDiffEntry, getLayoutForFile,
        changedFiles, workingTreeRevision, fileDiffRefreshNonce, isTreeMode, displayFile, setDisplayFile,
        setDisplayFileStaged, expandStackedFile, scrollToFile, visible, diffRootRef,
    });
    const {
        handleHeaderLayoutChange, openingEditorFilePath, handleOpenInEditor,
        handleRetryComparisonDiff } = useDiffViewEditor({ setDiffLayoutForAllFiles, rootDirectory, effectiveDirectory,
        git, activeDiffStaged, setDiff, files, openContextFileAtLine, setComparisonRetryRevision,
    });
    const renderStackedDiffView = () => {
        if (!effectiveDirectory) return null;
        const renderEntry = (file: FileEntry, isSingleFile = false) => {
            const isExpanded = isSingleFile || expandedFiles.has(file.path);
            return (
                <MultiFileDiffEntry
                    visible={visible && isExpanded}
                    key={`${getRuntimeKey()}:${effectiveDirectory}:${file.path}`}
                    directory={effectiveDirectory}
                    file={file}
                    layout={getLayoutForFile(file)}
                    wrapLines={diffWrapLines}
                    hideWhitespace={diffHideWhitespace}
                    isSelected={false}
                    isExpanded={isExpanded}
                    isMounted={isSingleFile || mountedStackedFiles.has(file.path) || file.path === pinnedStackedTarget}
                    onSelect={handleSelectFile}
                    onExpandedChange={handleStackedEntryExpandedChange}
                    registerSectionRef={registerSectionRef}
                    registerViewerRef={registerViewerRef}
                    onFindWordRequest={handleFindWordRequest}
                    onFullContextChange={handleFullContextChange}
                    findReveal={findReveal && isFindRevealFor(file.path, findReveal.key) ? findReveal : null}
                    showOpenInEditorAction={showOpenInEditorAction && activeDiffScope !== 'turn' && !foreign}
                    isOpeningInEditor={openingEditorFilePath === file.path}
                    onOpenInEditor={handleOpenInEditor}
                    staged={getFileStaged(file.path)}
                    readOnlyActions={activeDiffScope === 'branch' || activeDiffScope === 'commit'}
                    hunkActionsEnabled={activeDiffScope === 'all' || activeDiffScope === 'working' || activeDiffScope === 'staged'}
                    contentRevision={workingTreeRevision + (fileDiffRefreshNonce.get(file.path) ?? 0)}
                    comparisonDiff={activeDiffScope === 'branch' || activeDiffScope === 'commit'
                        ? comparisonDiffData.get(file.path) ?? EMPTY_COMPARISON_DIFF
                        : undefined}
                    commentOrigin={commentOrigin}
                    onRetryComparisonDiff={handleRetryComparisonDiff}
                    loadFullComparisonDiff={loadFullComparisonDiff}
                    initialDiffData={activeDiffScope === 'turn' ? lastTurnDiffData.get(file.path) ?? null : null}
                />
            );
        };
        return (
            <div ref={fileTreeLayoutRef} className={cn('flex min-w-0 flex-1 min-h-0 h-full', flushContent ? 'gap-0' : 'gap-3 px-3 pb-3 pt-2')}>
                {isTreeMode && (
                    <>
                        <section className="flex max-w-[50%] flex-shrink-0 flex-col" style={{ width: `${fileTreeWidth}px` }}>
                            <FileTree changedFiles={changedFiles} selectedFile={treeSelectedFile?.path ?? null} onSelectFile={handleSelectFileAndScroll} />
                        </section>
                        <div
                            role="separator"
                            aria-orientation="vertical"
                            aria-label={t('diffView.fileTree.resize')}
                            tabIndex={0}
                            onPointerDown={handleFileTreeResizeStart}
                            onKeyDown={handleFileTreeResizeKey}
                            className={cn(
                                'relative w-px shrink-0 cursor-col-resize bg-[var(--interactive-border)]/40',
                                'before:absolute before:inset-y-0 before:-inset-s-1 before:-inset-e-1 before:content-[\'\']',
                                'hover:bg-interactive-selection focus-visible:bg-interactive-selection focus-visible:outline-none',
                                draggingFileTree && 'bg-interactive-selection'
                            )}
                        />
                    </>
                )}
                {showFileSidebar && !isTreeMode && (
                    <section className="hidden lg:flex w-72 flex-col rounded-xl border border-edge bg-background/70 overflow-hidden">
                        <div className="flex items-center justify-between px-3 py-1.5 border-b border-edge-muted">
                            <span className="typography-ui-header font-semibold text-foreground">{t('diffView.section.files')}</span>
                            <span className="typography-meta text-muted-foreground">{changedFiles.length}</span>
                        </div>
                        <FileList changedFiles={changedFiles} selectedFile={null} onSelectFile={handleSelectFileAndScroll} />
                    </section>
                )}
                <div className="relative flex-1 min-w-0 min-h-0 h-full">
                    {diffFind.isOpen && (
                        <DiffFindBar
                            query={diffFind.query}
                            onQueryChange={diffFind.setQuery}
                            total={diffFind.matches.length}
                            currentIndex={diffFind.currentIndex}
                            isSearching={diffFind.isSearching}
                            failedCount={diffFind.failedCount}
                            onNext={diffFind.next}
                            onPrevious={diffFind.previous}
                            onClose={diffFind.close}
                            focusNonce={findFocusNonce}
                        />
                    )}
                    <ScrollableOverlay
                        ref={diffScrollRef}
                        outerClassName="min-h-0 h-full"
                        className="[overflow-anchor:none]"
                        disableHorizontal
                        observeMutations={false}
                        preventOverscroll
                        data-diff-virtual-root
                    >
                        <div className="flex flex-col [overflow-anchor:none] pb-16" data-diff-virtual-content>
                            {isTreeMode
                                ? treeSelectedFile && renderEntry(treeSelectedFile, true)
                                : (stackedEntriesPending ? changedFiles.slice(0, stackedEntryCount) : changedFiles).map((file) => renderEntry(file))}
                        </div>
                    </ScrollableOverlay>
                </div>
            </div>
        );
    };
    const renderContent = () => {
        if (!effectiveDirectory) {
            return <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">{t('diffView.state.selectSessionDirectory')}</div>;
        }
        if (activeDiffScope !== 'turn' && unreadable) {
            return <GitRepositoryUnreadableState directory={unreadable.directory} message={unreadable.message} />;
        }
        if (activeDiffScope !== 'turn' && isLoadingStatus && !status) {
            return <div className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
                <Icon name="loader-4" className="size-4 animate-spin" />{t('diffView.state.loadingRepositoryStatus')}
            </div>;
        }
        if (activeDiffScope !== 'turn' && isGitRepo === false) {
            return <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">{t('diffView.state.notGitRepository')}</div>;
        }
        if (activeDiffScope === 'commit') {
            if (commitFilesError) {
                return <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
                    <p className="typography-meta text-muted-foreground">{commitFilesError}</p>
                    <Button variant="outline" size="sm" onClick={() => void comparison.refresh()}>{t('diffView.actions.retry')}</Button>
                </div>;
            }
            if (!selectedCommitHash && !commitComparison.loading) {
                return <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
                    {commitComparison.error ?? t('commitComparison.noCommits')}
                </div>;
            }
            if (!commitFiles) {
                return <div className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
                    <Icon name="loader-4" className="size-4 animate-spin" />{t('diffView.state.loadingDiff')}
                </div>;
            }
        }
        if (activeDiffScope === 'branch') {
            if (!isBranchBaseResolved || (status === null && !qualifiedBranchBase)) {
                return <div className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
                    <Icon name="loader-4" className="size-4 animate-spin" />{t('diffView.branch.resolvingBase')}
                </div>;
            }
            if (!qualifiedBranchBase) {
                return <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
                    <Icon name="git-branch" className="size-6 text-muted-foreground" />
                    <div className="typography-ui-label font-semibold text-foreground">{t('diffView.branch.noBaseTitle')}</div>
                    <div className="max-w-sm typography-micro text-muted-foreground">{t('gitView.pr.toast.baseBranchRequired')}</div>
                </div>;
            }
            if (branchFilesError) {
                return <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
                    <div className="typography-ui-label font-semibold text-foreground">{t('diffView.branch.loadError')}</div>
                    <div className="max-w-sm typography-micro text-muted-foreground">{branchFilesError}</div>
                    <Button variant="outline" size="sm" onClick={() => void comparison.refresh()}>{t('diffView.actions.retry')}</Button>
                </div>;
            }
            if (branchFiles === null) {
                return <div className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
                    <Icon name="loader-4" className="size-4 animate-spin" />{t('diffView.branch.loadingFiles')}
                </div>;
            }
        }
        if (activeDiffScope === 'turn' && turnDiffError) {
            return <div className="flex flex-1 flex-col items-center justify-center gap-2 px-4 text-sm text-muted-foreground">
                <div className="typography-ui-label font-semibold text-foreground">{t('diffView.state.failedToLoadDiff')}</div>
                <div className="typography-meta max-w-[32rem] text-center">{turnDiffError}</div>
                <button type="button" className="typography-ui-label text-primary hover:underline" onClick={retryTurnDiff}>{t('diffView.actions.retry')}</button>
            </div>;
        }
        if (activeDiffScope === 'turn' && (!turnDiffLoaded || pendingTurnDiffFile) && currentSessionId) {
            return <div className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
                <Icon name="loader-4" className="size-4 animate-spin" />{t('diffView.state.loadingChanges')}
            </div>;
        }
        if (changedFiles.length === 0) {
            return <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
                {activeDiffScope === 'turn' ? t('diffView.state.noLastTurnChanges')
                    : activeDiffScope === 'commit' ? t('commitComparison.emptyDiff')
                    : activeDiffScope === 'branch' && qualifiedBranchBase ? t('diffView.branch.empty', { base: branchRefLabel(qualifiedBranchBase) })
                    : t('diffView.state.cleanWorkingTree')}
            </div>;
        }
        return renderStackedDiffView();
    };
    return (
            <div ref={diffRootRef} data-find-surface="" className="flex h-full flex-col overflow-hidden bg-background">
                <DiffViewToolbar
                    hasFiles={changedFiles.length > 0}
                    isMobileLayout={isMobileLayout}
                    diffFileListMode={diffFileListMode}
                    setDiffFileListMode={setDiffFileListMode}
                    diffWrapLines={diffWrapLines}
                    setDiffWrapLines={setDiffWrapLines}
                    diffWrapLinesStore={diffWrapLinesStore}
                    diffHideWhitespace={diffHideWhitespace}
                    setDiffHideWhitespace={setDiffHideWhitespace}
                    currentLayoutForAllFiles={currentLayoutForAllFiles}
                    handleHeaderLayoutChange={handleHeaderLayoutChange}
                >
                    {repositoryOptions ? (
                        <NestedRepoPicker
                            repositories={repositoryOptions}
                            selectedRepository={nestedGitDirectory ?? null}
                            onSelectRepository={(repository) => {
                                if (rootDirectory) selectNestedRepo(rootDirectory, repository);
                            }}
                            repositoryRoot={rootDirectory ?? undefined}
                        />
                    ) : null}
                    {!isMobile && !foreign && (
                        activeDiffScope !== 'all' ? (
                            <ChangeScopeSelector
                                scope={activeDiffScope}
                                workingCount={workingFileCount}
                                stagedCount={stagedFileCount}
                                turnCount={turnFileCount}
                                branchCount={branchFileCount}
                                commitCount={activeDiffScope === 'commit' ? commitFiles?.length ?? null : null}
                                showCommitOption
                                showBranchOption={showBranchOption}
                                onScopeChange={(scope) => {
                                    setActiveDiffScope(scope);
                                    onDiffScopeChange?.(scope);
                                }}
                            />
                        ) : (
                            <div className="flex items-center gap-1 rounded-md px-2 py-1 text-muted-foreground shrink-0">
                                <span className="typography-ui-label font-semibold text-foreground">
                                    {isLoadingStatus && !status
                                        ? t('diffView.state.loadingChanges')
                                        : (changedFiles.length === 1
                                            ? t('diffView.summary.changedFilesSingle', { count: changedFiles.length })
                                            : t('diffView.summary.changedFilesPlural', { count: changedFiles.length }))}
                                </span>
                            </div>
                        )
                    )}
                    {activeDiffScope === 'branch' && (
                        <BranchComparisonSelector
                            key={JSON.stringify([effectiveDirectory, currentBranch])}
                            branches={branches?.all ?? []}
                            defaultBranches={branches?.defaultBranches}
                            primaryRemote={status?.tracking?.split('/')[0]}
                            currentBranch={currentBranch}
                            base={qualifiedBranchBase}
                            automatic={branchBaseSource !== 'chosen'}
                            onSelect={(base) => {
                                if (effectiveDirectory && currentBranch) setBaseOverride(effectiveDirectory, currentBranch, base);
                            }}
                            onSelectAutomatic={() => {
                                if (effectiveDirectory && currentBranch) clearBaseOverride(effectiveDirectory, currentBranch);
                            }}
                        />
                    )}
                    {activeDiffScope === 'commit' && (
                        <CommitComparisonSelector
                            key={JSON.stringify([effectiveDirectory, currentBranch])}
                            commits={commitComparison.commits}
                            selectedHash={selectedCommitHash}
                            loading={commitComparison.loading}
                            error={commitComparison.error}
                            onSelect={commitComparison.select}
                            onRefresh={() => void commitComparison.refresh()}
                        />
                    )}
                    {changedFiles.length > 0 && (
                        <Tooltip>
                            <TooltipTrigger asChild>
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={handleExpandOrCollapseAll}
                                    className={cn(
                                        'diff-toolbar__expand-button h-7 flex-shrink-0 gap-1 px-1.5 text-muted-foreground hover:text-foreground',
                                        'ms-auto',
                                    )}
                                >
                                    <Icon name="expand-up-down" className="size-4" />
                                    <span className="diff-toolbar__expand-label typography-ui-label">
                                        {expandedFiles.size > 0 ? t('diffView.actions.collapseAll') : t('diffView.actions.expandAll')}
                                    </span>
                                </Button>
                            </TooltipTrigger>
                            <TooltipContent side="bottom" sideOffset={6}>
                                {expandedFiles.size > 0 ? t('contextTooltips.diff.collapseAll') : t('contextTooltips.diff.expandAll')}
                            </TooltipContent>
                        </Tooltip>
                    )}
                </DiffViewToolbar>
                {renderContent()}
            </div>
    );
};
