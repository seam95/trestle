import * as React from 'react'

import { Icon } from '@/components/icon/Icon'
import { cn } from '@/lib/utils'

import { z } from 'zod'

import { useI18n } from '@/lib/i18n'

import { blockNode, blockPath, blockProps, cardDecision, type BlockValue } from './catalog'
import { seriesColor } from '../lib/visualKit'
import {
  CardTitleContext,
  FormContext,
  InCardContext,
  NodeRendererContext,
  PathContext,
  RowTrailingContext,
} from './uiBlockContext'
import { useStepsFitRow } from '@/hooks/useStepsFitRow'

import { Children, CardNoteSlot, AnsweredCard } from './uiBlockTree'
import { display, formatNumber, number, type NodeProps, toneFill, toneText, useBlockProps } from './uiBlockValues'
import { Markdown, CardTitle } from './uiBlockShared'

function Node({ value }: { value: BlockValue }) {
  const Renderer = React.useContext(NodeRendererContext)
  return <Renderer value={value} />
}

function Stack({ props }: NodeProps) {
  const value = useBlockProps(blockProps.Stack, props);
  return value && <div className="flex flex-col gap-3"><Children nodes={value.children} /></div>;
}

function Row({ props }: NodeProps) {
  const value = useBlockProps(blockProps.Row, props);
  const trailing = React.useContext(RowTrailingContext);
  if (!value) return null;
  const stats = value.children.length > 0 && value.children.every((child) => blockNode.safeParse(child).data?.typeName === 'Stat');
  return (
    <div
      className={stats
        ? 'grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-3 [&>div]:w-full'
        : 'flex flex-wrap items-stretch gap-3 [&>div]:min-w-[12rem] [&>div]:flex-1 [&>button]:self-center [&>span]:self-center'}
    >
      <RowTrailingContext.Provider value={null}><Children nodes={value.children} /></RowTrailingContext.Provider>
      {trailing}
    </div>
  );
}

const isBadgeNode = (value: BlockValue) => blockNode.safeParse(value).data?.typeName === 'Badge';


function Card({ props }: NodeProps) {
  const value = useBlockProps(blockProps.Card, props);
  const form = React.useContext(FormContext);
  const path = React.useContext(PathContext);
  if (!value) return null;
  const card: BlockValue = { type: 'element', typeName: 'Card', props: { title: value.title, children: value.children } };
  const decision = form.folds ? cardDecision(card, form.titles) : null;
  if (decision !== null && form.chosen.has(decision)) return <AnsweredCard title={value.title} decision={decision} />;
  const badges = value.title ? value.children.findIndex((child) => !isBadgeNode(child)) : 0;
  const headerBadges = badges === -1 ? value.children.length : badges;
  const body = <Children nodes={value.children} skip={headerBadges} />;
  return (
    <div className="tr-box flex flex-col gap-2">
      {value.title && (
        <div className="flex items-start gap-2">
          <CardTitle title={value.title} className="min-w-0 flex-1" />
          {headerBadges > 0 && (
            <span className="flex shrink-0 flex-wrap justify-end gap-1">
              {value.children.slice(0, headerBadges).map((child, index) => (
                <PathContext.Provider key={index} value={blockPath(path, index)}><Node value={child} /></PathContext.Provider>
              ))}
            </span>
          )}
        </div>
      )}
      <InCardContext.Provider value>
        <CardTitleContext.Provider value={value.title}>
          {decision === null ? body : <CardNoteSlot decision={decision} card={card}>{body}</CardNoteSlot>}
        </CardTitleContext.Provider>
      </InCardContext.Provider>
    </div>
  );
}

function Text({ props }: NodeProps) {
  const value = useBlockProps(blockProps.Text, props);
  return value && <Markdown source={value.markdown} />;
}

function Badge({ props }: NodeProps) {
  const value = useBlockProps(blockProps.Badge, props);
  if (!value) return null;
  return (
    <span className="tr-badge w-fit" data-tone={value.tone && value.tone !== 'neutral' ? value.tone : undefined}>
      {value.label}
    </span>
  );
}

function Callout({ props }: NodeProps) {
  const value = useBlockProps(blockProps.Callout, props);
  if (!value) return null;
  const tone = value.tone ?? 'neutral';
  const icon = tone === 'error' || tone === 'warning' ? 'error-warning' : tone === 'success' ? 'checkbox-circle' : 'information';
  const banner = tone === 'error' || tone === 'warning';
  return (
    <div className={cn('flex gap-2', banner ? cn('rounded-xl px-3 py-2', toneFill[tone]) : 'px-1')}>
      <Icon name={icon} className={cn('mt-[3px] size-4 shrink-0', toneText[tone])} />
      <div className="min-w-0 flex-1">
        {value.title && <div className={cn('font-medium', banner && toneText[tone])}>{value.title}</div>}
        <Markdown source={value.markdown} />
      </div>
    </div>
  );
}

