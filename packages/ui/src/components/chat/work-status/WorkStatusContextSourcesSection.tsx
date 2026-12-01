import React from 'react';
import type { McpServerView } from '@pialo/contracts';
import type { Message } from '@/lib/pi/model';

import { Icon } from '@/components/icon/Icon';
import type { IconName } from '@/components/icon/icons';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import { useI18n } from '@/lib/i18n';
import { normalizePath } from '@/lib/pathNormalization';
import { getDirectoryForFilePath } from '@/lib/path-utils';
import { cn } from '@/lib/utils';
import { useMcpStatusSnapshot } from '@/hooks/useMcpStatusSnapshot';
import { useUIStore } from '@/stores/useUIStore';
import { usePiCatalogStore, type SkillCatalogEntry } from '@/stores/piCatalog';
import { useDirectorySync } from '@/sync/sync-context';
import type { State } from '@/sync/types';
import {
  resolveLoadedSkillTarget,
  sameLoadedSkills,
  selectLoadedSkills,
  type LoadedSkill,
  type LoadedSkillSource,
} from './loadedSkills';
import {
  WorkStatusCollapsibleSection,
  WorkStatusRow,
  WorkStatusValue,
} from './WorkStatusPrimitives';
import { useReportWorkStatusPresence } from './presenceContext';
import { useLeaveWorkStatus } from './leaveWorkStatus';
import { WorkStatusTouchContext } from './touchContext';

type Props = {
  sessionId: string | null;
  directory: string | null;
};

const SECTION_ID = 'contextSources';
const SKILLS_GROUP_ID = 'contextSources.skills';
const MCP_GROUP_ID = 'contextSources.mcp';
const EMPTY_SKILLS: readonly SkillCatalogEntry[] = [];
const EMPTY_MESSAGES: readonly Message[] = [];
const EMPTY_LOADED_SKILLS: readonly LoadedSkill[] = [];

const SOURCE_LABEL_KEYS = {
  read: 'chat.workStatus.loadedSkills.sourceRead',
  command: 'chat.workStatus.loadedSkills.sourceCommand',
  tool: 'chat.workStatus.loadedSkills.sourceTool',
  attached: 'chat.workStatus.loadedSkills.sourceAttached',
} satisfies Record<LoadedSkillSource, 'chat.workStatus.loadedSkills.sourceRead' | 'chat.workStatus.loadedSkills.sourceCommand' | 'chat.workStatus.loadedSkills.sourceTool' | 'chat.workStatus.loadedSkills.sourceAttached'>;

const formatDisplayPath = (filePath: string, directory: string | null): string => {
  const normalizedFile = normalizePath(filePath) ?? filePath;
  const normalizedDir = normalizePath(directory);
  if (normalizedDir && normalizedFile.startsWith(`${normalizedDir}/`)) {
    return normalizedFile.slice(normalizedDir.length + 1);
  }
  return normalizedFile;
};

const useLoadedSkills = (
  sessionId: string | null,
  directory: string | null,
  installed: readonly SkillCatalogEntry[],
): readonly LoadedSkill[] => {
  const lastRef = React.useRef<readonly LoadedSkill[]>(EMPTY_LOADED_SKILLS);
  const selector = React.useCallback((state: State): readonly LoadedSkill[] => {
    if (!sessionId) {
      lastRef.current = EMPTY_LOADED_SKILLS;
      return EMPTY_LOADED_SKILLS;
    }
    const messages = state.message[sessionId] ?? EMPTY_MESSAGES;
    const next = selectLoadedSkills(messages, state.part, installed, directory);
    if (sameLoadedSkills(lastRef.current, next)) return lastRef.current;
    lastRef.current = next;
    return next;
  }, [directory, installed, sessionId]);

  return useDirectorySync(selector, directory ?? undefined);
};

