import React from 'react';
import { type FileCanvasHandle } from '@/components/views/files/fileCanvas';

export function useFileCanvasState() {
  const [canvasRemountNonce, setCanvasRemountNonce] = React.useState(0);
  const canvasEditorRef = React.useRef<FileCanvasHandle | null>(null);
  const [canvasDirty, setCanvasDirty] = React.useState(false);
  const canvasDirtyRef = React.useRef(false);
  canvasDirtyRef.current = canvasDirty;
  const binaryCanvasRef = React.useRef(false);
  const [canvasSaved, setCanvasSaved] = React.useState(false);
  const canvasWrapperRef = React.useRef<HTMLDivElement | null>(null);
  const canvasLastEditAtRef = React.useRef(0);

  return { canvasRemountNonce, setCanvasRemountNonce, canvasEditorRef, canvasDirty, setCanvasDirty, canvasDirtyRef, binaryCanvasRef, canvasSaved, setCanvasSaved, canvasWrapperRef, canvasLastEditAtRef };
}

export function useFileFullscreen() {
  const [isFullscreen, setIsFullscreen] = React.useState(false);
  const changeFullscreen = React.useCallback((next: boolean) => setIsFullscreen(next), []);
  return { isFullscreen, changeFullscreen };
}
