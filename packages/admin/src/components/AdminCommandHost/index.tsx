import AdminCommandPalette from '@/components/AdminCommandPalette';
import { updateAdminThemeConfig } from '@/services/van-blog/api';
import { applyThemeToDocument, beforeSwitchTheme, getInitTheme } from '@/services/van-blog/theme';
import {
  bumpAdminThemeRuntimeVersion,
  cancelQueuedAdminThemeWrites,
  enqueueAdminThemeWrite,
  getAdminPrimaryColor,
  getAdminThemeSyncVersions,
  markAdminThemePersisted,
  normalizeAdminThemeConfig,
  readStoredAdminThemeConfig,
  storeAdminThemeConfig,
} from '@/utils/adminTheme';
import { ADMIN_STYLE_PRESETS } from '@vanblog/style-engine';
import { message } from 'antd';
import { useCallback, useEffect, useRef, useState } from 'react';

export interface AdminCommandHostProps {
  initialState?: Record<string, any>;
  setInitialState?: (updater: (state: any) => any) => void;
  sessionUser?: Record<string, any> | null;
}

export default function AdminCommandHost({
  initialState,
  setInitialState,
  sessionUser,
}: AdminCommandHostProps) {
  const [open, setOpen] = useState(false);
  const mountedRef = useRef(true);
  const ownerTokenRef = useRef(Symbol('admin-command-host'));
  const setInitialStateRef = useRef(setInitialState);

  useEffect(() => {
    setInitialStateRef.current = setInitialState;
  }, [setInitialState]);

  useEffect(() => {
    mountedRef.current = true;
    const ownerToken = ownerTokenRef.current;
    return () => {
      mountedRef.current = false;
      cancelQueuedAdminThemeWrites(ownerToken);
    };
  }, []);

  const theme = initialState?.theme || 'light';
  const isSuperAdmin = sessionUser?.id == 0;
  const isAdmin =
    isSuperAdmin || Boolean(sessionUser?.permissions && sessionUser.permissions.includes('all'));

  const handleToggleTheme = useCallback(() => {
    const nextTheme = theme === 'light' ? 'dark' : 'light';
    setInitialStateRef.current?.((state: any) => ({
      ...state,
      theme: nextTheme,
      settings: {
        ...state?.settings,
        navTheme: beforeSwitchTheme(nextTheme),
        primaryColor: getAdminPrimaryColor(nextTheme, state?.adminThemeConfig),
      },
    }));
  }, [theme]);

  const handleSelectPreset = useCallback(
    async (presetId: string) => {
      const matched = ADMIN_STYLE_PRESETS.find((item) => item.id === presetId);
      if (!matched) {
        return;
      }

      const activeTheme = initialState?.theme || getInitTheme();

      if (isAdmin) {
        const applied = normalizeAdminThemeConfig(matched.config);
        const runtimeVersion = bumpAdminThemeRuntimeVersion();
        const persistedAtQueue = getAdminThemeSyncVersions().persistedVersion;

        applyThemeToDocument(activeTheme, applied, { persist: false });
        setInitialStateRef.current?.((state: any) => ({
          ...state,
          adminThemeConfig: applied,
          adminThemeSavedConfig: state?.adminThemeSavedConfig ?? readStoredAdminThemeConfig(),
          adminThemeSyncMeta: {
            source: 'command-palette',
            persisted: false,
            savedBaselineUpdated: false,
            runtimeVersion,
            persistedVersion: persistedAtQueue,
          },
          settings: {
            ...state?.settings,
            primaryColor: getAdminPrimaryColor(activeTheme, applied),
          },
        }));

        const outcome = await enqueueAdminThemeWrite({
          ownerToken: ownerTokenRef.current,
          targetRuntimeVersion: runtimeVersion,
          shouldExecute: () => mountedRef.current,
          execute: () => updateAdminThemeConfig(applied),
          extractPersistedPayload: (res) =>
            res?.statusCode === 200 ? normalizeAdminThemeConfig(res?.data || applied) : null,
          onCommittedSync: ({ persisted, runtimeVersion: nextRv, persistedVersion: nextPv, hasNewerRuntime }) => {
            if (hasNewerRuntime || !mountedRef.current) {
              setInitialStateRef.current?.((state: any) => ({
                ...state,
                adminThemeSavedConfig: persisted,
                adminThemeSyncMeta: {
                  source: 'command-palette',
                  persisted: false,
                  savedBaselineUpdated: true,
                  runtimeVersion: nextRv,
                  persistedVersion: nextPv,
                },
              }));
              return;
            }
            applyThemeToDocument(activeTheme, persisted, { persist: true });
            setInitialStateRef.current?.((state: any) => ({
              ...state,
              adminThemeConfig: persisted,
              adminThemeSavedConfig: persisted,
              adminThemeSyncMeta: {
                source: 'command-palette',
                persisted: true,
                savedBaselineUpdated: true,
                runtimeVersion: nextRv,
                persistedVersion: nextPv,
              },
              settings: {
                ...state?.settings,
                primaryColor: getAdminPrimaryColor(activeTheme, persisted),
              },
            }));
          },
        });

        if (outcome.status === 'cancelled' || outcome.status === 'error') {
          if (outcome.status === 'error' && mountedRef.current && !outcome.hasNewerRuntime) {
            message.warning(`已本地应用 ${matched.label}，服务端保存失败`);
          }
          return;
        }

        if (outcome.supersededByPersisted) {
          return;
        }
        if (outcome.response?.statusCode !== 200) {
          if (mountedRef.current && !outcome.hasNewerRuntime) {
            message.warning(`已本地预览 ${matched.label}，服务端拒绝写入`);
          }
          return;
        }
        if (mountedRef.current && !outcome.hasNewerRuntime) {
          message.success(`已切换后台风格为 ${matched.label}`);
        }
      } else {
        const persisted = storeAdminThemeConfig(matched.config);
        const versions = markAdminThemePersisted();
        applyThemeToDocument(activeTheme, persisted, { persist: true });
        setInitialStateRef.current?.((state: any) => ({
          ...state,
          adminThemeConfig: persisted,
          adminThemeSavedConfig: persisted,
          adminThemeSyncMeta: {
            source: 'command-palette',
            persisted: true,
            savedBaselineUpdated: true,
            ...versions,
          },
          settings: {
            ...state?.settings,
            primaryColor: getAdminPrimaryColor(activeTheme, persisted),
          },
        }));
        message.success(`已在当前会话切换为 ${matched.label}`);
      }
    },
    [initialState?.theme, isAdmin],
  );

  return (
    <AdminCommandPalette
      open={open}
      onClose={() => setOpen(false)}
      onToggleOpen={() => setOpen((prev) => !prev)}
      onToggleTheme={handleToggleTheme}
      onSelectPreset={handleSelectPreset}
      isAdmin={isAdmin}
      isSuperAdmin={isSuperAdmin}
      theme={theme === 'dark' ? 'dark' : 'light'}
    />
  );
}
