import {
  ArrowDownOutlined,
  ArrowUpOutlined,
  DeleteOutlined,
  HolderOutlined,
  OrderedListOutlined,
  PlusOutlined,
} from '@ant-design/icons';
import { PageContainer, ProTable } from '@ant-design/pro-components';
import type { ActionType, ProColumns } from '@ant-design/pro-components';
import {
  Alert,
  Button,
  Drawer,
  Empty,
  Form,
  Input,
  InputNumber,
  List,
  Modal,
  Popconfirm,
  Select,
  Space,
  Spin,
  Tag,
  Typography,
  message,
} from 'antd';
import React, { useCallback, useRef, useState } from 'react';
import {
  createAdminSeries,
  deleteAdminSeries,
  getAdminSeries,
  getAdminSeriesById,
  getArticlesByOption,
  setAdminSeriesItems,
  updateAdminSeries,
} from '@/services/van-blog/api';

type SeriesStatus = 'draft' | 'published' | 'archived';

interface SeriesRow {
  id: number;
  slug: string;
  title: string;
  description: string;
  coverImage?: string | null;
  status: SeriesStatus;
  sortOrder: number;
  version: number;
  itemCount?: number;
  publishedCount?: number;
  updatedAt?: string;
}

interface SeriesChapterItem {
  articleId: number;
  title: string;
  pathname?: string;
  contentFormat?: 'markdown' | 'html';
  hidden?: boolean;
  private?: boolean;
  hasPassword?: boolean;
  privateCategory?: boolean;
  publicDiscoverable?: boolean;
}

const STATUS_META: Record<SeriesStatus, { label: string; color: string }> = {
  draft: { label: '草稿', color: 'default' },
  published: { label: '已发布', color: 'green' },
  archived: { label: '已归档', color: 'orange' },
};

