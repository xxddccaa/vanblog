import AdminMobileCardList from '@/components/AdminMobileCardList';
import useAdminResponsive from '@/services/van-blog/useAdminResponsive';
import { createMoment, deleteMoment, getMoments, getSiteInfo } from '@/services/van-blog/api';
import { batchDeleteMoments } from '@/services/van-blog/batch';
import { checkDemo } from '@/services/van-blog/check';
import { DeleteOutlined, EditOutlined, PlusOutlined, SendOutlined } from '@ant-design/icons';
import { PageContainer } from '@ant-design/pro-layout';
import { history } from '@umijs/max';
import { ProTable } from '@ant-design/pro-table';
import { Button, Card, Input, Popconfirm, Space, Tag, Typography, message } from 'antd';
import dayjs from '@/utils/dayjs';
import { useEffect, useMemo, useRef, useState } from 'react';

const renderTime = (value, tablet) => {
  const date = dayjs(value).locale('zh-cn');
  if (value == null || !date.isValid()) {
    return '-';
  }
  const fullTime = date.format('YYYY-MM-DD HH:mm:ss');
  return (
    <span title={`${fullTime} (${date.fromNow()})`} style={{ whiteSpace: 'nowrap' }}>
      {tablet ? date.format('YYYY-MM-DD') : fullTime}
    </span>
  );
};

