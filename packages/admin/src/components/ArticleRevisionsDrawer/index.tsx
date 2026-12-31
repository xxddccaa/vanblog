import {
  getArticleById,
  getArticleRevisionById,
  getArticleRevisions,
  getDocumentById,
  getDocumentRevisionById,
  getDocumentRevisions,
  getDraftById,
  getDraftRevisionById,
  getDraftRevisions,
  restoreArticleRevision,
  restoreDocumentRevision,
  restoreDraftRevision,
} from '@/services/van-blog/api';
import { HistoryOutlined, RollbackOutlined } from '@ant-design/icons';
import {
  Button,
  Drawer,
  Empty,
  List,
  Modal,
  Segmented,
  Space,
  Spin,
  Tag,
  Typography,
  message,
} from 'antd';
import dayjs from 'dayjs';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { computeLineDiff } from './diff';

export type RevisionEntityType = 'article' | 'draft' | 'document';

interface RevisionSummary {
  id: number;
  articleId?: number;
  entityId?: number;
  entityType?: RevisionEntityType;
  title: string;
  category?: string;
  categories?: string[];
  tags?: string[];
  pathname?: string;
  author?: string;
  copyright?: string;
  top?: number;
  hidden?: boolean;
  private?: boolean;
  source?: string;
  contentFormat?: 'markdown' | 'html';
  wordCount?: number;
  createdAt?: string;
  content?: string;
}

export interface ArticleRevisionsDrawerProps {
  entityType?: RevisionEntityType;
  entityId?: number;
  entityTitle?: string;
  articleId?: number;
  articleTitle?: string;
  currentContent?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  trigger?: React.ReactNode;
  onRestored?: (result: {
    article?: any;
    draft?: any;
    document?: any;
    restoredFromRevisionId?: number;
  }) => void | Promise<void>;
}

const ENTITY_LABEL_MAP: Record<RevisionEntityType, string> = {
  article: '文章',
  draft: '草稿',
  document: '文档',
};

const SOURCE_LABEL_MAP: Record<string, { color: string; text: string }> = {
  update: { color: 'blue', text: '保存快照' },
  restore: { color: 'purple', text: '回滚前快照' },
};

