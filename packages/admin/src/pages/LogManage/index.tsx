import ResponsivePageTabs, { toPageContainerTabList } from '@/components/ResponsivePageTabs';
import useAdminResponsive from '@/services/van-blog/useAdminResponsive';
import { useTab } from '@/services/van-blog/useTab';
import { PageContainer } from '@ant-design/pro-layout';
import { Button, Spin } from 'antd';
import { Component, lazy, Suspense, useMemo, useState } from 'react';
import thinstyle from '../Welcome/index.less';

const defaultTabLoaders = {
  system: () => import('./tabs/System'),
  pipeline: () => import('./tabs/Pipeline'),
  login: () => import('./tabs/Login'),
  apiToken: () => import('./tabs/ApiTokenAudit'),
};

const tabKeys = Object.keys(defaultTabLoaders);

const tabs = [
  {
    label: '系统日志',
    shortLabel: '系统',
    key: 'system',
  },
  {
    label: '流水线日志',
    shortLabel: '流水线',
    key: 'pipeline',
  },
  {
    label: '登录日志',
    shortLabel: '登录',
    key: 'login',
  },
  {
    label: 'Token 审计',
    shortLabel: 'Token',
    key: 'apiToken',
  },
];

export class LogManageTabErrorBoundary extends Component<any, { hasError: boolean }> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div role="alert" data-testid="log-manage-tab-error">
          <p>日志标签加载失败</p>
          <Button type="primary" onClick={this.props.onRetry}>
            重试
          </Button>
        </div>
      );
    }

    return this.props.children;
  }
}

export default function LogManage({ tabLoaders = defaultTabLoaders }: { tabLoaders?: Record<string, any> } = {}) {
  const { mobile } = useAdminResponsive();
  const [tab, setTab] = useTab('system', 'tab', tabKeys);
  const [attempt, setAttempt] = useState(0);

  const tabComponentMap = useMemo(
    () =>
      Object.fromEntries(
        tabKeys.map((key) => [key, lazy(tabLoaders[key] || defaultTabLoaders[key])]),
      ),
    [attempt, tabLoaders],
  );

  const ActiveTab = tabComponentMap[tab] || tabComponentMap.system;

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
      <LogManageTabErrorBoundary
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
      </LogManageTabErrorBoundary>
    </PageContainer>
  );
}
