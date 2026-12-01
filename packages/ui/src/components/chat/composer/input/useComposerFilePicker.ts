import type { useI18n } from '@/lib/i18n';
import type { useComposerFileIntake } from './useComposerFileIntake';
import React from 'react';

type Dependencies = {
    fileIntake: Pick<ReturnType<typeof useComposerFileIntake>, 'attachFilesWithCitation'>;
    i18n: Pick<ReturnType<typeof useI18n>, 't'>;
};

export function useComposerFilePicker({
    fileIntake, i18n,
}: Dependencies) {
    const { attachFilesWithCitation } = fileIntake;
    const { t: _t } = i18n;

    const fileInputRef = React.useRef<HTMLInputElement>(null);

    const attachFiles = React.useCallback(async (files: FileList | File[]) => {
        await attachFilesWithCitation(Array.isArray(files) ? files : Array.from(files));
    }, [attachFilesWithCitation]);

    const handlePickLocalFiles = React.useCallback(() => {
        fileInputRef.current?.click();
    }, []);

    const handleLocalFileSelect = React.useCallback(async (event: React.ChangeEvent<HTMLInputElement>) => {
        const files = event.target.files;
        if (!files) return;
        await attachFiles(files);
        event.target.value = '';
    }, [attachFiles]);

    return {
        handlePickLocalFiles, fileInputRef, handleLocalFileSelect,
    };
}
