import { useEffect, useRef } from 'react';

export interface UseUnsavedGuardOptions {
  isDirty: boolean;
  onBeforeUnload?: () => void;
}

export function useUnsavedGuard({ isDirty, onBeforeUnload }: UseUnsavedGuardOptions) {
  const isDirtyRef = useRef(isDirty);
  const onBeforeUnloadRef = useRef(onBeforeUnload);

  useEffect(() => {
    isDirtyRef.current = isDirty;
  }, [isDirty]);

  useEffect(() => {
    onBeforeUnloadRef.current = onBeforeUnload;
  }, [onBeforeUnload]);

  useEffect(() => {
    const handleBeforeUnload = (ev: BeforeUnloadEvent) => {
      if (!isDirtyRef.current) {
        return;
      }
      onBeforeUnloadRef.current?.();
      ev.preventDefault();
      // Empty string returnValue triggers native confirmation dialogs across Chromium and Safari.
      ev.returnValue = '';
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, []);
}
