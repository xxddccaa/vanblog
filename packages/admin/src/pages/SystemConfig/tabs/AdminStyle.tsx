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
import { DEFAULT_ADMIN_STYLE_CONFIG, type AdminStyleConfigV1, type StyleConfigV1 } from '@vanblog/style-engine';
import { Card, Spin, message } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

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

  const savedBaselineRef = useRef<AdminStyleConfigV1>(savedConfig);
  const isDirtyRef = useRef(false);
  const themeRef = useRef(initialState?.theme || getInitTheme());
  const setInitialStateRef = useRef(setInitialState);

  useEffect(() => {
    themeRef.current = initialState?.theme || getInitTheme();
  }, [initialState?.theme]);

  useEffect(() => {
    setInitialStateRef.current = setInitialState;
  }, [setInitialState]);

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

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const [themeRes, siteRes] = await Promise.all([getAdminThemeConfig(), getSiteInfo()]);
      const normalized = syncRuntimeTheme(themeRes?.data || DEFAULT_ADMIN_STYLE_CONFIG, {
        persist: true,
      });
      savedBaselineRef.current = normalized;
      setSavedConfig(normalized);
      setDraftConfig(normalized);
      if (siteRes?.data?.styleConfig) {
        setSiteStyleConfig(siteRes.data.styleConfig);
      }
    } catch (error) {
      message.error('加载后台风格配置失败');
    } finally {
      setLoading(false);
    }
  }, [syncRuntimeTheme]);

  useEffect(() => {
    fetchData();
    return () => {
      if (isDirtyRef.current) {
        syncRuntimeTheme(savedBaselineRef.current, { persist: true });
      }
    };
  }, [fetchData, syncRuntimeTheme]);

  const handleDraftChange = useCallback(
    (nextConfig: AdminStyleConfigV1) => {
      const normalized = syncRuntimeTheme(nextConfig, { persist: false });
      setDraftConfig(normalized);
    },
    [syncRuntimeTheme],
  );

  const handleSave = async () => {
    setSaving(true);
    try {
      const payload = normalizeAdminThemeConfig(draftConfig);
      const res = await updateAdminThemeConfig(payload);
      const persisted = syncRuntimeTheme(res?.data || payload, { persist: true });
      savedBaselineRef.current = persisted;
      setSavedConfig(persisted);
      setDraftConfig(persisted);
      message.success('后台风格已保存并生效');
    } catch (error) {
      message.error('保存后台风格失败，请稍后重试');
    } finally {
      setSaving(false);
    }
  };

  const handleRevert = () => {
    const reverted = syncRuntimeTheme(savedBaselineRef.current, { persist: true });
    setDraftConfig(reverted);
    message.success('已撤销未保存预览更改');
  };

  const handleResetDefault = async () => {
    setSaving(true);
    try {
      const res = await resetAdminThemeToDefault();
      const restored = syncRuntimeTheme(res?.data || DEFAULT_ADMIN_STYLE_CONFIG, {
        persist: true,
      });
      savedBaselineRef.current = restored;
      setSavedConfig(restored);
      setDraftConfig(restored);
      message.success('已恢复为默认 macOS Studio 后台风格');
    } catch (error) {
      message.error('恢复默认后台风格失败，请稍后重试');
    } finally {
      setSaving(false);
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
