import { CheckCircleOutlined, ExclamationCircleOutlined, SafetyCertificateOutlined } from '@ant-design/icons';
import { Button, Drawer, List, Space, Statistic, Tag, Typography } from 'antd';
import { useMemo } from 'react';

export interface PreflightIssue {
  id: string;
  level: 'warning' | 'pass';
  label: string;
  detail: string;
}

export interface PreflightReport {
  wordCount: number;
  readingMinutes: number;
  linkCount: number;
  imageCount: number;
  issues: PreflightIssue[];
  warningCount: number;
}

export function countContentWords(text: string): number {
  const cleaned = String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_~\-|]+/g, ' ');
  const cjkChars = (cleaned.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) || []).length;
  const latinWords = (
    cleaned
      .replace(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g, ' ')
      .match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g) || []
  ).length;
  return cjkChars + latinWords;
}

export function analyzePreflight(input: {
  title?: string;
  content?: string;
  contentFormat?: 'markdown' | 'html';
  summary?: string | null;
  coverImage?: string | null;
  tags?: string[];
  category?: string;
  categories?: string[];
}): PreflightReport {
  const isHtml = input.contentFormat === 'html';
  const content = String(input.content || '');
  const wordCount = isHtml ? 0 : countContentWords(content);
  const readingMinutes = isHtml ? 0 : Math.max(1, Math.ceil(wordCount / 300));
  const issues: PreflightIssue[] = [];

  const trimmedTitle = String(input.title || '').trim();
  issues.push(
    trimmedTitle
      ? { id: 'title', level: 'pass', label: '标题已填写', detail: trimmedTitle }
      : { id: 'title', level: 'warning', label: '缺少标题', detail: '请为文章设置清晰的标题' },
  );

  const categories =
    Array.isArray(input.categories) && input.categories.length > 0
      ? input.categories.filter(Boolean)
      : input.category
        ? [input.category]
        : [];
  issues.push(
    categories.length > 0
      ? { id: 'category', level: 'pass', label: '分类已设置', detail: categories.join(' / ') }
      : { id: 'category', level: 'warning', label: '未设置分类', detail: '建议至少选择一个分类或专栏' },
  );

  const tags = Array.isArray(input.tags) ? input.tags.filter(Boolean) : [];
  issues.push(
    tags.length > 0
      ? { id: 'tags', level: 'pass', label: `已添加 ${tags.length} 个标签`, detail: tags.join(', ') }
      : { id: 'tags', level: 'warning', label: '未添加标签', detail: '添加标签有助于读者检索和相关文章推荐' },
  );

  const summary = String(input.summary || '').trim();
  if (!summary) {
    issues.push({
      id: 'summary',
      level: 'warning',
      label: '未填写自定义摘要',
      detail: '填写摘要可优化卡片展示和社交分享预览',
    });
  } else if (summary.length > 500) {
    issues.push({
      id: 'summary',
      level: 'warning',
      label: '摘要超过 500 字',
      detail: `当前 ${summary.length} 字，请精简至 500 字以内`,
    });
  } else {
    issues.push({
      id: 'summary',
      level: 'pass',
      label: '自定义摘要已就绪',
      detail: `${summary.length} 字`,
    });
  }

  const coverImage = String(input.coverImage || '').trim();
  issues.push(
    coverImage
      ? { id: 'coverImage', level: 'pass', label: '封面图已设置', detail: coverImage }
      : { id: 'coverImage', level: 'warning', label: '未设置封面图', detail: '可选，建议为重点文章设置封面图' },
  );

  let linkCount = 0;
  let imageCount = 0;
  if (!isHtml) {
    // Strip fenced code blocks before auditing Markdown links and images.
    const withoutCode = content.replace(/```[\s\S]*?```/g, '');
    const brokenLinks: string[] = [];
    const linkPattern = /(!?)\[([^\]]*)\]\(([^)]*)\)/g;
    let match: RegExpExecArray | null = linkPattern.exec(withoutCode);
    while (match) {
      const isImage = match[1] === '!';
      const label = (match[2] || '').trim();
      const rawTarget = (match[3] || '').trim();
      const href = rawTarget.split(/\s+/)[0] || '';
      if (isImage) {
        imageCount += 1;
      } else {
        linkCount += 1;
      }
      if (!href) {
        brokenLinks.push(`${isImage ? '图片' : '链接'}「${label || '无文本'}」地址为空`);
      } else if (/^(?:javascript|vbscript):/i.test(href)) {
        brokenLinks.push(`${isImage ? '图片' : '链接'}「${label || href}」使用了不安全协议`);
      } else if (!/^(?:https?:\/\/|\/|#|mailto:|tel:|\.\.?\/)/i.test(href)) {
        brokenLinks.push(`${isImage ? '图片' : '链接'}「${href}」可能缺少协议或前导斜杠`);
      }
      match = linkPattern.exec(withoutCode);
    }

    if (brokenLinks.length > 0) {
      issues.push({
        id: 'links',
        level: 'warning',
        label: `发现 ${brokenLinks.length} 处可疑链接/图片`,
        detail: brokenLinks.slice(0, 5).join('；'),
      });
    } else {
      issues.push({
        id: 'links',
        level: 'pass',
        label: '链接与图片格式检查通过',
        detail: `共检测到 ${linkCount} 个链接、${imageCount} 张图片`,
      });
    }
  }

  return {
    wordCount,
    readingMinutes,
    linkCount,
    imageCount,
    issues,
    warningCount: issues.filter((item) => item.level === 'warning').length,
  };
}

export interface PrePublishPreflightDrawerProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  content?: string;
  contentFormat?: 'markdown' | 'html';
  summary?: string | null;
  coverImage?: string | null;
  tags?: string[];
  category?: string;
  categories?: string[];
  onOpenAiAssist?: () => void;
}

export default function PrePublishPreflightDrawer({
  open,
  onClose,
  onOpenAiAssist,
  ...rest
}: PrePublishPreflightDrawerProps) {
  const report = useMemo(() => analyzePreflight(rest), [
    rest.title,
    rest.content,
    rest.contentFormat,
    rest.summary,
    rest.coverImage,
    rest.tags,
    rest.category,
    rest.categories,
  ]);

  return (
    <Drawer
      title={
        <Space>
          <SafetyCertificateOutlined />
          <span>发布前检查</span>
          {report.warningCount > 0 ? (
            <Tag color="warning">{report.warningCount} 项待完善</Tag>
          ) : (
            <Tag color="success">全部通过</Tag>
          )}
        </Space>
      }
      open={open}
      onClose={onClose}
      width="min(92vw, 520px)"
      extra={
        onOpenAiAssist ? (
          <Button
            size="small"
            type="primary"
            onClick={() => {
              onClose();
              onOpenAiAssist();
            }}
          >
            打开 AI 写作助手
          </Button>
        ) : null
      }
    >
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
          gap: 12,
          marginBottom: 16,
          padding: 12,
          borderRadius: 8,
          background: 'rgba(148, 163, 184, 0.08)',
        }}
      >
        <Statistic title="字数统计" value={report.wordCount} />
        <Statistic
          title="预计阅读"
          value={rest.contentFormat === 'html' ? '-' : `${report.readingMinutes} 分钟`}
        />
        <Statistic title="图片 / 链接" value={`${report.imageCount} / ${report.linkCount}`} />
      </div>

      <List
        dataSource={report.issues}
        renderItem={(item) => (
          <List.Item>
            <List.Item.Meta
              avatar={
                item.level === 'pass' ? (
                  <CheckCircleOutlined style={{ color: '#16a34a', fontSize: 16 }} />
                ) : (
                  <ExclamationCircleOutlined style={{ color: '#d97706', fontSize: 16 }} />
                )
              }
              title={item.label}
              description={
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  {item.detail}
                </Typography.Text>
              }
            />
          </List.Item>
        )}
      />
    </Drawer>
  );
}