export default function ArticleRevisionsDrawer(props: ArticleRevisionsDrawerProps) {
  const {
    entityType = 'article',
    entityId,
    entityTitle,
    articleId,
    articleTitle,
    currentContent,
    open,
    onOpenChange,
    trigger,
    onRestored,
  } = props;
  const targetId = entityId ?? articleId;
  const targetTitle = entityTitle ?? articleTitle;
  const entityLabel = ENTITY_LABEL_MAP[entityType] || '文章';
  const [internalOpen, setInternalOpen] = useState(false);
  const [listLoading, setListLoading] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [revisions, setRevisions] = useState<RevisionSummary[]>([]);
  const [selectedRevisionId, setSelectedRevisionId] = useState<number | null>(null);
  const [selectedDetail, setSelectedDetail] = useState<RevisionSummary | null>(null);
  const [fetchedCurrentContent, setFetchedCurrentContent] = useState<string>('');
  const [viewMode, setViewMode] = useState<'diff' | 'raw'>('diff');
  const detailRequestSeqRef = useRef(0);
  const listRequestSeqRef = useRef(0);
  const selectedRevisionIdRef = useRef<number | null>(null);

  const isControlled = open !== undefined;
  const drawerOpen = isControlled ? Boolean(open) : internalOpen;

  const setDrawerOpen = useCallback(
    (nextOpen: boolean) => {
      if (!isControlled) {
        setInternalOpen(nextOpen);
      }
      onOpenChange?.(nextOpen);
    },
    [isControlled, onOpenChange],
  );

  const resolvedCurrentContent =
    currentContent !== undefined ? currentContent : fetchedCurrentContent;

  const loadRevisionDetail = useCallback(
    async (targetRevisionId: number) => {
      if (!targetId || !targetRevisionId) {
        return;
      }
      const requestId = ++detailRequestSeqRef.current;
      selectedRevisionIdRef.current = targetRevisionId;
      setSelectedDetail(null);
      setDetailLoading(true);
      try {
        const res =
          entityType === 'draft'
            ? await getDraftRevisionById(targetId, targetRevisionId)
            : entityType === 'document'
              ? await getDocumentRevisionById(targetId, targetRevisionId)
              : await getArticleRevisionById(targetId, targetRevisionId);
        if (
          detailRequestSeqRef.current !== requestId ||
          selectedRevisionIdRef.current !== targetRevisionId
        ) {
          return;
        }
        if (res?.statusCode !== 200) {
          throw new Error(res?.message || '获取历史版本详情失败');
        }
        setSelectedDetail(res?.data || null);
      } catch (error: any) {
        if (
          detailRequestSeqRef.current === requestId &&
          selectedRevisionIdRef.current === targetRevisionId
        ) {
          setSelectedDetail(null);
          message.error(error?.message || '获取历史版本详情失败');
        }
      } finally {
        if (detailRequestSeqRef.current === requestId) {
          setDetailLoading(false);
        }
      }
    },
    [entityType, targetId],
  );

  const loadRevisions = useCallback(async () => {
    if (!targetId) {
      return;
    }
    const listRequestId = ++listRequestSeqRef.current;
    detailRequestSeqRef.current += 1;
    selectedRevisionIdRef.current = null;
    setSelectedRevisionId(null);
    setSelectedDetail(null);
    setDetailLoading(false);
    setListLoading(true);
    try {
      const fetchList =
        entityType === 'draft'
          ? getDraftRevisions(targetId, 30)
          : entityType === 'document'
            ? getDocumentRevisions(targetId, 30)
            : getArticleRevisions(targetId, 30);
      const requests: Array<Promise<any>> = [fetchList];
      if (currentContent === undefined) {
        requests.push(
          entityType === 'draft'
            ? getDraftById(targetId)
            : entityType === 'document'
              ? getDocumentById(targetId)
              : getArticleById(targetId),
        );
      }
      const [revRes, recordRes] = await Promise.all(requests);
      if (listRequestSeqRef.current !== listRequestId) {
        return;
      }
      if (revRes?.statusCode !== 200) {
        throw new Error(revRes?.message || '获取历史版本列表失败');
      }
      if (recordRes?.statusCode === 200) {
        setFetchedCurrentContent(String(recordRes?.data?.content || ''));
      }
      const rows: RevisionSummary[] = Array.isArray(revRes?.data) ? revRes.data : [];
      setRevisions(rows);
      if (rows.length > 0) {
        const nextId = rows[0].id;
        selectedRevisionIdRef.current = nextId;
        setSelectedRevisionId(nextId);
        await loadRevisionDetail(nextId);
      } else {
        selectedRevisionIdRef.current = null;
        setSelectedRevisionId(null);
        setSelectedDetail(null);
      }
    } catch (error: any) {
      if (listRequestSeqRef.current === listRequestId) {
        message.error(error?.message || '获取历史版本列表失败');
      }
    } finally {
      if (listRequestSeqRef.current === listRequestId) {
        setListLoading(false);
      }
    }
  }, [currentContent, entityType, loadRevisionDetail, targetId]);

  useEffect(() => {
    if (!drawerOpen) {
      listRequestSeqRef.current += 1;
      detailRequestSeqRef.current += 1;
      selectedRevisionIdRef.current = null;
      setSelectedRevisionId(null);
      setSelectedDetail(null);
      setDetailLoading(false);
      setListLoading(false);
      return;
    }
    if (targetId) {
      void loadRevisions();
    }
  }, [drawerOpen, targetId, loadRevisions]);

  const diffLines = useMemo(() => {
    if (!selectedDetail || viewMode !== 'diff') {
      return [];
    }
    return computeLineDiff(selectedDetail.content || '', resolvedCurrentContent || '');
  }, [resolvedCurrentContent, selectedDetail, viewMode]);

  const canRestore =
    !detailLoading &&
    Boolean(selectedDetail) &&
    selectedRevisionId !== null &&
    selectedDetail?.id === selectedRevisionId;

  const handleRestore = () => {
    if (!targetId || !canRestore || !selectedDetail) {
      return;
    }
    const targetRevId = selectedDetail.id;
    Modal.confirm({
      title: `确认恢复到历史版本 #${targetRevId}？`,
      content: `系统会在恢复前自动为当前${entityLabel}保留一份快照，恢复后内容与属性将回退到此版本。`,
      okText: '确认恢复',
      cancelText: '取消',
      onOk: async () => {
        setRestoring(true);
        try {
          const res =
            entityType === 'draft'
              ? await restoreDraftRevision(targetId, targetRevId)
              : entityType === 'document'
                ? await restoreDocumentRevision(targetId, targetRevId)
                : await restoreArticleRevision(targetId, targetRevId);
          if (res?.statusCode !== 200) {
            throw new Error(res?.message || '恢复历史版本失败');
          }
          message.success(`已恢复到历史版本 #${targetRevId}`);
          setDrawerOpen(false);
          await onRestored?.(res?.data || {});
        } catch (error: any) {
          message.error(error?.message || '恢复历史版本失败');
        } finally {
          setRestoring(false);
        }
      },
    });
  };

  return (
    <>
      {trigger ? (
        <span
          onClick={(e) => {
            e.stopPropagation();
            setDrawerOpen(true);
          }}
        >
          {trigger}
        </span>
      ) : null}
      <Drawer
        title={
          <Space>
            <HistoryOutlined />
            <span>{targetTitle ? `历史版本 - ${targetTitle}` : `${entityLabel}历史版本`}</span>
          </Space>
        }
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        width="min(92vw, 980px)"
        destroyOnHidden
        extra={
          <Space>
            <Segmented
              value={viewMode}
              onChange={(val) => setViewMode(val as 'diff' | 'raw')}
              options={[
                { label: '差异对比', value: 'diff' },
                { label: '版本原文', value: 'raw' },
              ]}
            />
            <Button
              type="primary"
              icon={<RollbackOutlined />}
              disabled={!canRestore}
              loading={restoring}
              onClick={handleRestore}
            >
              恢复此版本
            </Button>
          </Space>
        }
      >
        <Spin spinning={listLoading}>
          {revisions.length === 0 && !listLoading ? (
            <Empty description="暂无历史版本快照（文章后续发生实质性修改时会自动保存）" />
          ) : (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'minmax(240px, 290px) minmax(0, 1fr)',
                gap: 16,
                minHeight: 480,
              }}
            >
              <div
                style={{
                  border: '1px solid var(--ant-color-border-secondary, rgba(148,163,184,0.24))',
                  borderRadius: 8,
                  maxHeight: '72vh',
                  overflowY: 'auto',
                }}
              >
                <List
                  dataSource={revisions}
                  renderItem={(item) => {
                    const selected = item.id === selectedRevisionId;
                    const sourceBadge = SOURCE_LABEL_MAP[item.source || 'update'] || {
                      color: 'default',
                      text: item.source || 'update',
                    };
                    return (
                      <List.Item
                        onClick={() => {
                          selectedRevisionIdRef.current = item.id;
                          setSelectedRevisionId(item.id);
                          setSelectedDetail(null);
                          void loadRevisionDetail(item.id);
                        }}
                        style={{
                          cursor: 'pointer',
                          padding: '10px 12px',
                          background: selected ? 'rgba(59, 130, 246, 0.12)' : 'transparent',
                          borderLeft: selected ? '3px solid #1677ff' : '3px solid transparent',
                        }}
                      >
                        <div style={{ width: '100%' }}>
                          <Space
                            size={6}
                            style={{ width: '100%', justifyContent: 'space-between', marginBottom: 4 }}
                          >
                            <Space size={4}>
                              <Typography.Text strong>版本 #{item.id}</Typography.Text>
                              {item.contentFormat === 'html' ? (
                                <Tag color="cyan" style={{ marginInlineEnd: 0 }}>
                                  HTML
                                </Tag>
                              ) : null}
                            </Space>
                            <Tag color={sourceBadge.color} style={{ marginInlineEnd: 0 }}>
                              {sourceBadge.text}
                            </Tag>
                          </Space>
                          <div
                            style={{
                              fontSize: 13,
                              fontWeight: 500,
                              marginBottom: 4,
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {item.title}
                          </div>
                          <Space size={8} style={{ fontSize: 12, opacity: 0.72 }}>
                            <span>
                              {item.createdAt
                                ? dayjs(item.createdAt).format('YYYY-MM-DD HH:mm:ss')
                                : '-'}
                            </span>
                            <span>{item.wordCount || 0} 字</span>
                          </Space>
                        </div>
                      </List.Item>
                    );
                  }}
                />
              </div>

              <div
                style={{
                  border: '1px solid var(--ant-color-border-secondary, rgba(148,163,184,0.24))',
                  borderRadius: 8,
                  padding: 12,
                  maxHeight: '72vh',
                  overflowY: 'auto',
                }}
              >
                <Spin spinning={detailLoading}>
                  {selectedDetail ? (
                    <>
                      <div style={{ marginBottom: 12 }}>
                        <Typography.Text strong style={{ display: 'block', marginBottom: 4 }}>
                          {selectedDetail.title}
                        </Typography.Text>
                        <Space wrap size={[6, 6]}>
                          {selectedDetail.contentFormat === 'html' ? (
                            <Tag color="cyan">单页 HTML</Tag>
                          ) : null}
                          {selectedDetail.category ? (
                            <Tag color="blue">{selectedDetail.category}</Tag>
                          ) : null}
                          {(selectedDetail.tags || []).map((tag) => (
                            <Tag key={tag}>{tag}</Tag>
                          ))}
                          {selectedDetail.pathname ? (
                            <Tag>路径: {selectedDetail.pathname}</Tag>
                          ) : null}
                          {selectedDetail.hidden ? <Tag color="orange">隐藏</Tag> : null}
                          {selectedDetail.private ? <Tag color="red">加密</Tag> : null}
                        </Space>
                      </div>

                      {viewMode === 'diff' ? (
                        <div>
                          <div style={{ fontSize: 12, opacity: 0.75, marginBottom: 8 }}>
                            对比说明：红色 (-) 为版本 #{selectedDetail.id} 内容，绿色 (+) 为当前正文内容
                          </div>
                          <div
                            style={{
                              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                              fontSize: 12,
                              lineHeight: 1.6,
                              borderRadius: 6,
                              overflowX: 'auto',
                            }}
                          >
                            {diffLines.map((line, index) => {
                              const bg =
                                line.type === 'add'
                                  ? 'rgba(34, 197, 94, 0.14)'
                                  : line.type === 'remove'
                                    ? 'rgba(239, 68, 68, 0.14)'
                                    : 'transparent';
                              const marker =
                                line.type === 'add' ? '+' : line.type === 'remove' ? '-' : ' ';
                              return (
                                <div
                                  key={`${index}-${line.type}`}
                                  style={{
                                    display: 'flex',
                                    gap: 10,
                                    padding: '1px 8px',
                                    background: bg,
                                    whiteSpace: 'pre-wrap',
                                    wordBreak: 'break-word',
                                  }}
                                >
                                  <span style={{ minWidth: 32, opacity: 0.5, userSelect: 'none' }}>
                                    {line.beforeLine ?? ''}
                                  </span>
                                  <span style={{ minWidth: 32, opacity: 0.5, userSelect: 'none' }}>
                                    {line.afterLine ?? ''}
                                  </span>
                                  <span style={{ width: 12, fontWeight: 600, userSelect: 'none' }}>
                                    {marker}
                                  </span>
                                  <span style={{ flex: 1 }}>{line.text || ' '}</span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ) : (
                        <pre
                          style={{
                            margin: 0,
                            whiteSpace: 'pre-wrap',
                            wordBreak: 'break-word',
                            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                            fontSize: 12,
                            lineHeight: 1.6,
                          }}
                        >
                          {selectedDetail.content || ''}
                        </pre>
                      )}
                    </>
                  ) : (
                    <Empty description="请选择左侧历史版本" />
                  )}
                </Spin>
              </div>
            </div>
          )}
        </Spin>
      </Drawer>
    </>
  );
}
