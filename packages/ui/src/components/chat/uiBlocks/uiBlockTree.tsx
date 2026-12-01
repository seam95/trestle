import * as React from 'react'

import { Button as UiButton } from '@/components/ui/button'
import { Icon } from '@/components/icon/Icon'
import { useI18n } from '@/lib/i18n'

import { blockPath, noteSlot, type BlockValue } from './catalog'
import {
  FormContext,
  NodeRendererContext,
  PathContext,
  RowTrailingContext,
  SlotContext,
} from './uiBlockContext'
import { isButtonNode } from './uiBlockValues'
import { CardTitle, ShortTextarea } from './uiBlockShared'

function Node({ value }: { value: BlockValue }) {
  const Renderer = React.useContext(NodeRendererContext)
  return <Renderer value={value} />
}


function Children({ nodes, skip = 0 }: { nodes: BlockValue[]; skip?: number }) {
  const path = React.useContext(PathContext);
  const slot = React.useContext(SlotContext);
  const groups: Array<Array<{ node: BlockValue; index: number }>> = [];
  nodes.forEach((node, index) => {
    if (index < skip) return;
    const last = groups.at(-1);
    if (last && isButtonNode(node) && isButtonNode(last[0].node)) last.push({ node, index });
    else groups.push([{ node, index }]);
  });
  const child = ({ node, index }: { node: BlockValue; index: number }) => (
    <PathContext.Provider key={index} value={blockPath(path, index)}><Node value={node} /></PathContext.Provider>
  );
  return (
    <>
      {groups.map((group) => {
        const here = slot && slot.parent === path && slot.index === group[0].index ? slot : null;
        const trailing = here?.trailing;
        const drawn = group.length > 1 || (trailing && isButtonNode(group[0].node))
          ? <div className="flex flex-wrap items-center gap-2">{group.map(child)}{trailing}</div>
          : trailing ? <RowTrailingContext.Provider value={trailing}>{child(group[0])}</RowTrailingContext.Provider> : child(group[0]);
        return (
          <React.Fragment key={group[0].index}>
            {here?.element}
            {drawn}
          </React.Fragment>
        );
      })}
    </>
  );
}

function CardNoteSlot({ decision, card, children }: { decision: string; card: BlockValue; children: React.ReactNode }) {
  const { t } = useI18n();
  const form = React.useContext(FormContext);
  const path = React.useContext(PathContext);
  const note = form.notes.get(decision) ?? '';
  const [open, setOpen] = React.useState(note !== '');
  const [opened, setOpened] = React.useState(false);
  const place = noteSlot(card);
  if (!place || (form.disabled && !note)) return <>{children}</>;
  const element = open ? (
    <ShortTextarea
      value={note}
      placeholder={t('chat.uiBlock.note.placeholder')}
      aria-label={t('chat.uiBlock.note.label')}
      disabled={form.disabled}
      onChange={(event) => form.setNote(decision, event.target.value)}
      rows={1}
      autoFocus={opened}
    />
  ) : null;
  const trailing = form.disabled ? null : !open ? (
    <UiButton
      type="button"
      variant="ghost"
      size="icon"
      className="text-muted-foreground hover:bg-transparent hover:text-foreground"
      aria-label={t('chat.uiBlock.note.add')}
      title={t('chat.uiBlock.note.add')}
      onClick={() => {
        setOpen(true);
        setOpened(true);
      }}
    >
      <Icon name="sticky-note" className="size-4" />
    </UiButton>
  ) : (
    <UiButton
      type="button"
      variant="ghost"
      className="text-muted-foreground hover:bg-transparent hover:text-foreground"
      disabled={!note.trim()}
      onClick={() => form.answerWithNote(decision)}
    >
      {t('chat.uiBlock.note.answerOnly')}
    </UiButton>
  );
  const slot = { parent: place.parent ? `${path}/${place.parent}` : path, index: place.index, element, trailing };
  return <SlotContext.Provider value={slot}>{children}</SlotContext.Provider>;
}

function NoteToggle({ onOpen }: { onOpen: () => void }) {
  const { t } = useI18n();
  return (
    <UiButton
      type="button"
      variant="ghost"
      size="xs"
      className="w-fit px-0 has-[>svg]:px-0 text-muted-foreground hover:bg-transparent hover:text-foreground"
      onClick={onOpen}
    >
      <Icon name="add" className="size-3.5" />
      {t('chat.uiBlock.note.add')}
    </UiButton>
  );
}

function AnsweredCard({ title, decision }: { title: string; decision: string }) {
  const { t } = useI18n();
  const form = React.useContext(FormContext);
  const button = form.chosen.get(decision) ?? null;
  const note = form.notes.get(decision)?.trim() ?? '';
  return (
    <div className="tr-box @container flex flex-col gap-0.5 py-2">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 @[32rem]:flex-nowrap">
        <CardTitle title={title} className="min-w-0 basis-full @[32rem]:order-1 @[32rem]:flex-1 @[32rem]:truncate @[32rem]:[&_p]:truncate" />
        <Icon name="checkbox-circle" className="size-4 shrink-0 text-[var(--status-success)]" />
        <span className="min-w-0 flex-1 truncate typography-ui-label font-medium text-[var(--primary-text)] @[32rem]:order-2 @[32rem]:max-w-[50%] @[32rem]:flex-none">
          {button ?? t('chat.uiBlock.note.label')}
        </span>
        {!form.disabled && (
          <UiButton
            type="button"
            variant="ghost"
            size="xs"
            className="shrink-0 text-muted-foreground hover:bg-transparent hover:text-foreground @[32rem]:order-3"
            onClick={() => form.reopen(decision)}
          >
            {t('chat.uiBlock.change')}
          </UiButton>
        )}
      </div>
      {note && <div className="line-clamp-2 ps-6 typography-meta text-muted-foreground">{note}</div>}
    </div>
  );
}
export { Children, CardNoteSlot, NoteToggle, AnsweredCard }
