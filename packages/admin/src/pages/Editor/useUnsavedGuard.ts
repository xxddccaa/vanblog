import { history } from '@umijs/max';
import { Modal } from 'antd';
import { useCallback, useEffect, useRef } from 'react';

export interface UseUnsavedGuardOptions {
  isDirty: boolean;
  onBeforeUnload?: () => void;
  guardKey?: string;
}

const BYPASS_REARM_MS = 1000;

export function useUnsavedGuard({ isDirty, onBeforeUnload, guardKey }: UseUnsavedGuardOptions) {
  const isDirtyRef = useRef(isDirty);
  const onBeforeUnloadRef = useRef(onBeforeUnload);
  const bypassRef = useRef(false);
  const bypassTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const unblockRef = useRef<(() => void) | null>(null);
  const confirmModalRef = useRef<ReturnType<typeof Modal.confirm> | null>(null);

  useEffect(() => {
    isDirtyRef.current = isDirty;
  }, [isDirty]);

  useEffect(() => {
    onBeforeUnloadRef.current = onBeforeUnload;
  }, [onBeforeUnload]);

  const clearBypassTimer = useCallback(() => {
    if (bypassTimerRef.current !== null) {
      clearTimeout(bypassTimerRef.current);
      bypassTimerRef.current = null;
    }
  }, []);

  const clearConfirmModal = useCallback(() => {
    if (confirmModalRef.current) {
      confirmModalRef.current.destroy();
      confirmModalRef.current = null;
    }
  }, []);

  const clearBlocker = useCallback(() => {
    clearBypassTimer();
    clearConfirmModal();
    if (unblockRef.current) {
      unblockRef.current();
      unblockRef.current = null;
    }
  }, [clearBypassTimer, clearConfirmModal]);

  // Allow a single transition without destroying the blocker so no-op go(-1) calls re-arm automatically.
  const allowNavigation = useCallback(() => {
    clearBypassTimer();
    clearConfirmModal();
    bypassRef.current = true;
    bypassTimerRef.current = setTimeout(() => {
      bypassTimerRef.current = null;
      if (isDirtyRef.current) {
        bypassRef.current = false;
      }
    }, BYPASS_REARM_MS);
  }, [clearBypassTimer, clearConfirmModal]);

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
    clearBypassTimer();
    bypassRef.current = false;
    if (!isDirty || typeof history?.block !== 'function') {
      clearBlocker();
      return;
    }

    const unblock = history.block((tx) => {
      if (!isDirtyRef.current || bypassRef.current) {
        clearBypassTimer();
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
          clearBypassTimer();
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
      clearBypassTimer();
      clearConfirmModal();
      unblock();
      if (unblockRef.current === unblock) {
        unblockRef.current = null;
      }
    };
  }, [clearBlocker, clearBypassTimer, clearConfirmModal, guardKey, isDirty]);

  return { allowNavigation };
}
