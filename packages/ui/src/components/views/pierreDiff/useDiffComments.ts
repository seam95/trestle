import { useCallback, useEffect, useMemo, useRef, type RefObject } from 'react';
import type { FileDiff as PierreFileDiff, FileDiffMetadata, SelectedLineRange } from '@pierre/diffs';
import {
  isWholeFileComment,
  useInlineCommentController,
} from '@/components/comments';
import { diffLineSource } from '@/lib/diff/selectedDiffLines';
import { textLineSource } from '@/lib/commentAnchor';
import type { DiffCommentOrigin } from '@/lib/diffCommentOrigin';
import { extractSelectedCode } from './diffSelection';
import type { DiffAnnotation } from './types';

interface DiffCommentsInput {
  original: string;
  modified: string;
  incomingFileDiff: FileDiffMetadata | undefined;
  fileName: string | undefined;
  language: string;
  commentOrigin: DiffCommentOrigin | undefined;
  enableComments: boolean;
  isMobile: boolean;
  diffInstanceRef: RefObject<PierreFileDiff<DiffAnnotation> | null>;
}

export const useDiffComments = ({
  original,
  modified,
  incomingFileDiff,
  fileName,
  language,
  commentOrigin,
  enableComments,
  isMobile,
  diffInstanceRef,
}: DiffCommentsInput) => {
  const commentLineSources = useMemo(() => (incomingFileDiff
    ? { additions: diffLineSource(incomingFileDiff, 'additions'), deletions: diffLineSource(incomingFileDiff, 'deletions') }
    : { additions: modified ? textLineSource(modified) : null, deletions: original ? textLineSource(original) : null }
  ), [incomingFileDiff, modified, original]);
  const diffCommentController = useInlineCommentController<SelectedLineRange>({
    source: 'diff',
    fileLabel: fileName || 'unknown',
    origin: commentOrigin,
    language,
    getCodeForRange: (range) => extractSelectedCode(original, modified, incomingFileDiff, range),
    toStoreRange: (range) => ({
      startLine: range.start,
      endLine: range.end,
      side: range.side === 'deletions' ? 'original' : 'modified',
    }),
    fromDraftRange: (draft) => ({
      start: draft.startLine,
      end: draft.endLine,
      side: draft.side === 'original' ? 'deletions' : 'additions',
    }),
    lineSource: (range) => (!enableComments || (range.endSide && range.endSide !== range.side)
      ? null
      : commentLineSources[range.side === 'deletions' ? 'deletions' : 'additions']),
    contentVersion: commentLineSources,
    onSelectionMoved: (range) => moveSelectionRef.current(range),
  });

  const {
    drafts: diffDrafts,
    selection,
    setSelection,
    commentText,
    setCommentText,
    editingDraftId,
    saveComment,
    cancel,
    startEdit,
    deleteDraft,
  } = diffCommentController;
  const fileDrafts = useMemo(() => diffDrafts.filter((draft) => !isWholeFileComment(draft)), [diffDrafts]);

  const selectionRef = useRef<SelectedLineRange | null>(null);
  const moveSelectionRef = useRef<(range: SelectedLineRange) => void>(() => {});
  const editingDraftIdRef = useRef<string | null>(null);
  const commentTextRef = useRef('');
  const isApplyingSelectionRef = useRef(false);
  const lastAppliedSelectionRef = useRef<SelectedLineRange | null>(null);

  useEffect(() => {
    selectionRef.current = selection;
  }, [selection]);

  useEffect(() => {
    editingDraftIdRef.current = editingDraftId;
  }, [editingDraftId]);

  useEffect(() => {
    commentTextRef.current = commentText;
  }, [commentText]);

  const handleSelectionChange = useCallback((range: SelectedLineRange | null) => {
    if (!enableComments) {
      return;
    }

    if (isApplyingSelectionRef.current) {
      return;
    }

    const prevSelection = selectionRef.current;

    if (!range && prevSelection && commentTextRef.current.trim()) {
      return;
    }

    if (isMobile && prevSelection && range && range.side === prevSelection.side) {
      const start = Math.min(prevSelection.start, range.start);
      const end = Math.max(prevSelection.end, range.end);
      setSelection({ ...range, start, end });
    } else {
      setSelection(range);
    }
    lastAppliedSelectionRef.current = range;

    if (range) {
      if (!editingDraftIdRef.current) {
        setCommentText('');
      }
    }
  }, [enableComments, isMobile, setCommentText, setSelection]);

  const handleCancelComment = useCallback(() => {
    cancel();
  }, [cancel]);

  const paintSelection = useCallback((range: SelectedLineRange) => {
    try {
      isApplyingSelectionRef.current = true;
      diffInstanceRef.current?.setSelectedLines(range);
      lastAppliedSelectionRef.current = range;
    } catch {
      // The rows are not there to paint; the comment field still moves.
    } finally {
      isApplyingSelectionRef.current = false;
    }
  }, [diffInstanceRef]);
  const selectionMovedRef = useRef(false);
  useEffect(() => {
    moveSelectionRef.current = (range) => {
      selectionMovedRef.current = true;
      setSelection(range);
    };
  }, [setSelection]);
  useEffect(() => {
    if (!selectionMovedRef.current || !selection) return;
    selectionMovedRef.current = false;
    paintSelection(selection);
  }, [paintSelection, selection]);

  const handleSaveComment = useCallback((textToSave: string, rangeOverride?: SelectedLineRange) => {
    return saveComment(textToSave, rangeOverride ?? selection ?? undefined);
  }, [saveComment, selection]);

  const applySelection = useCallback((range: SelectedLineRange) => {
    setSelection(range);
    const instance = diffInstanceRef.current;
    if (!instance) return;
    try {
      isApplyingSelectionRef.current = true;
      instance.setSelectedLines(range);
      lastAppliedSelectionRef.current = range;
    } catch {
      // ignore
    } finally {
      isApplyingSelectionRef.current = false;
    }
  }, [diffInstanceRef, setSelection]);

  return {
    selection,
    setSelection,
    commentText,
    setCommentText,
    editingDraftId,
    startEdit,
    deleteDraft,
    fileDrafts,
    selectionRef,
    editingDraftIdRef,
    commentTextRef,
    isApplyingSelectionRef,
    lastAppliedSelectionRef,
    handleSelectionChange,
    handleCancelComment,
    handleSaveComment,
    paintSelection,
    applySelection,
  };
};
