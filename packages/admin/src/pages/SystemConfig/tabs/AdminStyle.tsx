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
  bumpAdminThemeRuntimeVersion,
  getAdminPrimaryColor,
  getAdminThemeSyncVersions,
  markAdminThemePersisted,
  normalizeAdminThemeConfig,
  storeAdminThemeConfig,
  type AdminThemeSyncMeta,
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
    normalizeAdminThemeConfig(
      initialState?.adminThemeSavedConfig ?? initialState?.adminThemeConfig,
    ),
  );
  const [draftConfig, setDraftConfig] = useState<AdminStyleConfigV1>(() =>
    normalizeAdminThemeConfig(initialState?.adminThemeConfig),
  );

  const mountedRef = useRef(true);
  const loadSeqRef = useRef(0);
  const writeSeqRef = useRef(0);
  const draftRevisionRef = useRef(0);
  const externalSavedCounterRef = useRef(0);
  const latestSyncSourceRef = useRef<'workbench' | 'external'>('external');
  const lastWorkbenchRuntimeVersionRef = useRef<number | null>(null);
  const lastAppliedExternalSavedSigRef = useRef<string | null>(null);
  const draftConfigRef = useRef<AdminStyleConfigV1>(draftConfig);
  const savedBaselineRef = useRef<AdminStyleConfigV1>(savedConfig);
  const isDirtyRef = useRef(JSON.stringify(draftConfig) !== JSON.stringify(savedConfig));
  const lastWorkbenchSyncedRef = useRef<string>(JSON.stringify(draftConfig));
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
    (nextConfig: AdminStyleConfigV1, options: { persist: boolean; isWrite?: boolean }) => {
      const normalized = options.persist
        ? storeAdminThemeConfig(nextConfig)
        : normalizeAdminThemeConfig(nextConfig);
      const serialized = JSON.stringify(normalized);
      const versions = options.persist
        ? options.isWrite
          ? markAdminThemePersisted()
          : getAdminThemeSyncVersions()
        : {
            runtimeVersion: bumpAdminThemeRuntimeVersion(),
            persistedVersion: getAdminThemeSyncVersions().persistedVersion,
          };

      lastWorkbenchSyncedRef.current = serialized;
      latestSyncSourceRef.current = 'workbench';
      lastWorkbenchRuntimeVersionRef.current = versions.runtimeVersion;
      latestInitialThemeConfigRef.current = normalized;

      const currentTheme = themeRef.current;
      applyAdminTheme(currentTheme, normalized, { persist: options.persist });
      setInitialStateRef.current?.((state: any) => ({
        ...state,
        adminThemeConfig: normalized,
        ...(options.persist
          ? { adminThemeSavedConfig: normalized }
          : { adminThemeSavedConfig: state?.adminThemeSavedConfig ?? savedBaselineRef.current }),
        adminThemeSyncMeta: {
          source: 'workbench',
          persisted: options.persist,
          ...versions,
        },
        settings: {
          ...state?.settings,
          primaryColor: getAdminPrimaryColor(currentTheme, normalized),
        },
      }));
      return normalized;
    },
    [],
  );

  // Differentiate external previews (draft-only) from confirmed saves (advance saved baseline).
  useEffect(() => {
    if (!initialState?.adminThemeConfig) {
      return;
    }
    const externalNormalized = normalizeAdminThemeConfig(initialState.adminThemeConfig);
    const externalSerialized = JSON.stringify(externalNormalized);
    const syncMeta = initialState?.adminThemeSyncMeta as AdminThemeSyncMeta | undefined;

    if (
      syncMeta?.source === 'workbench' &&
      syncMeta.runtimeVersion === lastWorkbenchRuntimeVersionRef.current &&
      externalSerialized === lastWorkbenchSyncedRef.current
    ) {
      return;
    }

    const savedCandidate = initialState?.adminThemeSavedConfig
      ? normalizeAdminThemeConfig(initialState.adminThemeSavedConfig)
      : null;
    const savedCandidateSerialized = savedCandidate ? JSON.stringify(savedCandidate) : null;
    const externalMeta = syncMeta && syncMeta.source !== 'workbench' ? syncMeta : undefined;
    const isExternalPreview = externalMeta
      ? !externalMeta.persisted
      : savedCandidateSerialized !== null && savedCandidateSerialized !== externalSerialized;

    if (isExternalPreview) {
      if (externalSerialized !== lastWorkbenchSyncedRef.current) {
        lastWorkbenchSyncedRef.current = externalSerialized;
        latestSyncSourceRef.current = 'external';
        draftConfigRef.current = externalNormalized;
        draftRevisionRef.current += 1;
        setDraftConfig(externalNormalized);
        isDirtyRef.current =
          externalSerialized !== JSON.stringify(savedBaselineRef.current);
      }
      return;
    }

    const confirmedSaved = savedCandidate ?? externalNormalized;
    const confirmedSavedSerialized = JSON.stringify(confirmedSaved);
    const confirmedSig = externalMeta
      ? `${externalMeta.persistedVersion}:${confirmedSavedSerialized}`
      : confirmedSavedSerialized;

    if (
      confirmedSig !== lastAppliedExternalSavedSigRef.current &&
      (Boolean(externalMeta?.persisted) ||
        confirmedSavedSerialized !== JSON.stringify(savedBaselineRef.current) ||
        externalSerialized !== lastWorkbenchSyncedRef.current)
    ) {
      lastAppliedExternalSavedSigRef.current = confirmedSig;
      externalSavedCounterRef.current += 1;
      latestSyncSourceRef.current = 'external';
      savedBaselineRef.current = confirmedSaved;
      setSavedConfig(confirmedSaved);
      lastWorkbenchSyncedRef.current = externalSerialized;
      draftConfigRef.current = externalNormalized;
      draftRevisionRef.current += 1;
      setDraftConfig(externalNormalized);
      isDirtyRef.current = externalSerialized !== confirmedSavedSerialized;
    }
  }, [
    initialState?.adminThemeConfig,
    initialState?.adminThemeSavedConfig,
    initialState?.adminThemeSyncMeta,
  ]);

  const fetchData = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    const writeWatermark = writeSeqRef.current;
    const draftWatermark = draftRevisionRef.current;
    const persistedWatermark = getAdminThemeSyncVersions().persistedVersion;
    const externalSavedWatermark = externalSavedCounterRef.current;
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
      if (
        writeSeqRef.current !== writeWatermark ||
        getAdminThemeSyncVersions().persistedVersion !== persistedWatermark ||
        externalSavedCounterRef.current !== externalSavedWatermark
      ) {
        return;
      }

      const normalized = normalizeAdminThemeConfig(rawTheme || DEFAULT_ADMIN_STYLE_CONFIG);
      savedBaselineRef.current = normalized;
      setSavedConfig(normalized);

      if (draftRevisionRef.current === draftWatermark) {
        syncRuntimeTheme(normalized, { persist: true, isWrite: false });
        draftConfigRef.current = normalized;
        setDraftConfig(normalized);
        isDirtyRef.current = false;
      } else {
        // Preserve newer unpersisted drafts while keeping saved localStorage baseline current.
        storeAdminThemeConfig(normalized);
        isDirtyRef.current =
          JSON.stringify(draftConfigRef.current) !== JSON.stringify(normalized);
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
        latestSyncSourceRef.current === 'workbench' &&
        runtimeSerialized === lastWorkbenchSyncedRef.current;

      if (isDirtyRef.current && workbenchOwnsPreview) {
        syncRuntimeTheme(savedBaselineRef.current, { persist: true, isWrite: false });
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
        syncRuntimeTheme(persisted, { persist: true, isWrite: true });
        draftConfigRef.current = persisted;
        setDraftConfig(persisted);
        isDirtyRef.current = false;
      } else {
        const versions = markAdminThemePersisted();
        lastWorkbenchRuntimeVersionRef.current = versions.runtimeVersion;
        setInitialStateRef.current?.((state: any) => ({
          ...state,
          adminThemeSavedConfig: persisted,
          adminThemeSyncMeta: {
            source: 'workbench',
            persisted: false,
            ...versions,
          },
        }));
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
    const reverted = syncRuntimeTheme(savedBaselineRef.current, { persist: true, isWrite: false });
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
        syncRuntimeTheme(restored, { persist: true, isWrite: true });
        draftConfigRef.current = restored;
        setDraftConfig(restored);
        isDirtyRef.current = false;
      } else {
        const versions = markAdminThemePersisted();
        lastWorkbenchRuntimeVersionRef.current = versions.runtimeVersion;
        setInitialStateRef.current?.((state: any) => ({
          ...state,
          adminThemeSavedConfig: restored,
          adminThemeSyncMeta: {
            source: 'workbench',
            persisted: false,
            ...versions,
          },
        }));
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
