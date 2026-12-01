import * as React from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { SettingsRadioGroup, SettingsRadioOption } from '@/components/sections/shared/SettingsSection';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui';
import { cn } from '@/lib/utils';
import { useProjectsStore } from '@/stores/useProjectsStore';
import { useUIStore } from '@/stores/useUIStore';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { validateWorktreeCreate } from '@/lib/worktrees/worktreeManager';
import { createWorktreeWithDefaults } from '@/lib/worktrees/worktreeCreate';
import { resolveWorktreeSetupCommands } from '@/lib/sharedTrustConfirmation';
import { getWorktreeCreateCommand } from '@/lib/pialoConfig';
import { getRootBranch } from '@/lib/worktrees/worktreeStatus';
import { generateBranchSlug } from '@/lib/git/branchNameGenerator';
import { handleWorktreeCreateKeyDown } from './worktreeCreateKeyboard';
import { NewWorktreeBranchPicker } from './NewWorktreeBranchPicker';
import { resolveDefaultSourceBranch } from '@/lib/worktrees/worktreeSourceBranchPreference';
import { useRuntimeAPIs } from '@/hooks/useRuntimeAPIs';
import { useGitBranches, useGitBranchesFetchedAt, useGitStore, useGitLoadingBranches } from '@/stores/useGitStore';
import { MobileOverlayPanel } from '@/components/ui/MobileOverlayPanel';
import { Icon } from '@/components/icon/Icon';
import type { CreateWorktreeArgs, ProjectRef } from '@/lib/worktrees/worktreeManager';
import { useI18n } from '@/lib/i18n';

type Mode = 'new-branch' | 'existing-branch';

interface ValidationState {
  isValidating: boolean;
  branchError: string | null;
  worktreeError: string | null;
  touched: boolean;
}

interface BranchDraft {
  branchName: string;
  worktreeName: string;
  isSyncingWorktreeName: boolean;
}

interface ExistingBranchState {
  selectedBranch: string;
  worktreeName: string;
}

const EMPTY_DRAFT: BranchDraft = { branchName: '', worktreeName: '', isSyncingWorktreeName: true };

