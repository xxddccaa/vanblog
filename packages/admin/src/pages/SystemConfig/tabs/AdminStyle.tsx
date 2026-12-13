import AdminStyleWorkbench from '@/components/AdminStyleWorkbench';
import {
  getAdminThemeConfig,
  getSiteInfo,
  resetAdminThemeToDefault,
  updateAdminThemeConfig,
} from '@/services/van-blog/api';
import { getInitTheme } from '@/services/van-blog/theme';
import {
  applyAdminTheme,
  getAdminPrimaryColor,
  normalizeAdminThemeConfig,
  storeAdminThemeConfig,
} from '@/utils/adminTheme';
import { useModel } from '@umijs/max';
import {
  DEFAULT_ADMIN_STYLE_CONFIG,
  type AdminStyleConfigV1,
  type StyleConfigV1,
} from '@vanblog/style-engine';
import { Card, Spin, message } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

function ensureSuccessData<T>(
  response: { statusCode?: number; data?: T; message?: string } | null | undefined,
  fallbackMessage: string,
): T {
  if (!response || response.statusCode !== 200) {
    throw new Error(response?.message || fallbackMessage);
  }
  return response.data as T;
}

export default function AdminStyleTab() {
  const { initialState, setInitialState } = useModel('@@initialState') || {};
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [siteStyleConfig, setSiteStyleConfig] = useState<StyleConfigV1 | null>(null);
  const [savedConfig, setSavedConfig] = useState<AdminStyleConfigV1>(() =>
    normalizeAdminThemeConfig(initialState?.adminThemeConfig),
  );
  const [draftConfig, setDraftConfig] = useState<AdminStyleConfigV1>(() =>
    normalizeAdminThemeConfig(initialState?.adminThemeConfig),
  );

  const mountedRef = useRef(true);
  const loadSeqRef = useRef(0);
  const writeSeqRef = useRef(0);
  const draftRevisionRef = useRef(0);
  const draftConfigRef = useRef<AdminStyleConfigV1>(draftConfig);
  const savedBaselineRef = useRef<AdminStyleConfigV1>(savedConfig);
  const isDirtyRef = useRef(false);
  const lastWorkbenchSyncedRef = useRef<string | null>(null);
  const latestInitialThemeConfigRef = useRef(initialState?.adminThemeConfig);
  const themeRef = useRef(initialState?.theme || getInitTheme());
  const setInitialStateRef = useRef(setInitialState);

  useEffect(() => {
    themeRef.current = initialState?.theme || getInitTheme();
  }, [initialState?.theme]);

  useEffect(() => {
    setInitialStateRef.current = setInitialState;
  }, [setInitialState]);

  useEffect(() => {
    latestInitialThemeConfigRef.current = initialState?.adminThemeConfig;
  }, [initialState?.adminThemeConfig]);

  const isDirty = useMemo(
    () => JSON.stringify(draftConfig) !== JSON.stringify(savedConfig),
    [draftConfig, savedConfig],
  );

  useEffect(() => {
    isDirtyRef.current = isDirty;
  }, [isDirty]);

  const syncRuntimeTheme = useCallback(
    (nextConfig: AdminStyleConfigV1, options: { persist: boolean }) => {
      const normalized = options.persist
        ? storeAdminThemeConfig(nextConfig)
        : normalizeAdminThemeConfig(nextConfig);
      const serialized = JSON.stringify(normalized);
      lastWorkbenchSyncedRef.current = serialized;
      latestInitialThemeConfigRef.current = normalized;

      const currentTheme = themeRef.current;
      applyAdminTheme(currentTheme, normalized, { persist: options.persist });
      setInitialStateRef.current?.((state: any) => ({
        ...state,
        adminThemeConfig: normalized,
        settings: {
          ...state?.settings,
          primaryColor: getAdminPrimaryColor(currentTheme, normalized),
        },
      }));
      return normalized;
    },
    [],
  );

  // Sync workbench state when an external actor (e.g. Command Palette) updates adminThemeConfig.
  useEffect(() => {
    if (!initialState?.adminThemeConfig) {
      return;
    }
    const externalNormalized = normalizeAdminThemeConfig(initialState.adminThemeConfig);
    const externalSerialized = JSON.stringify(externalNormalized);
    if (
      lastWorkbenchSyncedRef.current !== null &&
      externalSerialized !== lastWorkbenchSyncedRef.current
    ) {
      lastWorkbenchSyncedRef.current = externalSerialized;
      savedBaselineRef.current = externalNormalized;
      draftConfigRef.current = externalNormalized;
      draftRevisionRef.current += 1;
      setSavedConfig(externalNormalized);
      setDraftConfig(externalNormalized);
      isDirtyRef.current = false;
    }
  }, [initialState?.adminThemeConfig]);

  const fetchData = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    const writeWatermark = writeSeqRef.current;
    const draftWatermark = draftRevisionRef.current;
    setLoading(true);
    try {
      const [themeRes, siteRes] = await Promise.all([getAdminThemeConfig(), getSiteInfo()]);
      if (!mountedRef.current || seq !== loadSeqRef.current) {
        return;
      }

      if (siteRes?.statusCode === 200 && siteRes?.data?.styleConfig) {
        setSiteStyleConfig(siteRes.data.styleConfig);
      }

      const rawTheme = ensureSuccessData(themeRes, '加载后台风格配置失败');
      if (writeSeqRef.current !== writeWatermark) {
        return;
      }

      const normalized = normalizeAdminThemeConfig(rawTheme || DEFAULT_ADMIN_STYLE_CONFIG);
      savedBaselineRef.current = normalized;
      setSavedConfig(normalized);

      if (draftRevisionRef.current === draftWatermark) {
        storeAdminThemeConfig(normalized);
        syncRuntimeTheme(normalized, { persist: true });
        draftConfigRef.current = normalized;
        setDraftConfig(normalized);
        isDirtyRef.current = false;
      } else {
        // Preserve newer in-page edits while syncing localStorage baseline to server state.
        storeAdminThemeConfig(normalized);
      }
    } catch (error) {
      if (mountedRef.current && seq === loadSeqRef.current) {
        message.error(error instanceof Error ? error.message : '加载后台风格配置失败');
      }
    } finally {
      if (mountedRef.current && seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [syncRuntimeTheme]);

  useEffect(() => {
    mountedRef.current = true;
    fetchData();
    return () => {
      mountedRef.current = false;
      loadSeqRef.current += 1;
      const runtimeNormalized = latestInitialThemeConfigRef.current
        ? normalizeAdminThemeConfig(latestInitialThemeConfigRef.current)
        : null;
      const runtimeSerialized = runtimeNormalized ? JSON.stringify(runtimeNormalized) : null;
      const workbenchOwnsPreview =
        lastWorkbenchSyncedRef.current !== null &&
        runtimeSerialized === lastWorkbenchSyncedRef.current;

      if (isDirtyRef.current && workbenchOwnsPreview) {
        syncRuntimeTheme(savedBaselineRef.current, { persist: true });
      }
    };
  }, [fetchData, syncRuntimeTheme]);

  const handleDraftChange = useCallback(
    (nextConfig: AdminStyleConfigV1) => {
      draftRevisionRef.current += 1;
      const normalized = syncRuntimeTheme(nextConfig, { persist: false });
      draftConfigRef.current = normalized;
      setDraftConfig(normalized);
      isDirtyRef.current =
        JSON.stringify(normalized) !== JSON.stringify(savedBaselineRef.current);
    },
    [syncRuntimeTheme],
  );

  const handleSave = async () => {
    const saveWriteSeq = ++writeSeqRef.current;
    const saveDraftRevision = draftRevisionRef.current;
    const payload = normalizeAdminThemeConfig(draftConfigRef.current);
    setSaving(true);
    try {
      const res = await updateAdminThemeConfig(payload);
      if (!mountedRef.current || saveWriteSeq !== writeSeqRef.current) {
        return;
      }

      const savedData = ensureSuccessData(res, '保存后台风格失败，请稍后重试');
      const persisted = storeAdminThemeConfig(savedData || payload);
      savedBaselineRef.current = persisted;
      setSavedConfig(persisted);

      if (draftRevisionRef.current === saveDraftRevision) {
        syncRuntimeTheme(persisted, { persist: true });
        draftConfigRef.current = persisted;
        setDraftConfig(persisted);
        isDirtyRef.current = false;
      } else {
        isDirtyRef.current =
          JSON.stringify(draftConfigRef.current) !== JSON.stringify(persisted);
      }

      message.success('后台风格已保存并生效');
    } catch (error) {
      if (mountedRef.current && saveWriteSeq === writeSeqRef.current) {
        message.error(error instanceof Error ? error.message : '保存后台风格失败，请稍后重试');
      }
    } finally {
      if (mountedRef.current && saveWriteSeq === writeSeqRef.current) {
        setSaving(false);
      }
    }
  };

  const handleRevert = () => {
    draftRevisionRef.current += 1;
    const reverted = syncRuntimeTheme(savedBaselineRef.current, { persist: true });
    draftConfigRef.current = reverted;
    setDraftConfig(reverted);
    isDirtyRef.current = false;
    message.success('已撤销未保存预览更改');
  };

  const handleResetDefault = async () => {
    const resetWriteSeq = ++writeSeqRef.current;
    const resetDraftRevision = draftRevisionRef.current;
    setSaving(true);
    try {
      const res = await resetAdminThemeToDefault();
      if (!mountedRef.current || resetWriteSeq !== writeSeqRef.current) {
        return;
      }

      const resetData = ensureSuccessData(res, '恢复默认后台风格失败，请重试');
      const restored = storeAdminThemeConfig(resetData || DEFAULT_ADMIN_STYLE_CONFIG);
      savedBaselineRef.current = restored;
      setSavedConfig(restored);

      if (draftRevisionRef.current === resetDraftRevision) {
        syncRuntimeTheme(restored, { persist: true });
        draftConfigRef.current = restored;
        setDraftConfig(restored);
        isDirtyRef.current = false;
      } else {
        isDirtyRef.current =
          JSON.stringify(draftConfigRef.current) !== JSON.stringify(restored);
      }

      message.success('已恢复为默认 macOS Studio 后台风格');
    } catch (error) {
      if (mountedRef.current && resetWriteSeq === writeSeqRef.current) {
        message.error(error instanceof Error ? error.message : '恢复默认后台风格失败，请重试');
      }
    } finally {
      if (mountedRef.current && resetWriteSeq === writeSeqRef.current) {
        setSaving(false);
      }
    }
  };

  const activeThemeMode =
    (initialState?.theme || getInitTheme()) === 'dark' ? 'dark' : 'light';

  return (
    <Card>
      <Spin spinning={loading}>
        <AdminStyleWorkbench
          value={draftConfig}
          onChange={handleDraftChange}
          siteStyleConfig={siteStyleConfig}
          activeThemeMode={activeThemeMode}
          isDirty={isDirty}
          onSave={handleSave}
          onRevert={handleRevert}
          onResetDefault={handleResetDefault}
          saving={saving}
        />
      </Spin>
    </Card>
  );
}
