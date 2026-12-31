import { computeLineDiff } from '@/components/ArticleRevisionsDrawer/diff';
import { aiWritingAssist } from '@/services/van-blog/api';
import { BulbOutlined, CheckOutlined, CopyOutlined } from '@ant-design/icons';
import {
  Alert,
  Button,
  Drawer,
  Input,
  List,
  Segmented,
  Space,
  Spin,
  Tag,
  Typography,
  message,
} from 'antd';
import { useMemo, useState } from 'react';

export type AiAssistTaskType = 'summary' | 'title_slug' | 'tags' | 'rewrite' | 'proofread';

export interface AiWritingAssistantProps {
  open: boolean;
  onClose: () => void;
  entityType: 'article' | 'draft' | 'document';
  title: string;
  content: string;
  existingTags?: string[];
  onApplyContent?: (nextContent: string) => void;
  onApplyMeta?: (patch: {
    title?: string;
    summary?: string;
    tags?: string[];
    pathname?: string;
  }) => void | Promise<void>;
}

const ACTION_OPTIONS: Array<{ label: string; value: AiAssistTaskType }> = [
  { label: '生成摘要', value: 'summary' },
  { label: '标题与路径', value: 'title_slug' },
  { label: '推荐标签', value: 'tags' },
  { label: '润色改写', value: 'rewrite' },
  { label: '错别字校对', value: 'proofread' },
];