function KeyValue({ props }: NodeProps) {
  const value = useBlockProps(blockProps.KeyValue, props);
  if (!value) return null;
  return (
    <dl className="m-0 grid max-w-lg grid-cols-[fit-content(55%)_minmax(0,1fr)] gap-y-0.5">
      {value.items.map((item, index) => (
        <React.Fragment key={index}>
          <dt className="flex min-w-0 items-baseline gap-3 text-muted-foreground">
            <span className="min-w-0 [overflow-wrap:anywhere]">{item.label}</span>
            <span aria-hidden className="min-w-4 flex-1 border-b border-dotted border-border" />
          </dt>
          <dd className="m-0 flex min-w-0 items-baseline">
            <span aria-hidden className="min-w-0 flex-1 border-b border-dotted border-border" />
            <span className="ps-3 text-end tabular-nums [overflow-wrap:anywhere]">{display(item.value)}</span>
          </dd>
        </React.Fragment>
      ))}
    </dl>
  );
}

const tableCell = (cell: string | number | undefined) => (cell === undefined ? '' : number.safeParse(cell).success
  ? display(cell)
  : String(cell).replace(/(\\*)\|/g, (match, slashes: string) => (slashes.length % 2 ? match : `${slashes}\\|`)).replace(/\r?\n/g, ' '));

function Table({ props }: NodeProps) {
  const value = useBlockProps(blockProps.Table, props);
  if (!value || value.columns.length === 0) return null;
  const numeric = value.columns.map((_, index) => value.rows.length > 0 && value.rows.every((row) => number.safeParse(row[index]).success));
  const lines = [
    `| ${value.columns.map((column) => tableCell(column)).join(' | ')} |`,
    `| ${numeric.map((isNumeric) => (isNumeric ? '---:' : '---')).join(' | ')} |`,
    ...value.rows.map((row) => `| ${value.columns.map((_, index) => tableCell(row[index])).join(' | ')} |`),
  ];
  return <TableMarkdown source={lines.join('\n')} />;
}

const TABLE_IN_CARD = [
  '[&_[data-streamdown=table-wrapper]]:w-full! [&_[data-streamdown=table]]:w-full!',
  '[&_[data-streamdown=table-wrapper]>div]:border-0! [&_[data-streamdown=table-wrapper]>div]:bg-transparent!',
  '[&_[data-streamdown=table-cell]]:border-e-0! [&_[data-streamdown=table-header-cell]]:border-e-0!',
  '[&_tr>*:first-child]:ps-0! [&_tr>*:last-child]:pe-0!',
].join(' ');

function TableMarkdown({ source }: { source: string }) {
  const inCard = React.useContext(InCardContext);
  return <Markdown source={source} className={inCard ? TABLE_IN_CARD : undefined} />;
}

const deltaDirection = (delta: string) => (/^\+/.test(delta) ? 'up' : /^[-\u2212]/.test(delta) ? 'down' : null);

function Stat({ props }: NodeProps) {
  const value = useBlockProps(blockProps.Stat, props);
  if (!value) return null;
  const direction = value.delta ? deltaDirection(value.delta) : null;
  return (
    <div className="tr-box flex w-fit min-w-[10rem] flex-col gap-1">
      <span className="typography-meta text-muted-foreground">{value.label}</span>
      <span className="text-[1.625rem] font-semibold leading-tight tracking-[-0.01em] tabular-nums">{display(value.value)}</span>
      {value.delta && (
        <span className="tr-badge w-fit gap-0.5 tabular-nums" data-tone={value.tone && value.tone !== 'neutral' ? value.tone : undefined}>
          {direction && <Icon name={direction === 'up' ? 'arrow-up' : 'arrow-down'} className="size-3" />}
          {direction ? value.delta.slice(1) : value.delta}
        </span>
      )}
    </div>
  );
}

