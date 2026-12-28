import { history } from '@umijs/max';
import { Modal } from 'antd';
import { useCallback, useEffect, useRef } from 'react';

export interface UseUnsavedGuardOptions {
  isDirty: boolean;
  onBeforeUnload?: () => void;
  guardKey?: string;
}

export function useUnsavedGuard({ isDirty, onBeforeUnload, guardKey }: UseUnsavedGuardOptions) {
  const isDirtyRef = useRef(isDirty);
  const onBeforeUnloadRef = useRef(onBeforeUnload);
  const bypassRef = useRef(false);
  const unblockRef = useRef<(() => void) | null>(null);
  const confirmModalRef = useRef<ReturnType<typeof Modal.confirm> | null>(null);

  useEffect(() => {
    isDirtyRef.current = isDirty;
  }, [isDirty]);

  useEffect(() => {
    onBeforeUnloadRef.current = onBeforeUnload;
  }, [onBeforeUnload]);

  const clearBlocker = useCallback(() => {
    if (confirmModalRef.current) {
      confirmModalRef.current.destroy();
      confirmModalRef.current = null;
    }
    if (unblockRef.current) {
      unblockRef.current();
      unblockRef.current = null;
    }
  }, []);

  // Unblock immediately so both sync push/replace and async history.go(-1) bypass the prompt.
  const allowNavigation = useCallback(() => {
    bypassRef.current = true;
    clearBlocker();
  }, [clearBlocker]);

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

  useEffect(() => {
    bypassRef.current = false;
    if (!isDirty || typeof history?.block !== 'function') {
      clearBlocker();
      return;
    }

    const unblock = history.block((tx) => {
      if (!isDirtyRef.current || bypassRef.current) {
        bypassRef.current = false;
        unblock();
        if (unblockRef.current === unblock) {
          unblockRef.current = null;
        }
        tx.retry();
        return;
      }
      if (confirmModalRef.current) {
        return;
      }
      onBeforeUnloadRef.current?.();
      confirmModalRef.current = Modal.confirm({
        title: '有未保存的修改',
        content: '当前内容尚未保存，离开后未保存的修改可能丢失。确定离开吗？',
        okText: '确认离开',
        cancelText: '继续编辑',
        onOk: () => {
          confirmModalRef.current = null;
          unblock();
          if (unblockRef.current === unblock) {
            unblockRef.current = null;
          }
          tx.retry();
        },
        onCancel: () => {
          confirmModalRef.current = null;
        },
      });
    });
    unblockRef.current = unblock;

    return () => {
      if (confirmModalRef.current) {
        confirmModalRef.current.destroy();
        confirmModalRef.current = null;
      }
      unblock();
      if (unblockRef.current === unblock) {
        unblockRef.current = null;
      }
    };
  }, [clearBlocker, guardKey, isDirty]);

  return { allowNavigation };
}
