import React, { act } from 'react';
import { describe, expect, mock, test } from 'bun:test';
import { Window } from 'happy-dom';

// React detects input-event support when its DOM renderer is first imported.
// Give that probe a document, then restore the caller's globals immediately.
const rendererWindow = new Window();
const rendererGlobals = ['window', 'document'] as const;
const previousRendererGlobals = rendererGlobals.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
Object.defineProperty(globalThis, 'window', { value: rendererWindow, configurable: true, writable: true });
Object.defineProperty(globalThis, 'document', { value: rendererWindow.document, configurable: true, writable: true });
const { createRoot } = await import('react-dom/client');
for (const [name, descriptor] of previousRendererGlobals) {
  if (descriptor) Object.defineProperty(globalThis, name, descriptor);
  else Reflect.deleteProperty(globalThis, name);
}
rendererWindow.close();

const project = { id: 'project-a', path: '/workspace/project-a' };

const projectStoreState = { getActiveProject: () => project };
const uiState = { isMobile: false };
const gitState = { fetchBranches: async () => undefined };
let worktreeCreations = 0;
let lastSetupCommands: string[] | undefined;
let lastCreateNames: { branchName?: string; worktreeName?: string } | undefined;

const selectProjectState = <T,>(selector: (state: typeof projectStoreState) => T): T => selector(projectStoreState);
const selectUIState = <T,>(selector: (state: typeof uiState) => T): T => selector(uiState);
const selectGitState = <T,>(selector: (state: typeof gitState) => T): T => selector(gitState);

const passthrough = ({ children }: React.PropsWithChildren) => <div>{children}</div>;

const actualDialog = await import('@/components/ui/dialog');
const actualDropdownMenu = await import('@/components/ui/dropdown-menu');
const actualCommand = await import('@/components/ui/command');
const actualSessionUIStore = await import('@/sync/session-ui-store');
const actualSessionActions = await import('@/sync/session-actions');
const actualWorktreeManager = await import('@/lib/worktrees/worktreeManager');
const actualBranchNameGenerator = await import('@/lib/git/branchNameGenerator');

mock.module('@/components/ui/dialog', () => ({
  ...actualDialog,
  Dialog: ({ children, open }: React.PropsWithChildren<{ open: boolean }>) => open ? <>{children}</> : null,
  DialogContent: passthrough,
  DialogHeader: passthrough,
  DialogTitle: passthrough,
  DialogDescription: passthrough,
  DialogFooter: passthrough,
  DialogTrigger: passthrough,
}));

mock.module('@/components/ui/input', () => ({
  Input: (props: React.InputHTMLAttributes<HTMLInputElement>) => <input {...props} />,
}));