const GroupRow: React.FC<{
  icon: IconName;
  label: string;
  count: number | null;
  expandable: boolean;
  expanded: boolean;
  onToggle: () => void;
  tooltip?: React.ReactNode;
}> = ({ icon, label, count, expandable, expanded, onToggle, tooltip }) => {
  const touch = React.useContext(WorkStatusTouchContext);
  const leading = !touch && expandable ? (
    <span className="relative inline-flex size-[13px] shrink-0 items-center justify-center">
      <span
        className={cn(
          'inline-flex transition-opacity',
          expanded ? 'opacity-0' : 'group-hover/row:opacity-0 group-has-[:focus-visible]/row:opacity-0',
        )}
      >
        <Icon name={icon} className="size-[13px] shrink-0 text-muted-foreground" />
      </span>
      <Icon
        name={expanded ? 'arrow-down-s' : 'arrow-right-s'}
        className={cn(
          'absolute inset-0 size-[13px] text-muted-foreground transition-opacity',
          expanded ? 'opacity-100' : 'opacity-0 group-hover/row:opacity-100 group-has-[:focus-visible]/row:opacity-100',
        )}
      />
    </span>
  ) : undefined;

  return (
    <WorkStatusRow
      icon={leading ? undefined : icon}
      leading={leading}
      label={label}
      className={!touch && expandable ? 'group/row' : undefined}
      value={count !== null ? (
        <span className="flex items-center gap-1.5">
          <WorkStatusValue tone={count === 0 ? 'muted' : 'default'}>{count}</WorkStatusValue>
          {touch && expandable ? (
            <Icon name={expanded ? 'arrow-down-s' : 'arrow-right-s'} className="size-3 shrink-0 text-muted-foreground" />
          ) : null}
        </span>
      ) : null}
      onClick={expandable ? onToggle : undefined}
      expanded={expandable ? expanded : undefined}
      tooltip={tooltip}
    />
  );
};

const SkillsGroup: React.FC<{
  directory: string | null;
  installed: readonly SkillCatalogEntry[];
  loaded: readonly LoadedSkill[];
  count: number | null;
  availableCount: number | null;
}> = ({ directory, installed, loaded, count, availableCount }) => {
  const { t } = useI18n();
  const touch = React.useContext(WorkStatusTouchContext);
  const openContextFile = useUIStore((state) => state.openContextFile);
  const openSettingsAt = useUIStore((state) => state.openSettingsAt);
  const storedExpanded = useUIStore((state) => state.workStatusExpandedSections[SKILLS_GROUP_ID]);
  const setSectionExpanded = useUIStore((state) => state.setWorkStatusSectionExpanded);
  const leaveWorkStatus = useLeaveWorkStatus();

  const installedTargets = React.useMemo(
    () => installed.map((skill) => ({ id: skill.name, name: skill.name, path: skill.path })),
    [installed],
  );

  const open = React.useCallback((skill: LoadedSkill) => {
    const target = resolveLoadedSkillTarget(skill, installedTargets);
    leaveWorkStatus?.();
    if (target.kind === 'file') {
      const derived = getDirectoryForFilePath('', target.path);
      const owner = directory ?? (derived || '/');
      openContextFile(owner, target.path);
      return;
    }
    openSettingsAt('skills.installed', 'skills.list');
  }, [directory, installedTargets, leaveWorkStatus, openContextFile, openSettingsAt]);

  if (count === null && loaded.length === 0) return null;

  const expandable = loaded.length > 0;
  const expanded = storedExpanded ?? true;
  const groupTooltip = availableCount !== null
    ? t(loaded.length === 1 ? 'chat.workStatus.loadedSkills.summaryWithAvailableSingle' : 'chat.workStatus.loadedSkills.summaryWithAvailablePlural', {
        loaded: loaded.length,
        available: availableCount,
      })
    : t(loaded.length === 1 ? 'chat.workStatus.loadedSkills.summarySingle' : 'chat.workStatus.loadedSkills.summaryPlural', {
        count: loaded.length,
      });

  return (
    <>
      <GroupRow
        icon="book-open"
        label={t('chat.workStatus.breakdown.skills')}
        count={count}
        expandable={expandable}
        expanded={expanded}
        onToggle={() => setSectionExpanded(SKILLS_GROUP_ID, !expanded)}
        tooltip={groupTooltip}
      />
      {expandable && expanded ? (
        <ScrollableOverlay outerClassName={touch ? 'max-h-[22rem]' : 'max-h-[13rem]'} disableHorizontal>
          {loaded.map((skill) => {
            const target = resolveLoadedSkillTarget(skill, installedTargets);
            const sourceLabel = skill.source ? t(SOURCE_LABEL_KEYS[skill.source]) : null;
            const metaLine = [sourceLabel, skill.description].filter(Boolean).join(' · ');
            const tooltip = (
              <div className="space-y-0.5">
                <div dir="auto" className="font-medium text-foreground">{skill.name}</div>
                {target.kind === 'file' ? (
                  <div dir="ltr" className="font-mono text-[0.6875rem] leading-4 text-muted-foreground break-all">
                    {formatDisplayPath(target.path, directory)}
                  </div>
                ) : null}
                {metaLine ? (
                  <div dir="auto" className="text-muted-foreground">{metaLine}</div>
                ) : null}
              </div>
            );
            return (
              <WorkStatusRow
                key={skill.id}
                icon="book-open"
                label={skill.name}
                labelDir="auto"
                className="ms-5"
                onClick={() => open(skill)}
                ariaLabel={t('chat.workStatus.loadedSkills.open', { name: skill.name })}
                tooltip={tooltip}
              />
            );
          })}
        </ScrollableOverlay>
      ) : null}
    </>
  );
};

