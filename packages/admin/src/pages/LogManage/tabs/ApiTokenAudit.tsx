import AdminMobileCardList from '@/components/AdminMobileCardList';
import { getLog } from '@/services/van-blog/api';
import useAdminResponsive from '@/services/van-blog/useAdminResponsive';
import { ProTable } from '@ant-design/pro-components';
import type { ActionType, ProColumns } from '@ant-design/pro-components';
import { Button, Card, Input, Modal, Select, Space, Tag } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useRef, useState } from 'react';

export interface ApiTokenAuditRecord {
  time?: string;
  event?: string;
  tokenName?: string;
  method?: string;
  path?: string;
  routeKey?: string;
  target?: string;
  scopes?: string[];
  success?: boolean;
  statusCode?: number;
  ip?: string;
  error?: string;
  [key: string]: any;
}

const METHOD_COLORS: Record<string, string> = {
  POST: 'green',
  PUT: 'blue',
  PATCH: 'orange',
  DELETE: 'red',
};

const METHOD_OPTIONS = [
  { label: '全部方法', value: '' },
  { label: 'POST', value: 'POST' },
  { label: 'PUT', value: 'PUT' },
  { label: 'PATCH', value: 'PATCH' },
  { label: 'DELETE', value: 'DELETE' },
];

const formatAuditTime = (value?: string) => {
  if (!value) {
    return '-';
  }
  const parsed = dayjs(value);
  return parsed.isValid() ? parsed.format('YYYY-MM-DD HH:mm:ss') : String(value);
};

const getMethodColor = (method?: string) => {
  const upper = String(method || '').toUpperCase();
  return METHOD_COLORS[upper] || 'default';
};

const showAuditDetailModal = (record: ApiTokenAuditRecord) => {
  Modal.info({
    title: 'Token 审计详情',
    width: 720,
    content: (
      <div style={{ maxHeight: '60vh', overflow: 'auto' }}>
        <Space direction="vertical" size={8} style={{ width: '100%' }}>
          <div>
            <strong>routeKey：</strong>
            {record?.routeKey || '-'}
          </div>
          <div>
            <strong>scopes：</strong>
            {Array.isArray(record?.scopes) && record.scopes.length > 0 ? (
              <Space size={[4, 4]} wrap>
                {record.scopes.map((scope) => (
                  <Tag key={scope}>{scope}</Tag>
                ))}
              </Space>
            ) : (
              '-'
            )}
          </div>
          {record?.error ? (
            <div>
              <strong>error：</strong>
              {String(record.error)}
            </div>
          ) : null}
          <pre
            style={{
              margin: 0,
              padding: 12,
              borderRadius: 6,
              background: 'rgba(128, 128, 128, 0.12)',
              overflowX: 'auto',
            }}
          >
            {JSON.stringify(record, null, 2)}
          </pre>
        </Space>
      </div>
    ),
  });
};

