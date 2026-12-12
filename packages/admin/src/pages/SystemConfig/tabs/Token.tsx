import AdminMobileCardList from '@/components/AdminMobileCardList';
import { createApiToken, getAllApiTokens, deleteApiToken } from '@/services/van-blog/api';
import useAdminResponsive from '@/services/van-blog/useAdminResponsive';
import {
  ModalForm,
  ProFormCheckbox,
  ProFormText,
  ProTable,
} from '@ant-design/pro-components';
import type { ActionType } from '@ant-design/pro-components';
import { Alert, Button, Card, Modal, Space, Tag, Typography, message } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useRef, useState } from 'react';

const DEFAULT_API_TOKEN_SCOPES = [
  'content:read',
  'content:write',
  'media:upload',
  'comment:moderate',
];

const API_TOKEN_SCOPE_OPTIONS = [
  {
    label: '读取内容 (content:read) — 读取文章、草稿、动态、文档、分类与标签',
    value: 'content:read',
  },
  {
    label: '管理内容 (content:write) — 创建、编辑、发布与删除文章、草稿、动态与文档',
    value: 'content:write',
  },
  {
    label: '上传媒体 (media:upload) — 上传与列举图床图片',
    value: 'media:upload',
  },
  {
    label: '审核评论 (comment:moderate) — 查看、审核、回复与删除评论',
    value: 'comment:moderate',
  },
  {
    label: '元数据配置 (meta:write) — 管理分类、标签与站点/导航基础配置',
    value: 'meta:write',
  },
  {
    label: '完整管理员权限 (admin:full) — 包含备份导入、账密修改与系统设置（高危）',
    value: 'admin:full',
  },
];

const SCOPE_META: Record<string, { label: string; color: string }> = {
  'content:read': { label: '内容只读', color: 'blue' },
  'content:write': { label: '内容写入', color: 'cyan' },
  'media:upload': { label: '图片上传', color: 'green' },
  'comment:moderate': { label: '评论管理', color: 'purple' },
  'meta:write': { label: '元数据配置', color: 'gold' },
  'admin:full': { label: '完全权限', color: 'red' },
};

const renderScopeTags = (scopes?: string[]) => {
  if (!Array.isArray(scopes) || scopes.length === 0) {
    return <Tag color="orange">完全权限（旧版兼容）</Tag>;
  }
  return (
    <Space size={[4, 4]} wrap>
      {scopes.map((scope) => {
        const meta = SCOPE_META[scope];
        return (
          <Tag key={scope} color={meta?.color || 'default'}>
            {meta ? `${meta.label} (${scope})` : scope}
          </Tag>
        );
      })}
    </Space>
  );
};

const formatExpiresIn = (expiresIn?: number) => {
  if (!expiresIn || expiresIn <= 0) {
    return '-';
  }
  const days = Math.round(expiresIn / 86400);
  return days >= 1 ? `${days} 天` : `${expiresIn} 秒`;
};

const columns = [
  { dataIndex: 'name', title: '名称', ellipsis: true },
  {
    dataIndex: 'scopes',
    title: '权限范围',
    render: (_: any, record: any) => renderScopeTags(record?.scopes),
  },
  {
    dataIndex: 'expiresIn',
    title: '有效期',
    width: 100,
    render: (val: any) => formatExpiresIn(val),
  },
  {
    dataIndex: 'createdAt',
    title: '创建时间',
    width: 180,
    render: (val: any) => (val ? dayjs(val).format('YYYY-MM-DD HH:mm:ss') : '-'),
  },
  {
    title: '操作',
    width: 90,
    render: (_text: any, record: any, _idx: number, action: any) => [
      <a
        key="delete"
        onClick={() => {
          Modal.confirm({
            title: '删除确认',
            content: '删除后该 Token 将立即失效，是否确认删除？',
            onOk: async () => {
              await deleteApiToken(record._id);
              action?.reload();
              message.success('删除成功！');
            },
          });
        }}
      >
        删除
      </a>,
    ],
  },
];

