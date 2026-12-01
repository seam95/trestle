import type { ChatQuoteAnchor } from '@/lib/chatQuoteAnchor'

export interface PageQuoteMark {
  id: string
  anchor: ChatQuoteAnchor
  focused: boolean
}

export interface PageFrameHandle {
  partId: string
  reveal: (anchor: ChatQuoteAnchor) => void
  setMarks: (marks: readonly PageQuoteMark[]) => void
  clearSelection: () => void
}

const frames = new Map<string, PageFrameHandle>()

export function registerPageFrame(handle: PageFrameHandle): () => void {
  frames.set(handle.partId, handle)
  return () => {
    if (frames.get(handle.partId) === handle) frames.delete(handle.partId)
  }
}

export function revealPageAnchor(partId: string, anchor: ChatQuoteAnchor): boolean {
  const frame = frames.get(partId)
  if (!frame) return false
  frame.reveal(anchor)
  return true
}

export function setPageMarks(partId: string, marks: readonly PageQuoteMark[]): void {
  frames.get(partId)?.setMarks(marks)
}

export function clearOtherPageSelections(activePartId: string, keepActive: boolean): void {
  for (const [partId, frame] of frames) {
    if (partId !== activePartId) frame.clearSelection()
  }
  if (!keepActive) frames.get(activePartId)?.clearSelection()
}