export default function MomentManage() {
  const { mobile, tablet } = useAdminResponsive();
  const actionRef = useRef<any>();
  const [defaultPageSize, setDefaultPageSize] = useState(20);
  const [mobileRows, setMobileRows] = useState([]);
  const [mobileTotal, setMobileTotal] = useState(0);
  const [mobilePage, setMobilePage] = useState(1);
  const [mobilePageSize, setMobilePageSize] = useState(20);
  const [mobileLoading, setMobileLoading] = useState(false);
  const [quickContent, setQuickContent] = useState('');
  const [quickPublishing, setQuickPublishing] = useState(false);
  const [searchKeyword, setSearchKeyword] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');

  useEffect(() => {
    const fetchSiteInfo = async () => {
      try {
        const { data } = await getSiteInfo();
        const configuredPageSize = data?.adminMomentPageSize || 20;
        setDefaultPageSize(configuredPageSize);
        setMobilePageSize(configuredPageSize);
      } catch (error) {
        console.error('获取站点配置失败:', error);
      }
    };
    fetchSiteInfo();
  }, []);

  const formatTime = (dateString) => {
    try {
      return dayjs(dateString).locale('zh-cn').fromNow();
    } catch {
      return dateString;
    }
  };

  const fetchMobileMoments = async () => {
    if (!mobile) {
      return;
    }

    setMobileLoading(true);
    try {
      const response = await getMoments({
        page: mobilePage,
        pageSize: mobilePageSize,
        sortCreatedAt: 'desc',
        search: appliedSearch || undefined,
      });

      setMobileRows(response?.data?.moments || []);
      setMobileTotal(response?.data?.total || 0);
    } catch (error) {
      message.error('加载动态失败');
    } finally {
      setMobileLoading(false);
    }
  };

  useEffect(() => {
    fetchMobileMoments();
  }, [mobile, mobilePage, mobilePageSize, appliedSearch]);

  const handleQuickPublish = async () => {
    const trimmed = quickContent.trim();
    if (!trimmed) {
      message.warning('请输入动态内容');
      return;
    }
    if (!checkDemo()) {
      return;
    }
    setQuickPublishing(true);
    try {
      const res = await createMoment({ content: trimmed });
      if (res?.statusCode && res.statusCode !== 200) {
        throw new Error(res?.message || '发布动态失败');
      }
      setQuickContent('');
      message.success('发布成功');
      if (mobile) {
        setMobilePage(1);
        void fetchMobileMoments();
      } else {
        actionRef.current?.reloadAndRest?.();
      }
    } catch (error) {
      message.error(error?.message || '发布失败');
    } finally {
      setQuickPublishing(false);
    }
  };

  const handleCreate = () => {
    history.push('/editor?type=moment');
  };

  const handleEdit = (record) => {
    history.push(`/editor?type=moment&id=${record.id}`);
  };

  const handleDelete = async (id) => {
    if (!checkDemo()) {
      return;
    }

    try {
      await deleteMoment(id);
      message.success('删除成功');
      if (mobile) {
        fetchMobileMoments();
      } else {
        actionRef.current?.reload();
      }
    } catch (error) {
      message.error('删除失败');
    }
  };

  const columns = useMemo(
    () => [
      {
        title: 'ID',
        dataIndex: 'id',
        key: 'id',
        width: 52,
        sorter: true,
      },
      {
        title: '动态内容',
        dataIndex: 'content',
        key: 'content',
        ellipsis: false,
        render: (text, record) => (
          <div
            title={record.content}
            style={{
              display: '-webkit-box',
              WebkitLineClamp: 2,
              WebkitBoxOrient: 'vertical',
              overflow: 'hidden',
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              lineHeight: '1.5',
            }}
          >
            {text}
          </div>
        ),
      },
      {
        title: '创建时间',
        dataIndex: 'createdAt',
        key: 'createdAt',
        width: tablet ? 88 : 140,
        render: (_, record) => renderTime(record.createdAt, tablet),
      },
      {
        title: '更新时间',
        dataIndex: 'updatedAt',
        key: 'updatedAt',
        width: tablet ? 88 : 140,
        render: (_, record) => renderTime(record.updatedAt, tablet),
      },
      {
        title: '操作',
        key: 'action',
        width: 128,
        render: (_, record) => (
          <div>
            <Button
              type="link"
              size="small"
              icon={<EditOutlined />}
              onClick={() => handleEdit(record)}
            >
              编辑
            </Button>
            <Popconfirm
              title="确定要删除这条动态吗？"
              onConfirm={() => handleDelete(record.id)}
              okText="确定"
              cancelText="取消"
            >
              <Button type="link" size="small" danger icon={<DeleteOutlined />}>
                删除
              </Button>
            </Popconfirm>
          </div>
        ),
      },
    ],
    [tablet],
  );

  const mobileHeroStats = [
    { label: '总数', value: mobileTotal },
    { label: '当前页', value: mobilePage },
    { label: '每页', value: mobilePageSize },
  ];

  const pageProps = mobile
    ? { title: false }
    : {
        title: null,
        extra: null,
        ghost: true,
        className: 't-8',
        header: { title: null, extra: null, ghost: true },
      };

  const renderQuickComposer = () => (
    <Card size="small" style={{ marginBottom: 16 }}>
      <Space direction="vertical" style={{ width: '100%' }} size={8}>
        <Input.TextArea
          rows={3}
          value={quickContent}
          onChange={(e) => setQuickContent(e.target.value)}
          placeholder="快速发布一条 Markdown 动态（按 Cmd/Ctrl + Enter 立即发布）..."
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
              e.preventDefault();
              void handleQuickPublish();
            }
          }}
        />
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 8,
            flexWrap: 'wrap',
          }}
        >
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            支持 Markdown 语法，快捷键 Cmd/Ctrl + Enter 直接发布
          </Typography.Text>
          <Space>
            <Button size="small" onClick={handleCreate}>
              完整编辑器
            </Button>
            <Button
              type="primary"
              size="small"
              icon={<SendOutlined />}
              loading={quickPublishing}
              disabled={!quickContent.trim()}
              onClick={() => void handleQuickPublish()}
            >
              快速发布
            </Button>
          </Space>
        </div>
      </Space>
    </Card>
  );

  return (
    <PageContainer {...pageProps}>
      {renderQuickComposer()}
      {mobile ? (
        <div className="admin-mobile-section-shell">
          <Card className="admin-mobile-toolbar-card admin-mobile-hero-card">
            <Space direction="vertical" style={{ width: '100%' }} size="middle">
              <div className="admin-mobile-toolbar-head">
                <div>
                  <div className="admin-mobile-toolbar-title">动态管理</div>
                  <div className="admin-mobile-toolbar-subtitle">
                    手机上先处理浏览、发布与进入编辑，让动态列表保持轻巧且连贯。
                  </div>
                </div>
                <div className="admin-mobile-toolbar-badge">轻量内容流</div>
              </div>
              <Input.Search
                allowClear
                placeholder="按关键词搜索动态"
                value={searchKeyword}
                onChange={(e) => {
                  setSearchKeyword(e.target.value);
                  if (!e.target.value) {
                    setAppliedSearch('');
                    setMobilePage(1);
                  }
                }}
                onSearch={(val) => {
                  setAppliedSearch(val.trim());
                  setMobilePage(1);
                }}
              />
              <div className="admin-mobile-toolbar-stats">
                {mobileHeroStats.map((item) => (
                  <div key={item.label} className="admin-mobile-toolbar-stat">
                    <div className="admin-mobile-toolbar-stat-label">{item.label}</div>
                    <div className="admin-mobile-toolbar-stat-value">{item.value}</div>
                  </div>
                ))}
              </div>
              <div className="admin-mobile-action-grid admin-mobile-action-grid-single">
                <Button type="primary" icon={<PlusOutlined />} onClick={handleCreate}>
                  发布动态
                </Button>
              </div>
            </Space>
          </Card>
          <AdminMobileCardList
            items={mobileRows}
            loading={mobileLoading}
            rowKey="id"
            emptyText="暂无动态"
            pagination={{
              current: mobilePage,
              pageSize: mobilePageSize,
              total: mobileTotal,
              showSizeChanger: true,
              pageSizeOptions: ['10', '20', '50', '100', '200'],
              onChange: (nextPage, nextPageSize) => {
                setMobilePage(nextPage);
                setMobilePageSize(nextPageSize);
              },
            }}
            renderCard={(record) => (
              <Card className="admin-mobile-record-card">
                <div className="admin-mobile-record-title-row">
                  <div className="admin-mobile-record-title">动态 #{record.id}</div>
                  <Tag color="orange">{formatTime(record.createdAt)}</Tag>
                </div>
                <div className="admin-mobile-record-copy admin-mobile-record-copy-clamp">
                  {record.content}
                </div>
                <div className="admin-mobile-record-meta">
                  <span>创建 {new Date(record.createdAt).toLocaleString('zh-CN')}</span>
                  <span>更新 {new Date(record.updatedAt).toLocaleString('zh-CN')}</span>
                </div>
                <div className="admin-mobile-record-actions">
                  <Button type="primary" onClick={() => handleEdit(record)}>
                    编辑
                  </Button>
                  <Popconfirm
                    title="确定要删除这条动态吗？"
                    onConfirm={() => handleDelete(record.id)}
                    okText="确定"
                    cancelText="取消"
                  >
                    <Button danger>删除</Button>
                  </Popconfirm>
                </div>
              </Card>
            )}
          />
        </div>
      ) : (
        <ProTable
          headerTitle="动态管理"
          cardBordered
          actionRef={actionRef}
          rowKey="id"
          search={false}
          rowSelection={{
            fixed: true,
            preserveSelectedRowKeys: true,
          }}
          tableAlertOptionRender={({ selectedRowKeys, onCleanSelected }) => {
            return (
              <Space>
                <a
                  onClick={async () => {
                    const deleted = await batchDeleteMoments(selectedRowKeys.map(String));
                    if (!deleted) {
                      return;
                    }
                    actionRef.current?.reload();
                    onCleanSelected();
                  }}
                >
                  批量删除
                </a>
                <a onClick={onCleanSelected}>取消选择</a>
              </Space>
            );
          }}
          toolBarRender={() => [
            <Input.Search
              key="momentSearch"
              allowClear
              placeholder="搜索动态内容"
              style={{ width: 220 }}
              value={searchKeyword}
              onChange={(e) => {
                setSearchKeyword(e.target.value);
                if (!e.target.value) {
                  setAppliedSearch('');
                  actionRef.current?.reloadAndRest?.();
                }
              }}
              onSearch={(val) => {
                setAppliedSearch(val.trim());
                actionRef.current?.reloadAndRest?.();
              }}
            />,
            <Button type="primary" key="primary" icon={<PlusOutlined />} onClick={handleCreate}>
              完整编辑器发布
            </Button>,
          ]}
          params={{ search: appliedSearch }}
          request={async (params, sort) => {
            try {
              const { current = 1, pageSize = defaultPageSize, search } = params;
              const response = await getMoments({
                page: current,
                pageSize,
                sortCreatedAt: sort?.createdAt === 'ascend' ? 'asc' : 'desc',
                search: search || undefined,
              });

              return {
                data: response.data.moments || [],
                success: true,
                total: response.data.total || 0,
              };
            } catch (error) {
              return {
                data: [],
                success: false,
                total: 0,
              };
            }
          }}
          columns={columns}
          pagination={{
            defaultPageSize,
            showSizeChanger: true,
            pageSizeOptions: ['10', '20', '50', '100', '200'],
          }}
        />
      )}
    </PageContainer>
  );
}