export default function () {
  const { mobile } = useAdminResponsive();
  const actionRef = useRef<ActionType>();
  const [tokens, setTokens] = useState<any[]>([]);
  const [createdTokenInfo, setCreatedTokenInfo] = useState<{
    name: string;
    token: string;
    scopes: string[];
    expiresIn?: number;
  } | null>(null);

  const fetchTokens = async () => {
    const { data } = await getAllApiTokens();
    setTokens(data || []);
    return data || [];
  };

  useEffect(() => {
    if (!mobile) {
      return;
    }
    fetchTokens();
  }, [mobile]);

  const originUrl =
    typeof window !== 'undefined' ? window.location.origin : 'https://your-blog.example.com';

  return (
    <>
      <Card
        title="Token 管理"
        style={{ marginTop: 8 }}
        className="card-body-full"
        extra={
          <Space>
            <ModalForm
              title="新建 API Token"
              width={600}
              modalProps={{ destroyOnClose: true }}
              initialValues={{ scopes: DEFAULT_API_TOKEN_SCOPES }}
              trigger={<Button type="primary">新建</Button>}
              onFinish={async (vals: any) => {
                const res: any = await createApiToken(vals);
                actionRef.current?.reload();
                fetchTokens();
                if (typeof res?.data === 'string' && res.data) {
                  setCreatedTokenInfo({
                    name: String(vals?.name || '').trim(),
                    token: res.data,
                    scopes: Array.isArray(res?.scopes)
                      ? res.scopes
                      : vals?.scopes || DEFAULT_API_TOKEN_SCOPES,
                    expiresIn: res?.expiresIn,
                  });
                }
                return true;
              }}
            >
              <Alert
                type="info"
                showIcon
                style={{ marginBottom: 16 }}
                message="建议按最小权限勾选所需作用域。默认不授予完全管理员权限（admin:full），不会暴露备份、清库、改密或系统设置接口。"
              />
              <ProFormText
                label="名称"
                name="name"
                placeholder="例如：mcp-writer 或 ci-publisher"
                rules={[{ required: true, message: '请输入 Token 名称' }]}
              />
              <ProFormCheckbox.Group
                label="权限范围"
                name="scopes"
                options={API_TOKEN_SCOPE_OPTIONS}
                rules={[{ required: true, message: '请至少勾选一项权限' }]}
              />
            </ModalForm>
            <Button
              onClick={() => {
                Modal.info({
                  title: 'MCP 与 API Token 接入指南',
                  width: 600,
                  content: (
                    <div>
                      <p>
                        VanBlog 通过请求头 <code>token: &lt;YOUR_TOKEN&gt;</code>{' '}
                        鉴权（不使用 <code>Authorization: Bearer</code>）。
                      </p>
                      <p>
                        创建后会颁发 90 天有效期、按勾选作用域限制权限的 Token，服务端仅保存 SHA-256
                        哈希，明文只在创建弹窗中显示一次。
                      </p>
                      <p>可搭配仓库内置的零依赖 MCP 服务（<code>packages/mcp</code>）使用：</p>
                      <pre
                        style={{
                          padding: 10,
                          borderRadius: 6,
                          background: 'rgba(128,128,128,0.12)',
                          overflowX: 'auto',
                        }}
                      >{`VANBLOG_URL=${originUrl}
VANBLOG_TOKEN=<创建时复制的 Token>
node /path/to/vanblog/packages/mcp/bin/vanblog-mcp.mjs`}</pre>
                      <p style={{ marginBottom: 0 }}>
                        自检接口：<code>GET /api/admin/token/verify</code>
                      </p>
                    </div>
                  ),
                });
              }}
            >
              接入帮助
            </Button>
          </Space>
        }
      >
        {mobile ? (
          <div style={{ padding: 14 }}>
            <AdminMobileCardList
              items={tokens}
              rowKey="_id"
              emptyText="暂无 Token"
              renderCard={(record) => (
                <Card className="admin-mobile-record-card">
                  <div className="admin-mobile-record-title-row">
                    <div className="admin-mobile-record-title">{record.name}</div>
                    <Tag>{formatExpiresIn(record.expiresIn)}</Tag>
                  </div>
                  <div style={{ margin: '8px 0' }}>{renderScopeTags(record.scopes)}</div>
                  <div className="admin-mobile-record-copy" style={{ marginBottom: 0 }}>
                    创建时间：{record.createdAt ? dayjs(record.createdAt).format('YYYY-MM-DD HH:mm') : '-'}
                  </div>
                  <div className="admin-mobile-record-actions">
                    <Button
                      danger
                      onClick={() => {
                        Modal.confirm({
                          title: '删除确认',
                          content: '删除后该 Token 将立即失效，是否确认删除？',
                          onOk: async () => {
                            await deleteApiToken(record._id);
                            await fetchTokens();
                            message.success('删除成功！');
                          },
                        });
                      }}
                    >
                      删除
                    </Button>
                  </div>
                </Card>
              )}
            />
          </div>
        ) : (
          <ProTable
            rowKey="_id"
            columns={columns}
            dateFormatter="string"
            actionRef={actionRef}
            search={false}
            options={false}
            pagination={{
              hideOnSinglePage: true,
              simple: mobile,
            }}
            request={async () => {
              const data = await fetchTokens();
              return {
                data,
                success: true,
                total: data.length,
              };
            }}
          />
        )}
      </Card>

      <Modal
        open={Boolean(createdTokenInfo)}
        title="API Token 已生成（仅展示一次）"
        width={620}
        onOk={() => setCreatedTokenInfo(null)}
        onCancel={() => setCreatedTokenInfo(null)}
        cancelButtonProps={{ style: { display: 'none' } }}
        okText="我已复制"
      >
        {createdTokenInfo ? (
          <Space direction="vertical" style={{ width: '100%' }} size={12}>
            <Alert
              type="warning"
              showIcon
              message="服务端只存储 Token 摘要，关闭此窗口后无法再次找回明文，请立即复制保存。"
            />
            <div>
              <strong>名称：</strong>
              {createdTokenInfo.name || '-'}
            </div>
            <div>
              <strong>权限范围：</strong>
              <div style={{ marginTop: 6 }}>{renderScopeTags(createdTokenInfo.scopes)}</div>
            </div>
            <div>
              <strong>Token：</strong>
              <Typography.Paragraph
                copyable
                code
                style={{ marginTop: 6, marginBottom: 0, wordBreak: 'break-all' }}
              >
                {createdTokenInfo.token}
              </Typography.Paragraph>
            </div>
            <div>
              <strong>MCP 环境变量片段：</strong>
              <Typography.Paragraph
                copyable
                code
                style={{
                  marginTop: 6,
                  marginBottom: 0,
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-all',
                }}
              >
                {`VANBLOG_URL=${originUrl}\nVANBLOG_TOKEN=${createdTokenInfo.token}`}
              </Typography.Paragraph>
            </div>
          </Space>
        ) : null}
      </Modal>
    </>
  );
}
