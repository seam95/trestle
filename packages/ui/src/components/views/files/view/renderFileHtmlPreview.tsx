import { type useFileAssets } from './useFileAssets';
import { type useFileTabs } from './useFileTabs';
import { useI18n } from '@/lib/i18n';

export function renderFileHtmlPreview({ fileAssets, tabs, t }: {
  fileAssets: Pick<ReturnType<typeof useFileAssets>, 'htmlPreview' | 'htmlPreviewFrameRef'>;
  tabs: Pick<ReturnType<typeof useFileTabs>, 'selectedFile'>;
  t: ReturnType<typeof useI18n>['t'];
}) {
  const { htmlPreview, htmlPreviewFrameRef } = fileAssets;
  const { selectedFile } = tabs;
  if (!selectedFile) return null;
  return (
            htmlPreview.status === 'loading' ? (
              <div className="flex h-full items-center justify-center text-muted-foreground typography-ui-label">
                {t('common.loading')}
              </div>
            ) : (
            <div className="h-full overflow-hidden">
              <iframe
                ref={htmlPreviewFrameRef}
                src={htmlPreview.status === 'ready' ? htmlPreview.url : undefined}
                srcDoc={undefined}
                className="w-full h-full border-none"
                sandbox="allow-scripts allow-forms allow-popups allow-modals allow-downloads"
                title={t('filesView.editor.htmlPreviewTitle')}
              />
            </div>
            )
  );
}
