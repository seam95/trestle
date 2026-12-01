import React from 'react';


export function useComposerDropState() {
    const [isDragging, setIsDragging] = React.useState(false);

    const [isInternalDrag, setIsInternalDrag] = React.useState(false);
    const dropZoneRef = React.useRef<HTMLDivElement>(null);

    const dragEnterCountRef = React.useRef(0);


    const suppressNextFileMentionPasteRef = React.useRef(false);

    const suppressNextFileMentionPasteTimeoutRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

    return {
    isDragging, setIsDragging, isInternalDrag, setIsInternalDrag, dropZoneRef, dragEnterCountRef,
    suppressNextFileMentionPasteRef, suppressNextFileMentionPasteTimeoutRef,
    };
}
