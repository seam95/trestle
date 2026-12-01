import React from 'react';

import { Button } from '@/components/ui/button';
import { Icon } from '@/components/icon/Icon';
import { useMobileAppActions } from '@/apps/mobileAppContext';
import { useEffectiveDirectory } from '@/hooks/useEffectiveDirectory';
import { resolvePlanRequestOwner } from '@/hooks/useProjectContextOwner';
import { resolveProjectContextId } from '@/lib/projectContextApi';
import { useI18n } from '@/lib/i18n';
import { useUIStore } from '@/stores/useUIStore';
import { type KnowledgeEntry as Entry, type KnowledgeToolOutput } from './knowledgeToolOutput';

const entryTitle = (entry: Entry): string => (entry.title ?? entry.text ?? entry.body ?? '').split('\n')[0].trim();

const Group: React.FC<{ label: string | null; children: React.ReactNode }> = ({ label, children }) => {
    if (!label) return <>{children}</>;
    return (
        <div className="space-y-0.5">
            <div className="tr-group-label">{label}</div>
            {children}
        </div>
    );
};

const Row: React.FC<{ children: React.ReactNode }> = ({ children }) => (
    <div dir="auto" className="typography-meta flex min-w-0 items-start gap-1.5 text-foreground">
        {children}
    </div>
);

const EntryLine: React.FC<{ entry: Entry; done?: boolean }> = ({ entry, done }) => (
    <Row>
        {done !== undefined ? (
            <span data-knowledge-todo-done={done} className={done ? 'text-[var(--status-success)]' : 'text-muted-foreground'}>
                <Icon name={done ? 'check' : 'circle'} className="size-3.5 shrink-0" />
            </span>
        ) : null}
        <span className="min-w-0 break-words">{entryTitle(entry)}</span>
        {entry.source === 'shared' ? <span className="shrink-0 text-muted-foreground">· {entry.path?.split('/').slice(-2, -1)[0]}</span> : null}
    </Row>
);

const Action: React.FC<{ label: string; onClick: () => void }> = ({ label, onClick }) => (
    <Button
        variant="ghost"
        size="xs"
        className="text-muted-foreground hover:text-foreground"
        onClick={(event) => {
            event.stopPropagation();
            onClick();
        }}
    >
        {label}
    </Button>
);

const Actions: React.FC<{ children: React.ReactNode }> = ({ children }) => (
    <div className="flex flex-wrap items-center gap-1">{children}</div>
);

export const PialoKnowledgeToolOutput: React.FC<{
    output: KnowledgeToolOutput;
    onOpenPlan: (planId: string) => void;
    onOpenPanel: (() => void) | null;
}> = ({ output, onOpenPlan, onOpenPanel }) => {
    const { t } = useI18n();
    const data = output.data;

    if (output.action === 'knowledge.list') {
        const groups: Array<[string | null, React.ReactNode]> = [
            [data.notes?.length ? t('rightSidebar.contextNotesTodo.tabs.notes') : null, data.notes?.map((note) => (
                <EntryLine key={note.id ?? entryTitle(note)} entry={note} />
            ))],
            [data.todos?.length ? t('rightSidebar.contextNotesTodo.tabs.todos') : null, data.todos?.map((todo) => (
                <EntryLine key={todo.id ?? entryTitle(todo)} entry={todo} done={todo.completed === true} />
            ))],
            [data.plans?.length ? t('rightSidebar.contextNotesTodo.tabs.plans') : null, data.plans?.map((plan) => (
                <Row key={plan.id ?? entryTitle(plan)}>
                    <span className="min-w-0 flex-1 break-words">{entryTitle(plan)}</span>
                </Row>
            ))],
        ];
        if (!data.notes?.length && !data.todos?.length && !data.plans?.length) {
            return <div className="typography-meta text-muted-foreground pe-12">{t('chat.toolPart.knowledge.result.empty')}</div>;
        }
        const planIds = (data.plans ?? []).map((plan) => plan.id).filter((id): id is string => Boolean(id));
        return (
            <div className="space-y-2">
                {planIds.length > 0 ? (
                    <Actions>
                        {planIds.map((planId) => (
                            <Action key={planId} label={t('rightSidebar.contextNotesTodo.todo.openPlan')} onClick={() => onOpenPlan(planId)} />
                        ))}
                    </Actions>
                ) : null}
                <div className="pe-12">
                    {groups.map(([label, children], index) => (
                        <Group key={label ?? index} label={label}>{children}</Group>
                    ))}
                </div>
            </div>
        );
    }

    if (output.action === 'knowledge.save') {
        const saved = data.plan ?? data.note ?? data.todo;
        const title = saved ? entryTitle(saved) : '';
        return (
            <div className="space-y-1.5">
                {data.plan?.id ? (
                    <Actions>
                        <Action label={t('rightSidebar.contextNotesTodo.todo.openPlan')} onClick={() => onOpenPlan(data.plan?.id ?? '')} />
                    </Actions>
                ) : null}
                <div className="space-y-1.5 pe-12">
                <Row>
                    <span className="min-w-0 flex-1 break-words">{title || t('chat.toolPart.knowledge.result.saved')}</span>
                </Row>
                {title ? <div className="typography-micro text-muted-foreground">{t('chat.toolPart.knowledge.result.saved')}</div> : null}
                {data.warning ? (
                    <div dir="auto" className="typography-meta rounded-md px-2 py-1 text-foreground" style={{ backgroundColor: 'var(--status-warning-background)' }}>
                        {data.warning}
                    </div>
                ) : null}
                </div>
            </div>
        );
    }

    return (
        <div className="space-y-1.5">
            <Actions>
                {output.action === 'knowledge.show' && data.planId ? (
                    <Action label={t('rightSidebar.contextNotesTodo.todo.openPlan')} onClick={() => onOpenPlan(data.planId ?? '')} />
                ) : null}
                {onOpenPanel ? <Action label={t('contextRail.surface.notes')} onClick={onOpenPanel} /> : null}
            </Actions>
            <div className="typography-meta pe-12 text-foreground">
                {t(output.action === 'knowledge.show' ? 'chat.toolPart.knowledge.result.opened' : 'chat.toolPart.knowledge.result.deleted')}
            </div>
        </div>
    );
};

PialoKnowledgeToolOutput.displayName = 'PialoKnowledgeToolOutput';

export const KnowledgeToolSummary: React.FC<{ output: KnowledgeToolOutput }> = ({ output }) => {
    const directory = useEffectiveDirectory();
    const mobileActions = useMobileAppActions();
    const projectId = output.data.projectId;
    const owner = React.useMemo(
        () => (projectId ? resolvePlanRequestOwner(directory ?? null, projectId) : null),
        [directory, projectId],
    );

    const openPlan = React.useCallback((planId: string) => {
        if (!owner) return;
        if (mobileActions) {
            const title = [...(output.data.plans ?? []), output.data.plan].find((plan) => plan?.id === planId)?.title ?? '';
            mobileActions.openPlan({ id: planId, title, projectRef: owner });
            return;
        }
        if (directory) useUIStore.getState().openProjectKnowledgePlan(directory, resolveProjectContextId(owner), planId);
    }, [directory, mobileActions, output.data.plan, output.data.plans, owner]);
    const openPanel = React.useCallback(() => {
        if (directory) useUIStore.getState().openContextPanelTab(directory, { mode: 'notes' });
    }, [directory]);

    return (
        <PialoKnowledgeToolOutput
            output={output}
            onOpenPlan={openPlan}
            onOpenPanel={mobileActions ? null : openPanel}
        />
    );
};

KnowledgeToolSummary.displayName = 'KnowledgeToolSummary';
