import AdminCommandPalette from '@/components/AdminCommandPalette';
import { updateAdminThemeConfig } from '@/services/van-blog/api';
import { applyThemeToDocument, beforeSwitchTheme, getInitTheme } from '@/services/van-blog/theme';
import {
  bumpAdminThemeRuntimeVersion,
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
  const presetRequestSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const theme = initialState?.theme || 'light';
  const isSuperAdmin = sessionUser?.id == 0;
  const isAdmin =
    isSuperAdmin || Boolean(sessionUser?.permissions && sessionUser.permissions.includes('all'));

  const handleToggleTheme = useCallback(() => {
    const nextTheme = theme === 'light' ? 'dark' : 'light';
    setInitialState?.((state: any) => ({
      ...state,
      theme: nextTheme,
      settings: {
        ...state?.settings,
        navTheme: beforeSwitchTheme(nextTheme),
        primaryColor: getAdminPrimaryColor(nextTheme, state?.adminThemeConfig),
      },
    }));
  }, [setInitialState, theme]);

  const handleSelectPreset = useCallback(
    async (presetId: string) => {
      const matched = ADMIN_STYLE_PRESETS.find((item) => item.id === presetId);
      if (!matched) {
        return;
      }

      const activeTheme = initialState?.theme || getInitTheme();

      if (isAdmin) {
        const reqSeq = ++presetRequestSeqRef.current;
        const applied = normalizeAdminThemeConfig(matched.config);
        const persistedAtStart = getAdminThemeSyncVersions().persistedVersion;
        const runtimeVersion = bumpAdminThemeRuntimeVersion();

        applyThemeToDocument(activeTheme, applied, { persist: false });
        setInitialState?.((state: any) => ({
          ...state,
          adminThemeConfig: applied,
          adminThemeSavedConfig: state?.adminThemeSavedConfig ?? readStoredAdminThemeConfig(),
          adminThemeSyncMeta: {
            source: 'command-palette',
            persisted: false,
            runtimeVersion,
            persistedVersion: persistedAtStart,
          },
          settings: {
            ...state?.settings,
            primaryColor: getAdminPrimaryColor(activeTheme, applied),
          },
        }));

        try {
          const res = await updateAdminThemeConfig(applied);
          if (
            !mountedRef.current ||
            reqSeq !== presetRequestSeqRef.current ||
            getAdminThemeSyncVersions().persistedVersion !== persistedAtStart
          ) {
            return;
          }
          if (res?.statusCode !== 200) {
            message.warning(`已本地预览 ${matched.label}，服务端拒绝写入`);
            return;
          }
          const persisted = storeAdminThemeConfig(res?.data || applied);
          const versions = markAdminThemePersisted();
          applyThemeToDocument(activeTheme, persisted, { persist: true });
          setInitialState?.((state: any) => ({
            ...state,
            adminThemeConfig: persisted,
            adminThemeSavedConfig: persisted,
            adminThemeSyncMeta: {
              source: 'command-palette',
              persisted: true,
              ...versions,
            },
            settings: {
              ...state?.settings,
              primaryColor: getAdminPrimaryColor(activeTheme, persisted),
            },
          }));
          message.success(`已切换后台风格为 ${matched.label}`);
        } catch {
          if (mountedRef.current && reqSeq === presetRequestSeqRef.current) {
            message.warning(`已本地应用 ${matched.label}，服务端保存失败`);
          }
        }
      } else {
        const persisted = storeAdminThemeConfig(matched.config);
        const versions = markAdminThemePersisted();
        applyThemeToDocument(activeTheme, persisted, { persist: true });
        setInitialState?.((state: any) => ({
          ...state,
          adminThemeConfig: persisted,
          adminThemeSavedConfig: persisted,
          adminThemeSyncMeta: {
            source: 'command-palette',
            persisted: true,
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
    [initialState?.theme, isAdmin, setInitialState],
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