export default function AiWritingAssistant({
  open,
  onClose,
  entityType,
  title,
  content,
  existingTags = [],
  onApplyContent,
  onApplyMeta,
}: AiWritingAssistantProps) {
  const [action, setAction] = useState<AiAssistTaskType>('summary');
  const [selection, setSelection] = useState('');
  const [instruction, setInstruction] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<Record<string, any> | null>(null);

  const isTextTask = action === 'rewrite' || action === 'proofread';
  const compareSource = isTextTask && selection.trim() ? selection.trim() : content || '';

  const diffLines = useMemo(() => {
    if (!isTextTask || !result?.text) {
      return [];
    }
    return computeLineDiff(compareSource, String(result.text || ''));
  }, [compareSource, isTextTask, result?.text]);

  const handleRun = async () => {
    setErrorMsg(null);
    setLoading(true);
    try {
      const res = await aiWritingAssist({
        action,
        title,
        content,
        selection: isTextTask && selection.trim() ? selection.trim() : undefined,
        existingTags,
        instruction: isTextTask && instruction.trim() ? instruction.trim() : undefined,
      });
      if (res?.statusCode !== 200) {
        throw new Error(res?.message || 'AI 写作助手请求失败');
      }
      setResult(res?.data || null);
    } catch (err: any) {
      const msg = err?.message || 'AI 写作助手请求失败，请先确认 AI 配置已填写';
      setErrorMsg(msg);
    } finally {
      setLoading(false);
    }
  };

  const handleCopy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      message.success('已复制到剪贴板');
    } catch {
      message.error('复制失败，请手动选中复制');
    }
  };

  const handleApplyText = () => {
    if (!result?.text || !onApplyContent) {
      return;
    }
    if (selection.trim() && content.includes(selection.trim())) {
      onApplyContent(content.replace(selection.trim(), String(result.text)));
      message.success('已替换选中片段');
      return;
    }
    onApplyContent(String(result.text));
    message.success('已应用到编辑器正文');
  };

  return (
    <Drawer
      title={
        <Space>
          <BulbOutlined />
          <span>AI 写作助手</span>
        </Space>
      }
      open={open}
      onClose={onClose}
      width="min(92vw, 680px)"
      destroyOnHidden
    >
      <Space direction="vertical" size={14} style={{ width: '100%' }}>
        <Segmented
          block
          value={action}
          options={
            entityType === 'document'
              ? ACTION_OPTIONS.filter((opt) => ['summary', 'rewrite', 'proofread'].includes(opt.value))
              : ACTION_OPTIONS
          }
          onChange={(val) => {
            setAction(val as AiAssistTaskType);
            setResult(null);
            setErrorMsg(null);
          }}
        />

        {isTextTask ? (
          <>
            <Input.TextArea
              rows={3}
              value={selection}
              onChange={(e) => setSelection(e.target.value)}
              placeholder="可选：粘贴需要局部润色/校对的段落（留空则对当前正文处理）"
            />
            <Input
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              placeholder="可选：补充要求，如“更口语化”“精简 20%”“保留专业术语”"
            />
          </>
        ) : null}

        <Button
          type="primary"
          loading={loading}
          onClick={handleRun}
          data-testid="ai-assist-run-btn"
        >
          开始生成
        </Button>

        {errorMsg ? <Alert type="error" showIcon message={errorMsg} /> : null}

        <Spin spinning={loading}>
          {result?.action === 'summary' && result.summary ? (
            <div
              style={{
                padding: 12,
                borderRadius: 8,
                border: '1px solid var(--ant-color-border-secondary, rgba(148,163,184,0.28))',
              }}
            >
              <Typography.Paragraph style={{ marginBottom: 10 }}>
                {result.summary}
              </Typography.Paragraph>
              <Space>
                {onApplyMeta && entityType !== 'document' ? (
                  <Button
                    type="primary"
                    size="small"
                    icon={<CheckOutlined />}
                    onClick={() => void onApplyMeta({ summary: result.summary })}
                  >
                    保存为自定义摘要
                  </Button>
                ) : null}
                <Button
                  size="small"
                  icon={<CopyOutlined />}
                  onClick={() => void handleCopy(result.summary)}
                >
                  复制摘要
                </Button>
              </Space>
            </div>
          ) : null}

          {result?.action === 'title_slug' ? (
            <Space direction="vertical" size={12} style={{ width: '100%' }}>
              {Array.isArray(result.titles) && result.titles.length > 0 ? (
                <List
                  size="small"
                  bordered
                  header="候选标题"
                  dataSource={result.titles as string[]}
                  renderItem={(candidate) => (
                    <List.Item
                      actions={[
                        onApplyMeta ? (
                          <Button
                            key="apply"
                            size="small"
                            type="link"
                            onClick={() => void onApplyMeta({ title: candidate })}
                          >
                            应用标题
                          </Button>
                        ) : null,
                        <Button
                          key="copy"
                          size="small"
                          type="link"
                          onClick={() => void handleCopy(candidate)}
                        >
                          复制
                        </Button>,
                      ].filter(Boolean)}
                    >
                      {candidate}
                    </List.Item>
                  )}
                />
              ) : null}
              {result.slug ? (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '10px 12px',
                    borderRadius: 8,
                    border: '1px solid var(--ant-color-border-secondary, rgba(148,163,184,0.28))',
                  }}
                >
                  <Space>
                    <Typography.Text type="secondary">建议路径名：</Typography.Text>
                    <Tag color="blue">{result.slug}</Tag>
                  </Space>
                  <Space>
                    {onApplyMeta && entityType === 'article' ? (
                      <Button
                        size="small"
                        type="primary"
                        onClick={() => void onApplyMeta({ pathname: result.slug })}
                      >
                        应用路径名
                      </Button>
                    ) : null}
                    <Button size="small" onClick={() => void handleCopy(result.slug)}>
                      复制
                    </Button>
                  </Space>
                </div>
              ) : null}
            </Space>
          ) : null}

          {result?.action === 'tags' && Array.isArray(result.tags) ? (
            <div
              style={{
                padding: 12,
                borderRadius: 8,
                border: '1px solid var(--ant-color-border-secondary, rgba(148,163,184,0.28))',
              }}
            >
              <Space wrap style={{ marginBottom: 12 }}>
                {(result.tags as string[]).map((tag) => (
                  <Tag color="blue" key={tag}>
                    {tag}
                  </Tag>
                ))}
              </Space>
              <div>
                <Space>
                  {onApplyMeta && entityType !== 'document' ? (
                    <Button
                      size="small"
                      type="primary"
                      icon={<CheckOutlined />}
                      onClick={() => void onApplyMeta({ tags: result.tags })}
                    >
                      合并应用标签
                    </Button>
                  ) : null}
                  <Button
                    size="small"
                    icon={<CopyOutlined />}
                    onClick={() => void handleCopy((result.tags as string[]).join(', '))}
                  >
                    复制标签
                  </Button>
                </Space>
              </div>
            </div>
          ) : null}

          {isTextTask && result?.text ? (
            <Space direction="vertical" size={10} style={{ width: '100%' }}>
              {Array.isArray(result.notes) && result.notes.length > 0 ? (
                <Alert
                  type="info"
                  message="修改说明"
                  description={
                    <ul style={{ margin: 0, paddingLeft: 18 }}>
                      {(result.notes as string[]).map((note, idx) => (
                        <li key={idx}>{note}</li>
                      ))}
                    </ul>
                  }
                />
              ) : null}
              <Space>
                {onApplyContent ? (
                  <Button type="primary" size="small" icon={<CheckOutlined />} onClick={handleApplyText}>
                    {selection.trim() && content.includes(selection.trim())
                      ? '替换选中片段'
                      : '应用到正文'}
                  </Button>
                ) : null}
                <Button
                  size="small"
                  icon={<CopyOutlined />}
                  onClick={() => void handleCopy(String(result.text))}
                >
                  复制结果
                </Button>
              </Space>
              <div
                style={{
                  maxHeight: 360,
                  overflowY: 'auto',
                  borderRadius: 6,
                  border: '1px solid var(--ant-color-border-secondary, rgba(148,163,184,0.28))',
                  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                  fontSize: 12,
                  lineHeight: 1.6,
                }}
              >
                {diffLines.map((line, index) => {
                  const bg =
                    line.type === 'add'
                      ? 'rgba(34, 197, 94, 0.14)'
                      : line.type === 'remove'
                        ? 'rgba(239, 68, 68, 0.14)'
                        : 'transparent';
                  const marker = line.type === 'add' ? '+' : line.type === 'remove' ? '-' : ' ';
                  return (
                    <div
                      key={`${index}-${line.type}`}
                      style={{
                        display: 'flex',
                        gap: 8,
                        padding: '1px 8px',
                        background: bg,
                        whiteSpace: 'pre-wrap',
                        wordBreak: 'break-word',
                      }}
                    >
                      <span style={{ width: 12, fontWeight: 600, userSelect: 'none' }}>
                        {marker}
                      </span>
                      <span style={{ flex: 1 }}>{line.text || ' '}</span>
                    </div>
                  );
                })}
              </div>
            </Space>
          ) : null}
        </Spin>
      </Space>
    </Drawer>
  );
}