const McpGroup: React.FC<{ servers: readonly McpServerView[] | null }> = ({ servers }) => {
  const { t } = useI18n();
  const storedExpanded = useUIStore((state) => state.workStatusExpandedSections[MCP_GROUP_ID]);
  const setSectionExpanded = useUIStore((state) => state.setWorkStatusSectionExpanded);

  if (servers === null) return null;

  const expandable = servers.length > 0;
  const expanded = storedExpanded ?? false;

  return (
    <>
      <GroupRow
        icon="puzzle"
        label={t('chat.workStatus.breakdown.mcp')}
        count={servers.length}
        expandable={expandable}
        expanded={expanded}
        onToggle={() => setSectionExpanded(MCP_GROUP_ID, !expanded)}
      />
      {expandable && expanded
        ? servers.map((server) => (
          <WorkStatusRow
            key={server.name}
            icon="puzzle"
            label={server.name}
            labelDir="ltr"
            className="ms-5"
          />
        ))
        : null}
    </>
  );
};

export const WorkStatusContextSourcesSection: React.FC<Props> = ({ sessionId, directory }) => {
  const { t } = useI18n();
  const catalogKey = normalizePath(directory) ?? directory ?? '';
  const catalog = usePiCatalogStore((state) => state.directories.get(catalogKey));
  const mcpStatus = useMcpStatusSnapshot(directory);

  const skills = catalog?.skills ?? EMPTY_SKILLS;
  const availableSkillCount = catalog?.loaded ? skills.length : null;
  const loadedSkills = useLoadedSkills(sessionId, directory, skills);
  const loadedSkillCount = sessionId || catalog?.loaded ? loadedSkills.length : null;
  const mcpServers = mcpStatus && !mcpStatus.configErrors?.length
    ? mcpStatus.servers.filter((server) => server.enabled)
    : null;
  const mcpCount = mcpServers?.length ?? null;
  const present = Boolean(sessionId) || (availableSkillCount ?? 0) > 0 || (mcpCount ?? 0) > 0;

  useReportWorkStatusPresence(SECTION_ID, present);

  if (!present) return null;

  const summary = [
    loadedSkillCount !== null
      ? t(loadedSkillCount === 1 ? 'chat.workStatus.breakdown.skillCountSingle' : 'chat.workStatus.breakdown.skillCountPlural', { count: loadedSkillCount })
      : null,
    mcpCount !== null
      ? t(mcpCount === 1 ? 'chat.workStatus.breakdown.mcpCountSingle' : 'chat.workStatus.breakdown.mcpCountPlural', { count: mcpCount })
      : null,
  ].filter((part): part is string => part !== null).join(' · ');

  return (
    <WorkStatusCollapsibleSection
      id={SECTION_ID}
      title={t('chat.workStatus.section.contextBreakdown')}
      icon="stack"
      summary={summary || undefined}
    >
      <SkillsGroup
        directory={directory}
        installed={skills}
        loaded={loadedSkills}
        count={loadedSkillCount}
        availableCount={availableSkillCount}
      />
      <McpGroup servers={mcpServers} />
    </WorkStatusCollapsibleSection>
  );
};