const normalizeBranchName = (value: string): string => {
  return value
    .trim()
    .replace(/^refs\/heads\//, '')
    .replace(/^heads\//, '')
    .replace(/\s+/g, '-')
    .replace(/^\/+|\/+$/g, '');
};

const slugifyWorktreeName = (value: string): string => {
  return value
    .trim()
    .replace(/^refs\/heads\//, '')
    .replace(/^heads\//, '')
    .replace(/\s+/g, '-')
    .replace(/^\/+|\/+$/g, '')
    .split('/').join('-')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
};

interface NewWorktreeDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  project?: { id: string; path: string };
  onWorktreeCreated?: (worktreePath: string) => void;
}

export function NewWorktreeDialog({
  open,
  onOpenChange,
  project,
  onWorktreeCreated,
}: NewWorktreeDialogProps) {
  const { t } = useI18n();
  const { git } = useRuntimeAPIs();
  const isMobile = useUIStore((state) => state.isMobile);
  const activeProject = useProjectsStore((state) => state.getActiveProject());
  const projectId = project?.id ?? activeProject?.id ?? null;
  const projectDirectory = project?.path ?? activeProject?.path ?? null;
  const projectRef: ProjectRef | null = React.useMemo(
    () => (projectId && projectDirectory ? { id: projectId, path: projectDirectory } : null),
    [projectDirectory, projectId],
  );

  const [usesCreateCommand, setUsesCreateCommand] = React.useState(false);
  React.useEffect(() => {
    setUsesCreateCommand(false);
    if (!open || !projectRef) return;
    let cancelled = false;
    void getWorktreeCreateCommand(projectRef).then((command) => {
      if (!cancelled) setUsesCreateCommand(Boolean(command));
    });
    return () => {
      cancelled = true;
    };
  }, [open, projectRef]);

  const [mode, setMode] = React.useState<Mode>('new-branch');
  const [newBranch, setNewBranch] = React.useState<BranchDraft>(EMPTY_DRAFT);
  const [existingBranch, setExistingBranch] = React.useState<ExistingBranchState>({ selectedBranch: '', worktreeName: '' });
  const [sourceBranch, setSourceBranch] = React.useState('');

  const branches = useGitBranches(projectDirectory);
  const isLoadingBranches = useGitLoadingBranches(projectDirectory);
  const fetchBranches = useGitStore((state) => state.fetchBranches);

  const localBranches = React.useMemo(() => {
    if (!branches?.all) return [];
    return branches.all.filter((branchName: string) => !branchName.startsWith('remotes/')).sort();
  }, [branches]);

  const remoteBranches = React.useMemo(() => {
    if (!branches?.all) return [];
    return branches.all
      .filter((branchName: string) => branchName.startsWith('remotes/'))
      .map((branchName: string) => branchName.replace(/^remotes\//, ''))
      .sort();
  }, [branches]);

  const availableWorktreesByProject = useSessionUIStore((state) => state.availableWorktreesByProject);
  const existingWorktreeNames = React.useMemo(() => {
    if (!projectDirectory) return new Set<string>();
    const worktrees = availableWorktreesByProject.get(projectDirectory) ?? [];
    return new Set(worktrees.map(wt => wt.name));
  }, [availableWorktreesByProject, projectDirectory]);

  const generateUniqueSlug = React.useCallback((maxAttempts = 10): string => {
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const slug = generateBranchSlug();
      if (!existingWorktreeNames.has(slug)) {
        return slug;
      }
    }
    return `${generateBranchSlug()}-${Date.now().toString(36).slice(-4)}`;
  }, [existingWorktreeNames]);

  const canFetchBranches = Boolean(projectDirectory && git);
  const handleFetchBranches = React.useCallback(() => {
    if (!projectDirectory || !git) return;
    void fetchBranches(projectDirectory, git, { remote: 'live' });
  }, [projectDirectory, git, fetchBranches]);

  const branchesFetchedAt = useGitBranchesFetchedAt(projectDirectory);
  const fetchedBranchList = branchesFetchedAt > 0 ? branches?.all : undefined;
  React.useEffect(() => {
    if (!open || !projectDirectory || !git) return;
    if (fetchedBranchList) return;
    void fetchBranches(projectDirectory, git);
  }, [open, projectDirectory, git, fetchedBranchList, fetchBranches]);

  const [validation, setValidation] = React.useState<ValidationState>({
    isValidating: false,
    branchError: null,
    worktreeError: null,
    touched: false,
  });
  const [isCreating, setIsCreating] = React.useState(false);
  const [validationAbortController, setValidationAbortController] = React.useState<AbortController | null>(null);
  const [fallbackFolderName, setFallbackFolderName] = React.useState('');
  const folderNameForBranch = React.useCallback(
    (branch: string) => slugifyWorktreeName(branch) || fallbackFolderName,
    [fallbackFolderName],
  );
  const initializedForCurrentOpen = React.useRef(false);

  const branchName = mode === 'existing-branch' ? existingBranch.selectedBranch : newBranch.branchName;
  const worktreeName = mode === 'existing-branch' ? existingBranch.worktreeName : newBranch.worktreeName;
  const startsNewBranch = mode === 'new-branch';

  // Base branch defaults come from the repository's own default branch and root branch.
  const defaultRemote = 'origin';
  React.useEffect(() => {
    if (!open || !fetchedBranchList || !projectDirectory || sourceBranch) return;
    let cancelled = false;
    void getRootBranch(projectDirectory).catch(() => null).then((rootBranch) => {
      if (cancelled) return;
      const defaultBranches = branches?.defaultBranches ?? {};
      const defaultBranch = defaultBranches[defaultRemote] ?? null;
      const preferred = resolveDefaultSourceBranch({ branches: fetchedBranchList, rootBranch, defaultBranch, remote: defaultRemote });
      if (preferred) setSourceBranch((current) => current || preferred);
    });
    return () => {
      cancelled = true;
    };
  }, [open, fetchedBranchList, branches?.defaultBranches, projectDirectory, sourceBranch]);

  React.useLayoutEffect(() => {
    if (!open) {
      initializedForCurrentOpen.current = false;
      return;
    }
    if (initializedForCurrentOpen.current) return;
    initializedForCurrentOpen.current = true;

    const uniqueSlug = generateUniqueSlug();
    setFallbackFolderName(uniqueSlug);
    setMode('new-branch');
    setNewBranch({ branchName: uniqueSlug, worktreeName: uniqueSlug, isSyncingWorktreeName: true });
    setExistingBranch({ selectedBranch: '', worktreeName: '' });
    setSourceBranch('');
    setValidation({ isValidating: false, branchError: null, worktreeError: null, touched: false });
  }, [open, generateUniqueSlug]);

  React.useEffect(() => {
    if (!newBranch.isSyncingWorktreeName) return;
    const synced = folderNameForBranch(newBranch.branchName);
    if (synced !== newBranch.worktreeName) setNewBranch((prev) => ({ ...prev, worktreeName: synced }));
  }, [folderNameForBranch, newBranch.branchName, newBranch.isSyncingWorktreeName, newBranch.worktreeName]);

  const validateInputs = React.useCallback(async () => {
    if (!projectRef || !validation.touched || isCreating) return;

    if (validationAbortController) {
      validationAbortController.abort();
    }
    const abortController = new AbortController();
    setValidationAbortController(abortController);
    setValidation(prev => ({ ...prev, isValidating: true }));

    try {
      const normalizedBranch = normalizeBranchName(branchName);
      const normalizedWorktree = slugifyWorktreeName(worktreeName);
      let branchError: string | null = normalizedBranch ? null : t('session.newWorktree.error.branchNameRequired');
      let worktreeError: string | null = normalizedWorktree ? null : t('session.newWorktree.error.worktreeDirectoryRequired');

      if (normalizedBranch && normalizedWorktree) {
        const validateArgs: CreateWorktreeArgs = {
          mode: mode === 'existing-branch' ? 'existing' : 'new',
          branchName: normalizedBranch,
          worktreeName: normalizedWorktree,
          existingBranch: mode === 'existing-branch' ? normalizedBranch : undefined,
        };
        const result = await validateWorktreeCreate(projectRef, validateArgs);
        if (abortController.signal.aborted) return;
        if (!result.ok) {
          result.errors.forEach((error) => {
            if (error.code === 'worktree_exists') {
              worktreeError = worktreeError ?? error.message;
              return;
            }
            if (error.code.startsWith('branch_')) {
              branchError = branchError ?? error.message;
            }
          });
        }
      }

      if (!abortController.signal.aborted) {
        setValidation(prev => ({ ...prev, isValidating: false, branchError, worktreeError }));
      }
    } catch {
      if (!abortController.signal.aborted) {
        setValidation(prev => ({ ...prev, isValidating: false }));
      }
    }
  }, [
    projectRef,
    mode,
    branchName,
    worktreeName,
    validation.touched,
    validationAbortController,
    isCreating,
    t,
  ]);

  React.useEffect(() => {
    if (!open || !projectRef || !validation.touched || isCreating) return;
    const timer = setTimeout(() => {
      void validateInputs();
    }, 300);
    return () => clearTimeout(timer);
  }, [worktreeName, branchName, open, projectRef, validateInputs, validation.touched, isCreating]);

  const handleCreate = async () => {
    if (!projectRef || !projectDirectory) {
      toast.error(t('session.newWorktree.error.noActiveProject'));
      return;
    }
    setValidation(prev => ({ ...prev, touched: true }));

    const normalizedBranch = normalizeBranchName(branchName);
    const normalizedWorktree = slugifyWorktreeName(worktreeName);
    if (!normalizedBranch) {
      toast.error(t('session.newWorktree.error.branchNameRequired'));
      return;
    }
    if (!normalizedWorktree) {
      toast.error(t('session.newWorktree.error.worktreeDirectoryRequired'));
      return;
    }

    if (validationAbortController) {
      validationAbortController.abort();
      setValidationAbortController(null);
    }
    setValidation((prev) => ({ ...prev, isValidating: false, branchError: null, worktreeError: null }));
    setIsCreating(true);

    try {
      const resolvedSetupCommands = await resolveWorktreeSetupCommands(projectRef);
      const sourceLabel = startsNewBranch ? sourceBranch : '';

      const args: CreateWorktreeArgs = {
        preferredName: normalizedBranch || normalizedWorktree,
        mode: mode === 'existing-branch' ? 'existing' : 'new',
        branchName: mode === 'existing-branch' ? undefined : normalizedBranch,
        worktreeName: normalizedWorktree,
        existingBranch: mode === 'existing-branch' ? normalizedBranch : undefined,
        setupCommands: resolvedSetupCommands,
        returnAfterDirectoryCreated: true,
      };
      if (sourceBranch && startsNewBranch) args.startRef = sourceBranch;

      const metadata = await createWorktreeWithDefaults(projectRef, args);

      onOpenChange(false);
      setIsCreating(false);
      onWorktreeCreated?.(metadata.path);

      toast.success(t('session.newWorktree.toast.worktreeCreated'), {
        description: t('session.newWorktree.toast.worktreeCreatedDescription', {
          target: `${metadata.branch || metadata.name}${sourceLabel ? ` ${t('session.newWorktree.fromSource', { source: sourceLabel })}` : ''}`,
        }),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : t('session.newWorktree.error.createWorktreeFailed');
      toast.error(t('session.newWorktree.error.createWorktreeFailed'), { description: message });
    } finally {
      setIsCreating(false);
    }
  };

  const handleModeChange = (newMode: Mode) => {
    setMode(newMode);
    setValidation(prev => ({ ...prev, touched: false, branchError: null, worktreeError: null }));
  };

  const isFormValid = Boolean(normalizeBranchName(branchName))
    && Boolean(slugifyWorktreeName(worktreeName))
    && !validation.branchError
    && !validation.worktreeError;
  const canCreate = isFormValid && !isCreating;

  const handleCreateKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    handleWorktreeCreateKeyDown(event, () => {
      if (!canCreate) return;
      void handleCreate();
    });
  };

  const fieldBlock = (title: string, control: React.ReactNode) => (
    <section className="flex flex-col gap-2">
      <h3 className="typography-meta font-semibold text-foreground">{title}</h3>
      {control}
    </section>
  );

  const startOptions = (
    <SettingsRadioGroup aria-label={t('session.newWorktree.start.title')}>
      <SettingsRadioOption
        selected={mode === 'new-branch'}
        onSelect={() => handleModeChange('new-branch')}
        label={t('session.newWorktree.mode.newBranch')}
        description={t('session.newWorktree.start.newBranchHint')}
      />
      <SettingsRadioOption
        selected={mode === 'existing-branch'}
        onSelect={() => handleModeChange('existing-branch')}
        label={t('session.newWorktree.mode.existingBranch')}
        description={t('session.newWorktree.start.existingBranchHint')}
      />
    </SettingsRadioGroup>
  );

  const branchControl = mode === 'existing-branch' ? (
    <div className="flex items-center gap-1.5">
      <div className="min-w-0 flex-1">
        <NewWorktreeBranchPicker
          value={existingBranch.selectedBranch}
          placeholder={t('session.newWorktree.chooseBranch')}
          title={t('session.newWorktree.selectBranch')}
          localBranches={localBranches}
          remoteBranches={remoteBranches}
          isLoading={isLoadingBranches}
          isMobile={isMobile}
          onSelect={(branch) => {
            setExistingBranch({ selectedBranch: branch.value, worktreeName: folderNameForBranch(branch.label) });
            setValidation(prev => ({ ...prev, touched: true }));
          }}
        />
      </div>
      <Button
        variant="ghost"
        size="sm"
        className="h-8 w-8 shrink-0 px-0"
        onClick={handleFetchBranches}
        disabled={!canFetchBranches || isLoadingBranches}
        title={t('session.newWorktree.fetchBranches')}
        aria-label={t('session.newWorktree.fetchBranches')}
      >
        {isLoadingBranches ? <Icon name="loader-4" className="size-4 animate-spin" /> : <Icon name="refresh" className="size-4" />}
      </Button>
    </div>
  ) : (
    <Input
      value={newBranch.branchName}
      onChange={(e) => setNewBranch((prev) => ({ ...prev, branchName: e.target.value }))}
      onBlur={() => setValidation(prev => ({ ...prev, touched: true }))}
      onKeyDown={handleCreateKeyDown}
      placeholder={t('session.newWorktree.branchNamePlaceholder')}
      className={cn('h-8', validation.touched && validation.branchError && 'border-destructive')}
    />
  );

  const baseBranchControl = (
    <NewWorktreeBranchPicker
      value={startsNewBranch ? sourceBranch : ''}
      placeholder={startsNewBranch ? t('session.newWorktree.selectSourceBranchPlaceholder') : t('session.newWorktree.baseBranchNotApplicable')}
      title={t('session.newWorktree.selectSourceBranch')}
      localBranches={localBranches}
      remoteBranches={remoteBranches}
      isLoading={isLoadingBranches}
      isMobile={isMobile}
      disabled={!startsNewBranch}
      onSelect={(branch) => setSourceBranch(branch.value)}
    />
  );

  const folderControl = (
    <div className="flex items-center gap-1.5">
      <Input
        value={worktreeName}
        onChange={(e) => {
          if (mode === 'existing-branch') {
            setExistingBranch((prev) => ({ ...prev, worktreeName: e.target.value }));
          } else {
            setNewBranch((prev) => ({ ...prev, worktreeName: e.target.value, isSyncingWorktreeName: false }));
          }
        }}
        onBlur={() => setValidation(prev => ({ ...prev, touched: true }))}
        onKeyDown={handleCreateKeyDown}
        placeholder={t('session.newWorktree.worktreeDirectoryPlaceholder')}
        className={cn('h-8 min-w-0 flex-1', validation.touched && validation.worktreeError && 'border-destructive')}
      />
      <Button
        variant="ghost"
        size="sm"
        className="h-8 w-8 shrink-0 px-0"
        onClick={() => setNewBranch((prev) => ({ ...prev, isSyncingWorktreeName: true }))}
        disabled={mode === 'existing-branch' || newBranch.isSyncingWorktreeName}
        title={t('session.newWorktree.resetToMatchBranchName')}
        aria-label={t('session.newWorktree.resetToMatchBranchName')}
      >
        <Icon name="refresh" className="size-4" />
      </Button>
    </div>
  );

  const choiceBlocks = (
    <>
      {fieldBlock(t('session.newWorktree.start.title'), startOptions)}
    </>
  );
  const branchBlocks = (
    <>
      {fieldBlock(mode === 'existing-branch' ? t('session.newWorktree.selectBranch') : t('session.newWorktree.branchName'), branchControl)}
      {fieldBlock(t('session.newWorktree.sourceBranch'), baseBranchControl)}
      {fieldBlock(t('session.newWorktree.worktreeDirectory'), folderControl)}
    </>
  );
  const body = isMobile ? (
    <div className="flex min-w-0 flex-col gap-5">
      {choiceBlocks}
      {branchBlocks}
    </div>
  ) : (
    <div className="grid grid-cols-2 gap-x-10">
      <div className="flex min-w-0 flex-col gap-5">
        {choiceBlocks}
      </div>
      <div className="flex min-w-0 flex-col gap-5">{branchBlocks}</div>
    </div>
  );

  const validationText = validation.touched ? (validation.branchError || validation.worktreeError) : null;
  const creatingText = !validationText && isCreating && usesCreateCommand ? t('session.newWorktree.creatingWithCommand') : null;
  const footer = (
    <div className={cn('flex w-full gap-2', isMobile ? 'flex-col' : 'flex-row items-center')}>
      <p
        className={cn(
          'flex min-h-4 min-w-0 items-center gap-1.5 typography-micro',
          creatingText ? 'text-muted-foreground' : 'text-destructive',
          isMobile ? 'order-first w-full' : 'flex-1',
        )}
        title={validationText ?? creatingText ?? undefined}
      >
        {validationText ? <Icon name="error-warning" className="h-3.5 w-3.5 shrink-0" /> : null}
        <span className="truncate">{validationText ?? creatingText}</span>
      </p>
      <div className={cn('flex shrink-0 gap-2', isMobile && 'w-full')}>
        <Button variant="outline" size="sm" onClick={() => onOpenChange(false)} disabled={isCreating} className={cn(isMobile && 'flex-1')}>
          {t('session.newWorktree.actions.cancel')}
        </Button>
        <Button size="sm" onClick={handleCreate} disabled={!canCreate || isCreating} className={cn('gap-1.5', isMobile && 'flex-1')}>
          {isCreating && <Icon name="loader-4" className="h-3.5 w-3.5 animate-spin" />}
          {isCreating ? t('session.newWorktree.actions.creating') : t('session.newWorktree.actions.createWorktree')}
        </Button>
      </div>
    </div>
  );

  return (
    <>
      {isMobile ? (
        <MobileOverlayPanel open={open} title={t('session.newWorktree.title')} onClose={() => onOpenChange(false)} footer={footer}>
          {body}
        </MobileOverlayPanel>
      ) : (
        <Dialog open={open} onOpenChange={onOpenChange}>
          <DialogContent className="max-w-3xl">
            <DialogHeader>
              <DialogTitle>{t('session.newWorktree.title')}</DialogTitle>
              <DialogDescription className="sr-only">{t('session.newWorktree.title')}</DialogDescription>
            </DialogHeader>
            {body}
            <DialogFooter>{footer}</DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
