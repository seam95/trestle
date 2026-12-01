import { type useFileSaving } from './useFileSaving';
import { type useFilePreviewModes, type useFileDiagram } from './useFilePreviewModes';
import { type useFileTabs } from './useFileTabs';

export function useFileSaveButtons({ diagram, filePreviewModes, fileSaving, tabs }: {
  diagram: Pick<ReturnType<typeof useFileDiagram>, 'diagramAutoSaveTimerRef' | 'diagramEditorRef' | 'setDiagramSaved'>;
  filePreviewModes: Pick<ReturnType<typeof useFilePreviewModes>, 'saveDiagramXml'>;
  fileSaving: Pick<ReturnType<typeof useFileSaving>, 'saveDraft'>;
  tabs: Pick<ReturnType<typeof useFileTabs>, 'selectedFile'>;
}) {
  const { diagramAutoSaveTimerRef, diagramEditorRef, setDiagramSaved } = diagram;
  const { saveDiagramXml } = filePreviewModes;
  const { saveDraft: _saveDraft } = fileSaving;
  const { selectedFile } = tabs;
    const saveDiagram = async () => {
      const xml = diagramEditorRef.current?.getXml();
      if (diagramAutoSaveTimerRef.current) {
        clearTimeout(diagramAutoSaveTimerRef.current);
        diagramAutoSaveTimerRef.current = null;
      }
      if (selectedFile?.path && xml) {
        const saved = await saveDiagramXml(selectedFile.path, xml);
        if (!saved) return;
        setDiagramSaved(true);
        setTimeout(() => setDiagramSaved(false), 1500);
      }
    };

  return { saveDiagram };
}
