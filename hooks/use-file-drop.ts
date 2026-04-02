"use client";

import React from "react";

type UseFileDropParams = {
  onFilesSelected: (files: File[]) => void;
  disabled?: boolean;
};

export function useFileDrop(params: UseFileDropParams) {
  const { onFilesSelected, disabled = false } = params;
  const [isDragActive, setIsDragActive] = React.useState(false);
  const dragDepthRef = React.useRef(0);

  const onDragEnter = React.useCallback(
    (event: React.DragEvent<HTMLElement>) => {
      event.preventDefault();
      event.stopPropagation();
      if (disabled) return;
      dragDepthRef.current += 1;
      setIsDragActive(true);
    },
    [disabled]
  );

  const onDragOver = React.useCallback(
    (event: React.DragEvent<HTMLElement>) => {
      event.preventDefault();
      event.stopPropagation();
      if (disabled) return;
      if (!isDragActive) setIsDragActive(true);
    },
    [disabled, isDragActive]
  );

  const onDragLeave = React.useCallback((event: React.DragEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (disabled) return;
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragActive(false);
    }
  }, [disabled]);

  const onDrop = React.useCallback(
    (event: React.DragEvent<HTMLElement>) => {
      event.preventDefault();
      event.stopPropagation();
      if (disabled) return;
      dragDepthRef.current = 0;
      setIsDragActive(false);
      const files = Array.from(event.dataTransfer?.files || []);
      if (files.length > 0) {
        onFilesSelected(files);
      }
    },
    [disabled, onFilesSelected]
  );

  return {
    isDragActive,
    dropzoneProps: {
      onDragEnter,
      onDragOver,
      onDragLeave,
      onDrop,
    },
  };
}
