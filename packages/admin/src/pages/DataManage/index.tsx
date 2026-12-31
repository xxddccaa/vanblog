import ResponsivePageTabs, { toPageContainerTabList } from '@/components/ResponsivePageTabs';
import useAdminResponsive from '@/services/van-blog/useAdminResponsive';
import { useTab } from '@/services/van-blog/useTab';
import { PageContainer } from '@ant-design/pro-layout';
import { Button, Spin } from 'antd';
import { Component, lazy, Suspense, useMemo, useState } from 'react';
import thinstyle from '../Welcome/index.less';

const defaultTabLoaders = {
  category: () => import('./tabs/Category'),
  tag: () => import('./tabs/Tag'),
  donateInfo: () => import('./tabs/Donate'),
  links: () => import('./tabs/Link'),
  socials: () => import('./tabs/Social'),
  viewer: () => import('./tabs/Viewer'),
  menuConfig: () => import('./tabs/Menu'),
  aiTagging: () => import('./tabs/AITagging'),
  articleManager: () => import('./tabs/ArticleManager'),
  music: () => import('./tabs/Music'),
};

const tabKeys = Object.keys(defaultTabLoaders);

const tabs = [
  {
    label: '分类管理',
    shortLabel: '分类',
    key: 'category',
  },
  {
    label: '标签管理',
    shortLabel: '标签',
    key: 'tag',
  },
  {
    label: '导航配置',
    shortLabel: '导航',
    key: 'menuConfig',
  },
  {
    label: '捐赠管理',
    shortLabel: '捐赠',
    key: 'donateInfo',
  },
  {
    label: '友情链接',
    shortLabel: '友链',
    key: 'links',
  },
  {
    label: '联系方式',
    shortLabel: '联系',
    key: 'socials',
  },
  {
    label: '浏览量管理',
    shortLabel: '浏览量',
    key: 'viewer',
  },
  {
    label: 'AI打标',
    shortLabel: 'AI打标',
    key: 'aiTagging',
  },
  {
    label: '文章管理',
    shortLabel: '文章',
    key: 'articleManager',
  },
  {
    label: '音乐管理',
    shortLabel: '音乐',
    key: 'music',
  },
];

export class DataManageTabErrorBoundary extends Component<any, { hasError: boolean }> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div role="alert" data-testid="data-manage-tab-error">
          <p>标签页加载失败</p>
          <Button type="primary" onClick={this.props.onRetry}>
            重试
          </Button>
        </div>
      );
    }

    return this.props.children;
  }
}

export default function DataManage({ tabLoaders = defaultTabLoaders }: { tabLoaders?: Record<string, any> } = {}) {
  const { mobile } = useAdminResponsive();
  const [tab, setTab] = useTab('category', 'tab', tabKeys);
  const [attempt, setAttempt] = useState(0);

  const tabComponentMap = useMemo(
    () =>
      Object.fromEntries(
        tabKeys.map((key) => [key, lazy(tabLoaders[key] || defaultTabLoaders[key])]),
      ),
    [attempt, tabLoaders],
  );

  const ActiveTab = tabComponentMap[tab] || tabComponentMap.category;

  return (
    <PageContainer
      title={null}
      extra={null}
      header={{ title: null, extra: null, ghost: true }}
      className={thinstyle.thinheader}
      tabActiveKey={tab}
      tabList={mobile ? undefined : toPageContainerTabList(tabs)}
      onTabChange={setTab}
    >
      {mobile ? <ResponsivePageTabs items={tabs} activeKey={tab} onChange={setTab} /> : null}
      <DataManageTabErrorBoundary
        key={`${tab}-${attempt}`}
        onRetry={() => setAttempt((current) => current + 1)}
      >
        <Suspense
          fallback={
            <div style={{ padding: '48px 0', textAlign: 'center' }}>
              <Spin />
            </div>
          }
        >
          <ActiveTab />
        </Suspense>
      </DataManageTabErrorBoundary>
    </PageContainer>
  );
}