export default function ApiTokenAudit() {
  const { mobile } = useAdminResponsive();
  const actionRef = useRef<ActionType>();
  const [items, setItems] = useState<ApiTokenAuditRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [tokenName, setTokenName] = useState('');
  const [appliedTokenName, setAppliedTokenName] = useState('');
  const [method, setMethod] = useState('');

  const pageSize = 20;

  const fetchLogs = async (nextPage = 1, nextFilters?: { tokenName?: string; method?: string }) => {
    const activeTokenName =
      nextFilters?.tokenName !== undefined ? nextFilters.tokenName : appliedTokenName;
    const activeMethod = nextFilters?.method !== undefined ? nextFilters.method : method;
    setLoading(true);
    try {
      const { data } = await getLog('apiToken', nextPage, pageSize, {
        tokenName: activeTokenName,
        method: activeMethod,
      });
      setItems(Array.isArray(data?.data) ? data.data : []);
      setTotal(Number(data?.total) || 0);
      setPage(nextPage);
    } catch {
      setItems([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!mobile) {
      return;
    }
    fetchLogs(1);
  }, [mobile]);

  const handleSearch = () => {
    if (mobile) {
      setAppliedTokenName(tokenName);
      fetchLogs(1, { tokenName });
      return;
    }
    if (tokenName === appliedTokenName) {
      actionRef.current?.reload(true);
    } else {
      setAppliedTokenName(tokenName);
    }
  };

  const handleResetFilters = () => {
    if (mobile) {
      setTokenName('');
      setAppliedTokenName('');
      setMethod('');
      fetchLogs(1, { tokenName: '', method: '' });
      return;
    }
    const unchanged = appliedTokenName === '' && method === '';
    setTokenName('');
    setAppliedTokenName('');
    setMethod('');
    if (unchanged) {
      actionRef.current?.reload(true);
    }
  };

  const columns: ProColumns<ApiTokenAuditRecord>[] = [
    {
      title: '时间',
      dataIndex: 'time',
      key: 'time',
      width: 175,
      render: (_, record) => formatAuditTime(record.time),
    },
    {
      title: 'Token 名称',
      dataIndex: 'tokenName',
      key: 'tokenName',
      width: 150,
      render: (_, record) =>
        record.tokenName ? <Tag color="blue">{record.tokenName}</Tag> : '-',
    },
    {
      title: '方法',
      dataIndex: 'method',
      key: 'method',
      width: 95,
      align: 'center',
      render: (_, record) =>
        record.method ? (
          <Tag color={getMethodColor(record.method)} style={{ marginRight: 0 }}>
            {String(record.method).toUpperCase()}
          </Tag>
        ) : (
          '-'
        ),
    },
    {
      title: '路径',
      dataIndex: 'path',
      key: 'path',
      ellipsis: true,
      render: (_, record) => record.path || '-',
    },
    {
      title: '目标',
      dataIndex: 'target',
      key: 'target',
      ellipsis: true,
      render: (_, record) => record.target || '-',
    },
    {
      title: '状态',
      dataIndex: 'success',
      key: 'success',
      width: 130,
      align: 'center',
      render: (_, record) => (
        <Space size={4}>
          <Tag color={record.success ? 'green' : 'red'} style={{ marginRight: 0 }}>
            {record.success ? '成功' : '失败'}
          </Tag>
          {record.statusCode !== undefined && record.statusCode !== null ? (
            <span>{record.statusCode}</span>
          ) : null}
        </Space>
      ),
    },
    {
      title: '来源 IP',
      dataIndex: 'ip',
      key: 'ip',
      width: 140,
      render: (_, record) => record.ip || '-',
    },
    {
      title: '详情',
      key: 'detail',
      width: 80,
      align: 'center',
      render: (_, record) => <a onClick={() => showAuditDetailModal(record)}>详情</a>,
    },
  ];

  const filterBar = (
    <Space key="filter-bar" wrap size={8}>
      <Input
        allowClear
        placeholder="按 Token 名称筛选"
        value={tokenName}
        style={{ width: mobile ? '100%' : 180 }}
        onChange={(e) => setTokenName(e.target.value)}
        onPressEnter={handleSearch}
      />
      <Select
        value={method}
        options={METHOD_OPTIONS}
        style={{ width: mobile ? '100%' : 120 }}
        onChange={(nextMethod) => {
          setMethod(nextMethod);
          if (mobile) {
            fetchLogs(1, { method: nextMethod });
          } else if (nextMethod === method) {
            actionRef.current?.reload(true);
          }
        }}
      />
      <Button type="primary" onClick={handleSearch}>
        查询
      </Button>
      <Button onClick={handleResetFilters}>重置</Button>
    </Space>
  );

  return (
    <>
      {mobile ? (
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Card className="admin-mobile-toolbar-card">{filterBar}</Card>
          <AdminMobileCardList
            items={items}
            loading={loading}
            rowKey={(record, index) => `${record.time || ''}-${record.path || ''}-${index}`}
            emptyText="暂无 Token 审计日志"
            pagination={{
              current: page,
              pageSize,
              total,
              onChange: (nextPage) => fetchLogs(nextPage),
            }}
            renderCard={(record) => (
              <Card className="admin-mobile-record-card">
                <div className="admin-mobile-record-title-row">
                  <div className="admin-mobile-record-title">
                    {record.tokenName ? <Tag color="blue">{record.tokenName}</Tag> : '未知 Token'}
                  </div>
                  <Space size={4}>
                    {record.method ? (
                      <Tag color={getMethodColor(record.method)}>
                        {String(record.method).toUpperCase()}
                      </Tag>
                    ) : null}
                    <Tag color={record.success ? 'green' : 'red'}>
                      {record.success ? '成功' : '失败'}
                      {record.statusCode !== undefined && record.statusCode !== null
                        ? ` ${record.statusCode}`
                        : ''}
                    </Tag>
                  </Space>
                </div>
                <div className="admin-mobile-record-meta">
                  <span>{formatAuditTime(record.time)}</span>
                  <span>IP: {record.ip || '-'}</span>
                </div>
                <div className="admin-mobile-record-copy" style={{ marginBottom: 4 }}>
                  路径：{record.path || '-'}
                </div>
                <div className="admin-mobile-record-copy" style={{ marginBottom: 0 }}>
                  目标：{record.target || '-'}
                </div>
                <div className="admin-mobile-record-actions">
                  <Button type="primary" onClick={() => showAuditDetailModal(record)}>
                    查看详情
                  </Button>
                </div>
              </Card>
            )}
          />
        </Space>
      ) : (
        <ProTable<ApiTokenAuditRecord>
          cardBordered
          rowKey={(record, index) => `${record.time || ''}-${record.path || ''}-${index}`}
          columns={columns}
          search={false}
          dateFormatter="string"
          actionRef={actionRef}
          options={{ reload: true, density: true, setting: true }}
          headerTitle="Token 审计日志"
          toolBarRender={() => [filterBar]}
          params={{ tokenName: appliedTokenName, method }}
          pagination={{
            pageSize: 20,
            simple: true,
            hideOnSinglePage: true,
          }}
          request={async (params) => {
            const { data } = await getLog('apiToken', params.current, params.pageSize, {
              tokenName: params.tokenName,
              method: params.method,
            });
            return {
              data: data?.data || [],
              success: true,
              total: data?.total || 0,
            };
          }}
        />
      )}
    </>
  );
}