function Progress({ props }: NodeProps) {
  const { t } = useI18n();
  const value = useBlockProps(blockProps.Progress, props);
  if (!value) return null;
  const max = value.max ?? 100;
  const share = Math.max(0, Math.min(1, value.value / max));
  const done = share >= 1;
  const percent = done ? 100 : Math.max(0, Math.min(99, Math.floor((value.value * 100) / max)));
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 truncate">{value.label}</span>
        <span className="flex shrink-0 items-baseline gap-2 tabular-nums">
          {max !== 100 && (
            <span className="typography-meta text-muted-foreground">
              {t('chat.uiBlock.progress.ofTotal', { value: formatNumber(value.value), max: formatNumber(max) })}
            </span>
          )}
          <span className={cn('flex items-center gap-0.5 font-semibold', done && 'text-[var(--status-success)]')}>
            {done && <Icon name="check" className="size-3.5" />}
            {percent}%
          </span>
        </span>
      </div>
      <div className="tr-track h-2 overflow-hidden rounded-full" role="progressbar" aria-valuenow={value.value} aria-valuemax={max} aria-label={value.label}>
        <div
          className="tr-bar-grow h-full rounded-full"
          style={{ width: `${share * 100}%`, background: done ? 'var(--status-success)' : seriesColor(0) }}
        />
      </div>
    </div>
  );
}

type StepStatus = z.infer<typeof blockProps.Steps>['items'][number]['status'];

function StepMark({ status, index }: { status: StepStatus; index: number }) {
  const base = 'flex size-[1.125rem] shrink-0 items-center justify-center rounded-full';
  if (status === 'done') {
    return <span className={cn(base, 'bg-[var(--status-success)] text-background')}><Icon name="check" className="size-3" /></span>;
  }
  if (status === 'blocked') {
    return <span className={cn(base, 'bg-[var(--status-error)] text-[0.6875rem] font-bold text-background')}>!</span>;
  }
  if (status === 'current') {
    return (
      <span className={cn(base, 'bg-[var(--primary)] shadow-[0_0_0_3px_color-mix(in_srgb,var(--primary)_22%,transparent)]')}>
        <span className="size-1.5 rounded-full bg-background" />
      </span>
    );
  }
  return (
    <span className={cn(base, 'typography-micro tabular-nums shadow-[inset_0_0_0_1.5px_color-mix(in_srgb,var(--foreground)_22%,transparent)]', status === 'todo' ? 'text-muted-foreground' : 'text-foreground')}>
      {index + 1}
    </span>
  );
}

const stepTitleTone = {
  done: '',
  current: 'text-[var(--primary-text)]',
  blocked: 'text-[var(--status-error-text)]',
  todo: 'text-muted-foreground',
} satisfies Record<NonNullable<StepStatus>, string>;

const stepLine = (status: StepStatus) => (status === 'done' ? 'bg-[var(--status-success)]' : 'bg-[color-mix(in_srgb,var(--foreground)_12%,transparent)]');

function Steps({ props }: NodeProps) {
  const value = useBlockProps(blockProps.Steps, props);
  const [ref, fits] = useStepsFitRow(value?.direction === 'row' ? value.items.length : 0);
  if (!value) return null;
  return <div ref={ref} className="ps-[3px] pt-[3px]">{value.direction === 'row' && fits ? <StepsRow items={value.items} /> : <StepsColumn items={value.items} />}</div>;
}

type StepItems = z.infer<typeof blockProps.Steps>['items'];

function StepText({ item }: { item: StepItems[number] }) {
  return (
    <>
      <div className={cn('font-medium', item.status ? stepTitleTone[item.status] : '')}>{item.title}</div>
      <Markdown source={item.markdown} className="typography-meta text-muted-foreground" />
    </>
  );
}

function StepsRow({ items }: { items: StepItems }) {
  return (
    <div className="grid" role="list" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
      {items.map((item, index) => (
        <div key={index} className="flex min-w-0 flex-col gap-1.5" role="listitem">
          <div className="flex items-center">
            <StepMark status={item.status} index={index} />
            {index < items.length - 1 && <span className={cn('mx-1.5 h-0.5 flex-1 rounded-full', stepLine(item.status))} />}
          </div>
          <div className="min-w-0 pe-3"><StepText item={item} /></div>
        </div>
      ))}
    </div>
  );
}

function StepsColumn({ items }: { items: StepItems }) {
  return (
    <div className="flex flex-col" role="list">
      {items.map((item, index) => (
        <div key={index} className="flex gap-2.5" role="listitem">
          <div className="flex flex-col items-center pt-[3px]">
            <StepMark status={item.status} index={index} />
            {index < items.length - 1 && <span className={cn('my-1 min-h-3 w-0.5 flex-1 rounded-full', stepLine(item.status))} />}
          </div>
          <div className={cn('min-w-0 flex-1', index < items.length - 1 && 'pb-3')}><StepText item={item} /></div>
        </div>
      ))}
    </div>
  );
}

export { Stack, Row, Card, Text, Badge, Callout, KeyValue, Table, Stat, Progress, Steps }