const SLUG_REGEX = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export default function SeriesManagePage() {
  const actionRef = useRef<ActionType>();
  const [form] = Form.useForm();

  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editingSeries, setEditingSeries] = useState<SeriesRow | null>(null);
  const [savingSeries, setSavingSeries] = useState(false);

  const [itemsDrawerOpen, setItemsDrawerOpen] = useState(false);
  const [activeSeries, setActiveSeries] = useState<SeriesRow | null>(null);
  const [itemsLoading, setItemsLoading] = useState(false);
  const [savingItems, setSavingItems] = useState(false);
  const [chapters, setChapters] = useState<SeriesChapterItem[]>([]);
  const [dragIndex, setDragIndex] = useState<number | null>(null);

  const [articleKeyword, setArticleKeyword] = useState('');
  const [articleSearching, setArticleSearching] = useState(false);
  const [articleCandidates, setArticleCandidates] = useState<any[]>([]);

  const reloadTable = useCallback(() => {
    actionRef.current?.reload();
  }, []);

  const openCreateModal = () => {
    setEditingSeries(null);
    form.resetFields();
    form.setFieldsValue({
      status: 'draft',
      sortOrder: 0,
      description: '',
      coverImage: '',
    });
    setEditModalOpen(true);
  };

  const openEditModal = (record: SeriesRow) => {
    setEditingSeries(record);
    form.setFieldsValue({
      title: record.title,
      slug: record.slug,
      description: record.description || '',
      coverImage: record.coverImage || '',
      status: record.status || 'draft',
      sortOrder: record.sortOrder ?? 0,
    });
    setEditModalOpen(true);
  };

  const handleSaveSeries = async () => {
    try {
      const values = await form.validateFields();
      setSavingSeries(true);
      const payload = {
        title: String(values.title || '').trim(),
        slug: String(values.slug || '').trim(),
        description: values.description ?? '',
        coverImage: values.coverImage ? String(values.coverImage).trim() : null,
        status: values.status || 'draft',
        sortOrder: Number(values.sortOrder ?? 0),
      };
      const res = editingSeries
        ? await updateAdminSeries(editingSeries.id, payload)
        : await createAdminSeries(payload);
      if (res?.statusCode === 200) {
        message.success(editingSeries ? '专栏信息已更新' : '专栏创建成功');
        setEditModalOpen(false);
        reloadTable();
      } else {
        message.error(res?.message || '保存专栏失败');
      }
    } catch (error: any) {
      if (error?.errorFields) {
        return;
      }
      message.error(error?.message || '保存专栏失败');
    } finally {
      setSavingSeries(false);
    }
  };

  const handleDeleteSeries = async (id: number) => {
    const res = await deleteAdminSeries(id);
    if (res?.statusCode === 200) {
      message.success('专栏已删除（成员文章不受影响）');
      reloadTable();
    } else {
      message.error(res?.message || '删除专栏失败');
    }
  };

  const loadCandidates = useCallback(async (keyword = '') => {
    setArticleSearching(true);
    try {
      const res = await getArticlesByOption({
        page: 1,
        pageSize: 20,
        ...(keyword.trim() ? { title: keyword.trim() } : {}),
      });
      if (res?.statusCode === 200) {
        setArticleCandidates(res?.data?.articles || []);
      }
    } finally {
      setArticleSearching(false);
    }
  }, []);

  const openItemsDrawer = async (record: SeriesRow) => {
    setItemsDrawerOpen(true);
    setActiveSeries(record);
    setItemsLoading(true);
    try {
      const [detailRes] = await Promise.all([getAdminSeriesById(record.id), loadCandidates('')]);
      if (detailRes?.statusCode === 200 && detailRes?.data?.series) {
        setActiveSeries(detailRes.data.series);
        setChapters(detailRes.data.items || []);
      } else {
        message.error(detailRes?.message || '加载专栏章节失败');
      }
    } finally {
      setItemsLoading(false);
    }
  };

  const addArticleToSeries = (article: any) => {
    const id = Number(article?.id);
    if (!id) return;
    if (chapters.some((item) => item.articleId === id)) {
      message.info('该文章已在专栏章节中');
      return;
    }
    const hidden = Boolean(article?.hidden);
    const isPrivate = Boolean(article?.private);
    const hasPassword = Boolean(article?.password);
    setChapters((prev) => [
      ...prev,
      {
        articleId: id,
        title: String(article?.title || `文章 #${id}`),
        pathname: article?.pathname || '',
        contentFormat: article?.contentFormat === 'html' ? 'html' : 'markdown',
        hidden,
        private: isPrivate,
        hasPassword,
        publicDiscoverable: !hidden && !isPrivate && !hasPassword,
      },
    ]);
  };

  const moveChapter = (fromIndex: number, toIndex: number) => {
    if (fromIndex === toIndex || toIndex < 0 || toIndex >= chapters.length) {
      return;
    }
    setChapters((prev) => {
      const next = [...prev];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return next;
    });
  };

  const removeChapter = (articleId: number) => {
    setChapters((prev) => prev.filter((item) => item.articleId !== articleId));
  };

  const handleSaveItems = async () => {
    if (!activeSeries) return;
    setSavingItems(true);
    try {
      const res = await setAdminSeriesItems(activeSeries.id, {
        expectedVersion: activeSeries.version,
        articleIds: chapters.map((item) => item.articleId),
      });
      if (res?.statusCode === 200 && res?.data?.series) {
        setActiveSeries(res.data.series);
        setChapters(res.data.items || []);
        message.success('章节顺序与绑定已保存');
        reloadTable();
      } else if (res?.statusCode === 409) {
        message.error('专栏已被其他会话更新，正在重新加载最新编排...');
        await openItemsDrawer(activeSeries);
      } else {
        message.error(res?.message || '保存章节编排失败');
      }
    } finally {
      setSavingItems(false);
    }
  };

  const columns: ProColumns<SeriesRow>[] = [
    {
      dataIndex: 'id',
      title: 'ID',
      width: 64,
      search: false,
    },
    {
      dataIndex: 'title',
      title: '专栏标题',
      ellipsis: true,
      render: (_, record) => (
        <Space direction="vertical" size={2}>
          <Typography.Text strong>{record.title}</Typography.Text>
          <Typography.Text type="secondary" code>
            /series/{record.slug}
          </Typography.Text>
        </Space>
      ),
    },
    {
      dataIndex: 'status',
      title: '状态',
      width: 110,
      valueType: 'select',
      valueEnum: {
        all: { text: '全部状态' },
        draft: { text: '草稿' },
        published: { text: '已发布' },
        archived: { text: '已归档' },
      },
      render: (_, record) => {
        const meta = STATUS_META[record.status] || STATUS_META.draft;
        return <Tag color={meta.color}>{meta.label}</Tag>;
      },
    },
    {
      title: '公开 / 总章节',
      width: 130,
      search: false,
      render: (_, record) => (
        <span>
          {record.publishedCount ?? 0} / {record.itemCount ?? 0}
        </span>
      ),
    },
    {
      dataIndex: 'sortOrder',
      title: '排序权重',
      width: 100,
      search: false,
    },
    {
      title: '操作',
      width: 240,
      search: false,
      render: (_, record) => (
        <Space size="small">
          <Button
            type="link"
            size="small"
            icon={<OrderedListOutlined />}
            data-testid={`series-manage-items-${record.id}`}
            onClick={() => openItemsDrawer(record)}
          >
            编排章节
          </Button>
          <Button type="link" size="small" onClick={() => openEditModal(record)}>
            编辑
          </Button>
          <Popconfirm
            title="确认删除该专栏？"
            description="仅删除专栏编排本身，不会删除任何文章。"
            okText="确认删除"
            cancelText="取消"
            onConfirm={() => handleDeleteSeries(record.id)}
          >
            <Button type="link" size="small" danger>
              删除
            </Button>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <PageContainer title="专栏管理">
      <ProTable<SeriesRow>
        actionRef={actionRef}
        rowKey="id"
        columns={columns}
        search={{ filterType: 'light' }}
        pagination={{ defaultPageSize: 10 }}
        toolBarRender={() => [
          <Button
            key="create"
            type="primary"
            icon={<PlusOutlined />}
            data-testid="create-series-btn"
            onClick={openCreateModal}
          >
            新建专栏
          </Button>,
        ]}
        request={async (params) => {
          const res = await getAdminSeries({
            page: params.current || 1,
            pageSize: params.pageSize || 10,
            status: params.status || 'all',
            keyword: params.title || undefined,
          });
          const data = res?.data || { items: [], total: 0 };
          return {
            data: data.items || [],
            total: data.total || 0,
            success: res?.statusCode === 200,
          };
        }}
      />

      <Modal
        title={editingSeries ? `编辑专栏：${editingSeries.title}` : '新建专栏'}
        open={editModalOpen}
        onCancel={() => setEditModalOpen(false)}
        onOk={handleSaveSeries}
        confirmLoading={savingSeries}
        okText="保存"
        cancelText="取消"
        destroyOnHidden
      >
        <Form form={form} layout="vertical">
          <Form.Item
            label="专栏标题"
            name="title"
            rules={[
              { required: true, message: '请输入专栏标题' },
              { max: 160, message: '标题不能超过 160 个字符' },
            ]}
          >
            <Input placeholder="例如：PostgreSQL 实战笔记" />
          </Form.Item>
          <Form.Item
            label="URL Slug"
            name="slug"
            extra="仅支持小写字母、数字和连字符，例如 postgres-practice"
            rules={[
              { required: true, message: '请输入 Slug' },
              { pattern: SLUG_REGEX, message: '仅允许小写字母、数字和连字符（不能连续或首尾使用 -）' },
              { max: 80, message: 'Slug 不能超过 80 个字符' },
            ]}
          >
            <Input placeholder="postgres-practice" />
          </Form.Item>
          <Form.Item label="简介" name="description">
            <Input.TextArea rows={3} maxLength={2000} placeholder="简要介绍该专栏的学习路线与目标读者" />
          </Form.Item>
          <Form.Item label="封面图 URL（可选）" name="coverImage">
            <Input placeholder="/static/img/cover.webp 或 https://..." />
          </Form.Item>
          <Space size="middle" style={{ width: '100%' }}>
            <Form.Item label="发布状态" name="status" style={{ minWidth: 160 }}>
              <Select
                options={[
                  { value: 'draft', label: '草稿（仅后台可见）' },
                  { value: 'published', label: '已发布（前台可见）' },
                  { value: 'archived', label: '已归档（前台隐藏）' },
                ]}
              />
            </Form.Item>
            <Form.Item label="排序权重（越小越靠前）" name="sortOrder">
              <InputNumber precision={0} style={{ width: 160 }} />
            </Form.Item>
          </Space>
        </Form>
      </Modal>

      <Drawer
        title={
          activeSeries
            ? `编排章节：${activeSeries.title}（v${activeSeries.version}）`
            : '编排章节'
        }
        width={680}
        open={itemsDrawerOpen}
        onClose={() => setItemsDrawerOpen(false)}
        extra={
          <Button
            type="primary"
            loading={savingItems}
            data-testid="save-series-items-btn"
            onClick={handleSaveItems}
          >
            保存排序与绑定
          </Button>
        }
      >
        <Spin spinning={itemsLoading}>
          <Alert
            type="info"
            showIcon
            style={{ marginBottom: 16 }}
            message="可拖拽行或使用上下移动按钮调整顺序。隐藏、私密或设密文章可先加入编排，但前台会自动过滤并重新连续编号。"
          />

          <Typography.Title level={5}>已选章节（{chapters.length} 篇）</Typography.Title>
          {chapters.length === 0 ? (
            <Empty description="尚未添加章节，请在下方搜索文章加入专栏" style={{ marginBottom: 24 }} />
          ) : (
            <div style={{ marginBottom: 24 }} data-testid="series-chapters-list">
              {chapters.map((item, index) => (
                <div
                  key={item.articleId}
                  draggable
                  data-testid={`series-chapter-row-${item.articleId}`}
                  onDragStart={() => setDragIndex(index)}
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={() => {
                    if (dragIndex !== null) {
                      moveChapter(dragIndex, index);
                      setDragIndex(null);
                    }
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    padding: '10px 12px',
                    marginBottom: 8,
                    border: '1px solid #e5e7eb',
                    borderRadius: 8,
                    background: '#fafafa',
                    cursor: 'grab',
                  }}
                >
                  <Space size="small" style={{ flex: 1, minWidth: 0 }}>
                    <HolderOutlined style={{ color: '#9ca3af' }} />
                    <Tag color="blue">{index + 1}</Tag>
                    <Typography.Text ellipsis style={{ maxWidth: 280 }}>
                      {item.title}
                    </Typography.Text>
                    {item.contentFormat === 'html' && <Tag color="purple">HTML 作品</Tag>}
                    {item.hidden && <Tag color="orange">隐藏</Tag>}
                    {(item.private || item.privateCategory) && <Tag color="red">私密</Tag>}
                    {item.hasPassword && <Tag color="gold">设密</Tag>}
                  </Space>
                  <Space size={4}>
                    <Button
                      size="small"
                      icon={<ArrowUpOutlined />}
                      disabled={index === 0}
                      aria-label="上移"
                      data-testid={`series-move-up-${item.articleId}`}
                      onClick={() => moveChapter(index, index - 1)}
                    />
                    <Button
                      size="small"
                      icon={<ArrowDownOutlined />}
                      disabled={index === chapters.length - 1}
                      aria-label="下移"
                      data-testid={`series-move-down-${item.articleId}`}
                      onClick={() => moveChapter(index, index + 1)}
                    />
                    <Button
                      size="small"
                      danger
                      icon={<DeleteOutlined />}
                      aria-label="移除"
                      onClick={() => removeChapter(item.articleId)}
                    />
                  </Space>
                </div>
              ))}
            </div>
          )}

          <Typography.Title level={5}>搜索并添加文章</Typography.Title>
          <Space.Compact style={{ width: '100%', marginBottom: 12 }}>
            <Input.Search
              value={articleKeyword}
              placeholder="输入文章标题关键词搜索"
              allowClear
              onChange={(event) => setArticleKeyword(event.target.value)}
              onSearch={(val) => loadCandidates(val)}
            />
          </Space.Compact>

          <List
            size="small"
            bordered
            loading={articleSearching}
            dataSource={articleCandidates}
            locale={{ emptyText: '暂无匹配文章' }}
            renderItem={(article: any) => {
              const alreadyAdded = chapters.some((c) => c.articleId === Number(article.id));
              return (
                <List.Item
                  actions={[
                    <Button
                      key="add"
                      type="link"
                      size="small"
                      disabled={alreadyAdded}
                      data-testid={`series-add-article-${article.id}`}
                      onClick={() => addArticleToSeries(article)}
                    >
                      {alreadyAdded ? '已加入' : '添加'}
                    </Button>,
                  ]}
                >
                  <Space size="small" wrap>
                    <Typography.Text type="secondary">#{article.id}</Typography.Text>
                    <Typography.Text>{article.title}</Typography.Text>
                    {article.contentFormat === 'html' && <Tag color="purple">HTML</Tag>}
                    {article.hidden && <Tag color="orange">隐藏</Tag>}
                    {article.private && <Tag color="red">私密</Tag>}
                  </Space>
                </List.Item>
              );
            }}
          />
        </Spin>
      </Drawer>
    </PageContainer>
  );
}
