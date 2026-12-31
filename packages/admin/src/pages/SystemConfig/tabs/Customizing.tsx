import ResponsivePageTabs from '@/components/ResponsivePageTabs';
import AnimationEffects from '@/components/AnimationEffects';
import StyleWorkbench from '@/components/StyleWorkbench';
import { getAdminApiErrorMessage, isAdminApiSuccess } from '@/services/request';
import { getLayoutConfig, getSiteInfo, updateLayoutConfig, updateSiteInfo } from '@/services/van-blog/api';
import useAdminResponsive from '@/services/van-blog/useAdminResponsive';
import { useTab } from '@/services/van-blog/useTab';
import { DEFAULT_STYLE_CONFIG, normalizeStyleConfig, validateStyleConfigStrict } from '@vanblog/style-engine';
import { Button, Card, message, Modal, Space, Spin } from 'antd';
import styles from './settings.less';
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';

const CodeEditor = lazy(() => import('@/components/CodeEditor'));

export default function () {
  const { mobile } = useAdminResponsive();
  const tabKeys = ['mdTheme', 'animations', 'css', 'script', 'html', 'head'];
  const [tab, setTab] = useTab('mdTheme', 'customTab', tabKeys);
  const [loading, setLoading] = useState(true);
  const [siteName, setSiteName] = useState('VanBlog');
  const [values, setValues] = useState({
    css: '',
    script: '',
    html: '',
    head: '',
    animations: {
      enabled: true,
      snowflake: {
        enabled: false,
        color: '#ff69b4',
        count: 120,
        speed: 1.0,
        size: 0.8,
      },
      particles: {
        enabled: false,
        color: '#000000',
        darkColor: '#ffffff',
        count: 99,
        opacity: 0.5,
        zIndex: -1,
      },
      heartClick: {
        enabled: false,
      },
    },
  });
  const [styleConfig, setStyleConfig] = useState(DEFAULT_STYLE_CONFIG);
  const cardRef = useRef();

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const [layoutRes, siteInfoRes] = await Promise.all([getLayoutConfig(), getSiteInfo()]);

      if (layoutRes.data) {
        setValues((prev) => ({
          css: layoutRes.data?.css || '',
          script: layoutRes.data?.script || '',
          html: layoutRes.data?.html || '',
          head: layoutRes.data?.head || '',
          animations: layoutRes.data?.animations || prev.animations,
        }));
      }

      if (siteInfoRes.data) {
        setSiteName(siteInfoRes.data?.siteName || 'VanBlog');
        setStyleConfig(
          normalizeStyleConfig(siteInfoRes.data?.styleConfig, {
            defaultTheme: siteInfoRes.data?.defaultTheme,
          }),
        );
      }
    } finally {
      setLoading(false);
    }
  }, []);

  const persistAllChanges = async () => {
    const validation = validateStyleConfigStrict(styleConfig);
    if ('errors' in validation) {
      message.error(`风格配置校验失败：${validation.errors.join('；')}`);
      return;
    }

    setLoading(true);
    try {
      const layoutRes = await updateLayoutConfig(values);
      if (!isAdminApiSuccess(layoutRes)) {
        message.error(getAdminApiErrorMessage(layoutRes, '客制化配置保存失败！'));
        return;
      }
      const siteInfoRes = await updateSiteInfo({ styleConfig: validation.config });
      if (!isAdminApiSuccess(siteInfoRes)) {
        message.error(getAdminApiErrorMessage(siteInfoRes, '风格配置保存失败！'));
        return;
      }
      message.success('更新成功！');
    } catch (error) {
      message.error(error instanceof Error ? error.message : '更新失败，请稍后重试！');
    } finally {
      setLoading(false);
    }
  };

  const handleSave = async () => {
    if (tab === 'mdTheme') {
      await persistAllChanges();
      return;
    }
    Modal.confirm({
      title: '保存确认',
      content:
        '在保存前请确认代码的正确性,有问题的代码可能导致前台报错！如不生效，请检查是否在站点配置/布局设置中打开了客制化功能。',
      onOk: persistAllChanges,
    });
  };

  const handleReset = async () => {
    await fetchData();
    message.success('重置成功！');
  };

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const languageMap = {
    css: 'css',
    script: 'javascript',
    html: 'html',
    head: 'html',
  };
  const isCodeTab = ['css', 'script', 'html', 'head'].includes(tab);

  const tabList = [
    {
      key: 'mdTheme',
      label: '风格引擎',
      shortLabel: '风格引擎',
    },
    {
      key: 'animations',
      label: '动画效果',
      shortLabel: '动画',
    },
    {
      key: 'css',
      label: '自定义 CSS',
      shortLabel: 'CSS',
    },
    {
      key: 'script',
      label: '自定义 Script',
      shortLabel: 'Script',
    },
    {
      key: 'html',
      label: '自定义 HTML (body)',
      shortLabel: 'HTML body',
    },
    {
      key: 'head',
      label: '自定义 HTML (head)',
      shortLabel: 'HTML head',
    },
  ];

  return (
    <>
      <Card
        ref={cardRef}
        tabList={
          mobile
            ? undefined
            : tabList.map((item) => ({
                key: item.key,
                tab: item.label,
              }))
        }
        onTabChange={setTab}
        activeTabKey={tab}
        defaultActiveTabKey={'mdTheme'}
        className={isCodeTab ? 'card-body-full' : undefined}
        actions={
          !isCodeTab
            ? undefined
            : [
                <Button type="link" key="save" onClick={handleSave}>
                  保存
                </Button>,
                <Button type="link" key="reset" onClick={handleReset}>
                  重置
                </Button>,
              ]
        }
      >
        {mobile ? <ResponsivePageTabs items={tabList} activeKey={tab} onChange={setTab} /> : null}
        <Spin spinning={loading}>
          {tab == 'mdTheme' && (
            <StyleWorkbench
              value={styleConfig}
              onChange={setStyleConfig}
              siteName={siteName}
              onSave={handleSave}
              onReset={handleReset}
              saving={loading}
            />
          )}
          {tab == 'animations' && (
            <div className={styles.effects}>
              <AnimationEffects
                value={values.animations}
                onChange={(animations: any) => setValues({ ...values, animations })}
              />
              <Space size={8} style={{ marginTop: 16 }}>
                <Button onClick={handleReset}>重置</Button>
                <Button type="primary" onClick={handleSave} loading={loading}>保存</Button>
              </Space>
            </div>
          )}
          {isCodeTab && (
            <Suspense
              fallback={
                <div style={{ padding: '48px 0', textAlign: 'center' }}>
                  <Spin />
                </div>
              }
            >
              <CodeEditor
                height={mobile ? 420 : 600}
                language={languageMap[tab]}
                onChange={(v) => {
                  setValues({ ...values, [tab]: v });
                }}
                value={values[tab] || ''}
              />
            </Suspense>
          )}
        </Spin>
      </Card>
    </>
  );
}
