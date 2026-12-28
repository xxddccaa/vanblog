import { useEffect, useRef } from 'react';

export interface UseEditorHotkeysOptions {
  onSave: () => void | Promise<void>;
  enabled?: boolean;
}

export function useEditorHotkeys({ onSave, enabled = true }: UseEditorHotkeysOptions) {
  const onSaveRef = useRef(onSave);

  useEffect(() => {
    onSaveRef.current = onSave;
  }, [onSave]);

  useEffect(() => {
    if (!enabled) {
      return;
    }

    // Bind a single window listener and read the latest save handler via ref to avoid re-binding per keystroke.
    const handleKeyDown = (ev: KeyboardEvent) => {
      const isSaveShortcut =
        (ev.metaKey || ev.ctrlKey) &&
        !ev.altKey &&
        !ev.shiftKey &&
        !ev.repeat &&
        typeof ev.key === 'string' &&
        ev.key.toLowerCase() === 's';
      if (!isSaveShortcut) {
        return;
      }
      ev.preventDefault();
      void onSaveRef.current();
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [enabled]);
}
