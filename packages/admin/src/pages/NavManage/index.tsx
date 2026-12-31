import ResponsivePageTabs, { toPageContainerTabList } from '@/components/ResponsivePageTabs';
import useAdminResponsive from '@/services/van-blog/useAdminResponsive';
import { useTab } from '@/services/van-blog/useTab';
import { PageContainer } from '@ant-design/pro-layout';
import { Button, Spin } from 'antd';
import { Component, lazy, Suspense, useMemo, useState } from 'react';
import thinstyle from '../Welcome/index.less';
import styles from './index.less';

const defaultTabLoaders = {
  tools: () => import('./tabs/NavTool'),
  categories: () => import('./tabs/NavCategory'),
  icons: () => import('./tabs/NavIcon'),
};

const tabKeys = Object.keys(defaultTabLoaders);

const tabs = [
  {
    label: '工具管理',
    shortLabel: '工具',
    key: 'tools',
  },
  {
    label: '分类管理',
    shortLabel: '分类',
    key: 'categories',
  },
  {
    label: '图标管理',
    shortLabel: '图标',
    key: 'icons',
  },
];

export class NavManageTabErrorBoundary extends Component<any, { hasError: boolean }> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div role="alert" data-testid="nav-manage-tab-error">
          <p>导航标签加载失败</p>
          <Button type="primary" onClick={this.props.onRetry}>
            重试
          </Button>
        </div>
      );
    }

    return this.props.children;
  }
}

export default function NavManage({ tabLoaders = defaultTabLoaders }: { tabLoaders?: Record<string, any> } = {}) {
  const { mobile } = useAdminResponsive();
  const [tab, setTab] = useTab('tools', 'tab', tabKeys);
  const [attempt, setAttempt] = useState(0);

  const tabComponentMap = useMemo(
    () =>
      Object.fromEntries(
        tabKeys.map((key) => [key, lazy(tabLoaders[key] || defaultTabLoaders[key])]),
      ),
    [attempt, tabLoaders],
  );

  const ActiveTab = tabComponentMap[tab] || tabComponentMap.tools;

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
      <div className={styles.panel}>
        <NavManageTabErrorBoundary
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
        </NavManageTabErrorBoundary>
      </div>
    </PageContainer>
  );
}