mock.module('@/components/ui/button', () => ({
  Button: ({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
    <button {...props}>{children}</button>
  ),
}));

mock.module('@/components/ui', () => ({
  toast: { error: () => undefined, success: () => undefined },
}));

mock.module('@/components/ui/dropdown-menu', () => ({
  ...actualDropdownMenu,
  DropdownMenu: passthrough,
  DropdownMenuTrigger: passthrough,
  DropdownMenuContent: passthrough,
  DropdownMenuLabel: passthrough,
  DropdownMenuItem: passthrough,
  DropdownMenuRadioGroup: passthrough,
  DropdownMenuRadioItem: passthrough,
  DropdownMenuSeparator: passthrough,
  DropdownMenuSub: passthrough,
  DropdownMenuSubTrigger: passthrough,
  DropdownMenuSubContent: passthrough,
}));

mock.module('@/components/ui/command', () => ({
  ...actualCommand,
  Command: passthrough,
  CommandEmpty: passthrough,
  CommandGroup: passthrough,
  CommandInput: ({ onValueChange, ...props }: React.InputHTMLAttributes<HTMLInputElement> & { onValueChange?: (value: string) => void }) => (
    <input {...props} onChange={(event) => onValueChange?.(event.target.value)} />
  ),
  CommandItem: passthrough,
  CommandList: passthrough,
  CommandShortcut: passthrough,
  CommandSeparator: () => null,
}));

mock.module('@/components/ui/MobileOverlayPanel', () => ({
  MobileOverlayPanel: ({ children, open, subheader }: React.PropsWithChildren<{ open: boolean; subheader?: React.ReactNode }>) => open ? <div>{subheader}{children}</div> : null,
}));
mock.module('@/components/icon/Icon', () => ({ Icon: () => null }));
mock.module('@/components/ui/dropdown-trigger', () => ({ dropdownTriggerVariants: () => '' }));
mock.module('@/lib/utils', () => ({ cn: (...values: Array<string | false | null | undefined>) => values.filter(Boolean).join(' ') }));

const actualProjectsStore = await import('@/stores/useProjectsStore');
const actualUIStore = await import('@/stores/useUIStore');
const actualGitStore = await import('@/stores/useGitStore');

mock.module('@/stores/useProjectsStore', () => ({
  ...actualProjectsStore,
  useProjectsStore: selectProjectState,
}));
mock.module('@/stores/useUIStore', () => ({
  ...actualUIStore,
  useUIStore: selectUIState,
}));
mock.module('@/sync/session-ui-store', () => ({
  ...actualSessionUIStore,
  materializeOpenDraftSession: async () => null,
  useSessionUIStore: actualSessionUIStore.useSessionUIStore,
}));
mock.module('@/sync/session-actions', () => ({
  ...actualSessionActions,
  createSession: async () => null,
  updateSessionTitle: async () => undefined,
}));
mock.module('@/hooks/useRuntimeAPIs', () => ({
  useRuntimeAPIs: () => ({ git: { fetchBranches: async () => undefined } }),
}));
mock.module('@/stores/useGitStore', () => ({
  ...actualGitStore,
  useGitBranches: () => ({ all: ['main'] }),
  useGitBranchesFetchedAt: () => 1,
  useGitLoadingBranches: () => false,
  useGitStore: selectGitState,
}));
mock.module('@/lib/worktrees/worktreeManager', () => ({
  ...actualWorktreeManager,
  validateWorktreeCreate: async () => ({ ok: true, errors: [] }),
}));
mock.module('@/lib/worktrees/worktreeCreate', () => ({ createWorktreeWithDefaults: async (_project: { id: string; path: string }, args: { setupCommands?: string[]; branchName?: string; worktreeName?: string }) => {
  worktreeCreations += 1;
  lastSetupCommands = args.setupCommands;
  lastCreateNames = { branchName: args.branchName, worktreeName: args.worktreeName };
  return { path: '/workspace/worktree', branch: args.branchName, name: args.worktreeName };
} }));
mock.module('@/lib/worktrees/worktreeBootstrap', () => ({ waitForWorktreeBootstrap: async () => undefined }));
mock.module('@/lib/pialoConfig', () => ({
  getWorktreeCreateCommand: async () => '',
  getProjectSetup: async () => ({ setupWorktree: ['bun install'] }),
  getWorktreeSetupCommands: async () => [],
  getWorktreeSetupWaitEnabled: async () => false,
}))
mock.module('@/lib/sharedTrustConfirmation', () => ({
  resolveWorktreeSetupCommands: async () => ['trusted-from-project'],
  resolveWorktreeSetupCommandsOrCancel: async () => ['trusted-from-project'],
}));
mock.module('@/lib/worktrees/worktreeStatus', () => ({ getRootBranch: async () => 'main' }));
mock.module('@/lib/git/branchNameGenerator', () => ({
  ...actualBranchNameGenerator,
  generateBranchSlug: () => 'draft-name',
}));

const { NewWorktreeDialog } = await import('./NewWorktreeDialog');
const { I18nProvider } = await import('@/lib/i18n');

const DOM_GLOBAL_NAMES = [
  'window',
  'document',
  'navigator',
  'Node',
  'Element',
  'HTMLElement',
  'HTMLInputElement',
  'KeyboardEvent',
  'Event',
  'HTMLIFrameElement',
  'localStorage',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'IS_REACT_ACT_ENVIRONMENT',
] as const;

const installDom = () => {
  const happyWindow = new Window({ url: 'http://localhost' });
  const previous = DOM_GLOBAL_NAMES.map(
    (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
  );
  const values = {
    window: happyWindow,
    document: happyWindow.document,
    navigator: happyWindow.navigator,
    Node: happyWindow.Node,
    Element: happyWindow.Element,
    HTMLElement: happyWindow.HTMLElement,
    HTMLInputElement: happyWindow.HTMLInputElement,
    KeyboardEvent: happyWindow.KeyboardEvent,
    Event: happyWindow.Event,
    HTMLIFrameElement: happyWindow.HTMLIFrameElement,
    localStorage: happyWindow.localStorage,
    requestAnimationFrame: happyWindow.requestAnimationFrame.bind(happyWindow),
    cancelAnimationFrame: happyWindow.cancelAnimationFrame.bind(happyWindow),
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const name of DOM_GLOBAL_NAMES) {
    Object.defineProperty(globalThis, name, { value: values[name], configurable: true, writable: true });
  }

  const container = document.createElement('div');
  document.body.appendChild(container);
  return {
    container,
    restore: () => {
      happyWindow.close();
      for (const [name, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
    },
  };
};

describe('NewWorktreeDialog behavior', () => {
  for (const isMobile of [false, true]) {
    test(`${isMobile ? 'mobile' : 'desktop'} Enter in branch search does not create a worktree`, async () => {
      const dom = installDom();
      const root = createRoot(dom.container);
      uiState.isMobile = isMobile;
      worktreeCreations = 0;
      try {
        await act(async () => root.render(<I18nProvider><NewWorktreeDialog open onOpenChange={() => undefined} /></I18nProvider>));
        if (isMobile) {
          const sourcePicker = [...dom.container.querySelectorAll('button')].find((button) => button.textContent === 'main');
          if (!sourcePicker) throw new Error('Missing source branch picker');
          await act(async () => sourcePicker.click());
        }
        const search = dom.container.querySelector<HTMLInputElement>('input[placeholder="Search branches..."]');
        if (!search) throw new Error('Missing branch search input');
        await act(async () => { search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
        expect(worktreeCreations).toBe(0);
      } finally {
        await act(async () => root.unmount());
        uiState.isMobile = false;
        dom.restore();
      }
    });
    for (const placeholder of ['feature/my-awesome-feature', 'my-worktree-directory']) {
      test(`${isMobile ? 'mobile' : 'desktop'} Enter in ${placeholder} creates once without reaching global shortcuts`, async () => {
        const dom = installDom();
        const root = createRoot(dom.container);
        uiState.isMobile = isMobile;
        worktreeCreations = 0;
        let globalEnters = 0;
        const globalShortcut = (event: KeyboardEvent) => { if (event.key === 'Enter') globalEnters += 1; };
        window.addEventListener('keydown', globalShortcut);
        try {
          await act(async () => root.render(<I18nProvider><NewWorktreeDialog open onOpenChange={() => undefined} /></I18nProvider>));
            const input = dom.container.querySelector<HTMLInputElement>(`input[placeholder="${placeholder}"]`);
          if (!input) throw new Error('Missing worktree form field');
          const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
          if (!setValue) throw new Error('Missing input value setter');
          await act(async () => {
            setValue.call(input, '');
            input.dispatchEvent(new Event('input', { bubbles: true }));
          });
          await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
          expect(worktreeCreations).toBe(0);
          expect(globalEnters).toBe(0);
          await act(async () => {
            setValue.call(input, 'edited-worktree');
            input.dispatchEvent(new Event('input', { bubbles: true }));
          });
          for (const options of [{ isComposing: true }, { keyCode: 229 }]) {
            await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, ...options })); });
          }
          expect(worktreeCreations).toBe(0);
          globalEnters = 0;
          const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
          await act(async () => { input.dispatchEvent(enter); });
          expect(enter.defaultPrevented).toBe(true);
          expect(worktreeCreations).toBe(1);
          expect(globalEnters).toBe(0);
          await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true })); });
          expect(worktreeCreations).toBe(1);
        } finally {
          window.removeEventListener('keydown', globalShortcut);
          await act(async () => root.unmount());
          uiState.isMobile = false;
          dom.restore();
        }
      });
    }
  }
  test('runs the project setup commands through the trust path', async () => {
    const dom = installDom();
    const root = createRoot(dom.container);
    try {
      await act(async () => root.render(<I18nProvider><NewWorktreeDialog open onOpenChange={() => undefined} /></I18nProvider>));
      const branchInput = dom.container.querySelector<HTMLInputElement>('input[placeholder="feature/my-awesome-feature"]');
      if (!branchInput) throw new Error('Missing branch field');
      expect(dom.container.querySelector('textarea')).toBeNull();
      await act(async () => { branchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); });
      expect(lastSetupCommands).toEqual(['trusted-from-project']);
    } finally {
      await act(async () => root.unmount());
      dom.restore();
    }
  });

  test('a branch name without Latin letters keeps the random folder name and stays creatable', async () => {
    const dom = installDom();
    const root = createRoot(dom.container);
    lastCreateNames = undefined;
    try {
      await act(async () => root.render(<I18nProvider><NewWorktreeDialog open onOpenChange={() => undefined} /></I18nProvider>));
      const branchInput = dom.container.querySelector<HTMLInputElement>('input[placeholder="feature/my-awesome-feature"]');
      const folderInput = dom.container.querySelector<HTMLInputElement>('input[placeholder="my-worktree-directory"]');
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      if (!branchInput || !folderInput || !setValue) throw new Error('Missing worktree form fields');
      await act(async () => {
        setValue.call(branchInput, '测试分支');
        branchInput.dispatchEvent(new Event('input', { bubbles: true }));
      });
      expect(folderInput.value).toBe('draft-name');
      const createButton = [...dom.container.querySelectorAll('button')].find((button) => button.textContent === 'Create worktree');
      expect(createButton?.disabled).toBe(false);

      await act(async () => {
        setValue.call(branchInput, 'feature/测试');
        branchInput.dispatchEvent(new Event('input', { bubbles: true }));
      });
      expect(folderInput.value).toBe('feature');

      await act(async () => {
        setValue.call(branchInput, '测试分支');
        branchInput.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => { branchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); });
      expect(lastCreateNames).toEqual({ branchName: '测试分支', worktreeName: 'draft-name' });
    } finally {
      await act(async () => root.unmount());
      dom.restore();
    }
  });

});
