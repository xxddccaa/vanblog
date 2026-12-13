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
  cancelQueuedAdminThemeWrites,
  commitAdminThemePersistedVersion,
  enqueueAdminThemeWrite,
  getAdminPrimaryColor,
  getAdminThemeSyncVersions,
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

let nextWorkbenchInstanceId = 0;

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
  const instanceIdRef = useRef(0);
  if (instanceIdRef.current === 0) {
    instanceIdRef.current = ++nextWorkbenchInstanceId;
  }
  const ownerTokenRef = useRef(Symbol('admin-style-workbench'));
  const loadSeqRef = useRef(0);
  const writeSeqRef = useRef(0);
  const draftRevisionRef = useRef(0);
  const externalSavedCounterRef = useRef(0);
  const legacyExternalSavedSeqRef = useRef(0);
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
    (
      nextConfig: AdminStyleConfigV1,
      options: {
        persist: boolean;
        isWrite?: boolean;
        bumpRuntime?: boolean;
        committedVersions?: { runtimeVersion: number; persistedVersion: number };
      },
    ) => {
      const normalized = options.persist
        ? storeAdminThemeConfig(nextConfig)
        : normalizeAdminThemeConfig(nextConfig);
      const serialized = JSON.stringify(normalized);
      const versions = options.committedVersions
        ? options.committedVersions
        : options.persist
          ? options.isWrite
            ? commitAdminThemePersistedVersion()
            : {
                runtimeVersion: options.bumpRuntime
                  ? bumpAdminThemeRuntimeVersion()
                  : getAdminThemeSyncVersions().runtimeVersion,
                persistedVersion: getAdminThemeSyncVersions().persistedVersion,
              }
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
          instanceId: instanceIdRef.current,
          persisted: options.persist,
          savedBaselineUpdated: options.persist,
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

  // Sync saved baseline (Axis 1) and live preview/draft (Axis 2) independently.
  useEffect(() => {
    if (!initialState?.adminThemeConfig) {
      return;
    }
    const externalNormalized = normalizeAdminThemeConfig(initialState.adminThemeConfig);
    const externalSerialized = JSON.stringify(externalNormalized);
    const syncMeta = initialState?.adminThemeSyncMeta as AdminThemeSyncMeta | undefined;
    const savedCandidate = initialState?.adminThemeSavedConfig
      ? normalizeAdminThemeConfig(initialState.adminThemeSavedConfig)
      : null;
    const savedCandidateSerialized = savedCandidate ? JSON.stringify(savedCandidate) : null;

    const isFromThisInstance =
      syncMeta?.source === 'workbench' && syncMeta.instanceId === instanceIdRef.current;
    const isSelfWorkbenchEvent =
      isFromThisInstance &&
      syncMeta.runtimeVersion === lastWorkbenchRuntimeVersionRef.current &&
      externalSerialized === lastWorkbenchSyncedRef.current &&
      (!syncMeta.savedBaselineUpdated ||
        savedCandidateSerialized === JSON.stringify(savedBaselineRef.current));

    if (isSelfWorkbenchEvent) {
      return;
    }

    const externalMeta = syncMeta && !isFromThisInstance ? syncMeta : undefined;
    const isExplicitBaselineOnly = Boolean(externalMeta?.savedBaselineUpdated && !externalMeta.persisted);
    const isExternalPreview = externalMeta
      ? !externalMeta.persisted && !externalMeta.savedBaselineUpdated
      : savedCandidateSerialized !== null && savedCandidateSerialized !== externalSerialized;

    // Axis 1: Advance confirmed saved baseline whenever an external save commits.
    if (
      externalMeta?.persisted ||
      externalMeta?.savedBaselineUpdated ||
      (!externalMeta &&
        !isExternalPreview &&
        (savedCandidateSerialized ?? externalSerialized) !== JSON.stringify(savedBaselineRef.current))
    ) {
      const confirmedSaved = savedCandidate ?? externalNormalized;
      const confirmedSavedSerialized = JSON.stringify(confirmedSaved);
      const confirmedSig = externalMeta
        ? `${externalMeta.persistedVersion}:${confirmedSavedSerialized}`
        : confirmedSavedSerialized;

      if (confirmedSig !== lastAppliedExternalSavedSigRef.current) {
        lastAppliedExternalSavedSigRef.current = confirmedSig;
        externalSavedCounterRef.current += 1;
        if (!externalMeta) {
          legacyExternalSavedSeqRef.current += 1;
        }
        savedBaselineRef.current = confirmedSaved;
        setSavedConfig(confirmedSaved);
        isDirtyRef.current =
          JSON.stringify(draftConfigRef.current) !== confirmedSavedSerialized;
      }
    }

    // Axis 2: Update live draft only when live runtime config changed externally (never clobbering newer drafts on baseline-only updates).
    if (!isExplicitBaselineOnly && externalSerialized !== lastWorkbenchSyncedRef.current) {
      lastWorkbenchSyncedRef.current = externalSerialized;
      latestSyncSourceRef.current = 'external';
      draftConfigRef.current = externalNormalized;
      draftRevisionRef.current += 1;
      setDraftConfig(externalNormalized);
      isDirtyRef.current =
        externalSerialized !== JSON.stringify(savedBaselineRef.current);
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
    const ownerToken = ownerTokenRef.current;
    fetchData();
    return () => {
      mountedRef.current = false;
      loadSeqRef.current += 1;
      cancelQueuedAdminThemeWrites(ownerToken);
      const runtimeNormalized = latestInitialThemeConfigRef.current
        ? normalizeAdminThemeConfig(latestInitialThemeConfigRef.current)
        : null;
      const runtimeSerialized = runtimeNormalized ? JSON.stringify(runtimeNormalized) : null;
      const workbenchOwnsPreview =
        latestSyncSourceRef.current === 'workbench' &&
        runtimeSerialized === lastWorkbenchSyncedRef.current;

      if (isDirtyRef.current && workbenchOwnsPreview) {
        syncRuntimeTheme(savedBaselineRef.current, {
          persist: true,
          isWrite: false,
          bumpRuntime: true,
        });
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

  const runPersistedWrite = async (options: {
    request: () => Promise<any>;
    fallbackConfig: AdminStyleConfigV1;
    fallbackErrorMessage: string;
    successMessage: string;
  }) => {
    const writeSeq = ++writeSeqRef.current;
    const draftRevision = draftRevisionRef.current;
    const targetRuntimeVersion = getAdminThemeSyncVersions().runtimeVersion;
    let legacyExternalSavedAtDispatch = legacyExternalSavedSeqRef.current;
    setSaving(true);
    try {
      const outcome = await enqueueAdminThemeWrite({
        ownerToken: ownerTokenRef.current,
        targetRuntimeVersion,
        supersedeOnNewerRuntime: false,
        shouldExecute: () => mountedRef.current && writeSeq === writeSeqRef.current,
        execute: () => {
          legacyExternalSavedAtDispatch = legacyExternalSavedSeqRef.current;
          return options.request();
        },
        extractPersistedPayload: (res) => {
          if (res?.statusCode !== 200) {
            return null;
          }
          if (legacyExternalSavedSeqRef.current !== legacyExternalSavedAtDispatch) {
            return null;
          }
          return normalizeAdminThemeConfig(res?.data || options.fallbackConfig);
        },
        onCommittedSync: ({ persisted, runtimeVersion, persistedVersion, hasNewerRuntime }) => {
          if (!mountedRef.current || writeSeq !== writeSeqRef.current) {
            setInitialStateRef.current?.((state: any) => ({
              ...state,
              adminThemeSavedConfig: persisted,
              adminThemeSyncMeta: {
                source: 'workbench',
                instanceId: instanceIdRef.current,
                persisted: !hasNewerRuntime,
                savedBaselineUpdated: true,
                runtimeVersion,
                persistedVersion,
              },
            }));
            return;
          }
          savedBaselineRef.current = persisted;
          setSavedConfig(persisted);

          if (draftRevisionRef.current === draftRevision && !hasNewerRuntime) {
            syncRuntimeTheme(persisted, {
              persist: true,
              isWrite: true,
              committedVersions: { runtimeVersion, persistedVersion },
            });
            draftConfigRef.current = persisted;
            setDraftConfig(persisted);
            isDirtyRef.current = false;
          } else {
            lastWorkbenchRuntimeVersionRef.current = runtimeVersion;
            setInitialStateRef.current?.((state: any) => ({
              ...state,
              adminThemeSavedConfig: persisted,
              adminThemeSyncMeta: {
                source: 'workbench',
                instanceId: instanceIdRef.current,
                persisted: false,
                savedBaselineUpdated: true,
                runtimeVersion,
                persistedVersion,
              },
            }));
            isDirtyRef.current =
              JSON.stringify(draftConfigRef.current) !== JSON.stringify(persisted);
          }
        },
      });
      if (
        !mountedRef.current ||
        writeSeq !== writeSeqRef.current ||
        outcome.status === 'cancelled'
      ) {
        return;
      }
      if (outcome.status === 'error') {
        throw outcome.error;
      }
      if (
        outcome.supersededByPersisted ||
        legacyExternalSavedSeqRef.current !== legacyExternalSavedAtDispatch
      ) {
        return;
      }

      ensureSuccessData(outcome.response, options.fallbackErrorMessage);
      message.success(options.successMessage);
    } catch (error) {
      if (mountedRef.current && writeSeq === writeSeqRef.current) {
        message.error(error instanceof Error ? error.message : options.fallbackErrorMessage);
      }
    } finally {
      if (mountedRef.current && writeSeq === writeSeqRef.current) {
        setSaving(false);
      }
    }
  };

  const handleSave = async () => {
    const payload = normalizeAdminThemeConfig(draftConfigRef.current);
    await runPersistedWrite({
      request: () => updateAdminThemeConfig(payload),
      fallbackConfig: payload,
      fallbackErrorMessage: '保存后台风格失败，请稍后重试',
      successMessage: '后台风格已保存并生效',
    });
  };

  const handleRevert = () => {
    draftRevisionRef.current += 1;
    const reverted = syncRuntimeTheme(savedBaselineRef.current, {
      persist: true,
      isWrite: false,
      bumpRuntime: true,
    });
    draftConfigRef.current = reverted;
    setDraftConfig(reverted);
    isDirtyRef.current = false;
    message.success('已撤销未保存预览更改');
  };

  const handleResetDefault = async () => {
    await runPersistedWrite({
      request: () => resetAdminThemeToDefault(),
      fallbackConfig: DEFAULT_ADMIN_STYLE_CONFIG,
      fallbackErrorMessage: '恢复默认后台风格失败，请重试',
      successMessage: '已恢复为默认 macOS Studio 后台风格',
    });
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
