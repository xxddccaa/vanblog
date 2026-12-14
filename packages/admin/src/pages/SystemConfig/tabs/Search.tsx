import HelpTip from '@/components/HelpTip';
import {
  getSearchReindexStatus,
  getSearchSetting,
  getSearchStatus,
  testSearchEmbedding,
  triggerSearchReindex,
  updateSearchSetting,
} from '@/services/van-blog/api';
import {
  Alert,
  Button,
  Card,
  Col,
  Form,
  Input,
  InputNumber,
  message,
  Progress,
  Row,
  Space,
  Spin,
  Statistic,
  Switch,
  Tag,
  Typography,
} from 'antd';
import { useCallback, useEffect, useRef, useState } from 'react';

const { Text } = Typography;

export const SEARCH_DEFAULT_MODEL = 'BAAI/bge-m3';
export const SEARCH_DEFAULT_DIMENSIONS = 1024;
export const SEARCH_DIMENSION_MIN = 64;
export const SEARCH_DIMENSION_MAX = 4000;
const REINDEX_POLL_INTERVAL_MS = 2000;

export interface AdminSearchSetting {
  semanticEnabled: boolean;
  baseUrl: string;
  apiKey: string;
  apiKeySet: boolean;
  model: string;
  dimensions: number;
}

export interface SearchChunkStats {
  pgvectorAvailable: boolean;
  vectorDimensions: number;
  totalChunks: number;
  publicChunks: number;
  adminChunks: number;
  embeddedChunks: number;
  pendingEmbeddingChunks: number;
}

export interface SearchReindexStatus {
  running: boolean;
  phase: 'idle' | 'syncing_chunks' | 'embedding_backfill' | 'completed' | 'failed';
  totalSources: number;
  processedSources: number;
  totalChunks: number;
  publicChunks: number;
  adminChunks: number;
  embeddedChunks: number;
  pendingChunks: number;
  dimensions: number;
  pgvectorAvailable: boolean;
  semanticEnabled: boolean;
  startedAt?: string;
  finishedAt?: string;
  lastError?: string;
}

export interface SearchStatusResponse {
  stats?: SearchChunkStats;
  reindex?: SearchReindexStatus;
  pgvectorAvailable?: boolean;
  vectorDimensions?: number;
  totalChunks?: number;
  publicChunks?: number;
  adminChunks?: number;
  embeddedChunks?: number;
  pendingEmbeddingChunks?: number;
}

export interface SearchEmbeddingTestResult {
  ok: boolean;
  model?: string;
  dimensions?: number;
  expectedDimensions?: number;
  dimensionMismatch?: boolean;
  latencyMs?: number;
  pgvectorAvailable?: boolean;
  message?: string;
}

interface SearchFormValues {
  semanticEnabled: boolean;
  baseUrl: string;
  apiKey: string;
  model: string;
  dimensions: number;
}

const DEFAULT_FORM_VALUES: SearchFormValues = {
  semanticEnabled: false,
  baseUrl: '',
  apiKey: '',
  model: SEARCH_DEFAULT_MODEL,
  dimensions: SEARCH_DEFAULT_DIMENSIONS,
};

const REINDEX_PHASE_LABELS: Record<SearchReindexStatus['phase'], string> = {
  idle: '空闲',
  syncing_chunks: '正在同步文本分块索引',
  embedding_backfill: '正在生成语义向量',
  completed: '索引重建完成',
  failed: '索引重建失败',
};

const getErrorMessage = (payload: any, fallback: string): string => {
  if (!payload) {
    return fallback;
  }
  if (typeof payload === 'string') {
    return payload;
  }
  if (typeof payload.message === 'string' && payload.message.trim()) {
    return payload.message;
  }
  if (Array.isArray(payload.message) && payload.message.length > 0) {
    return payload.message.join('；');
  }
  if (typeof payload.data?.message === 'string' && payload.data.message.trim()) {
    return payload.data.message;
  }
  return fallback;
};

const normalizeStatsPayload = (
  payload: SearchStatusResponse | null | undefined,
  reindex?: SearchReindexStatus | null,
): SearchChunkStats | null => {
  if (!payload && !reindex) {
    return null;
  }
  const source = payload?.stats || payload;
  const hasStats =
    source &&
    (typeof source.pgvectorAvailable === 'boolean' ||
      typeof source.totalChunks === 'number' ||
      typeof source.vectorDimensions === 'number');

  if (hasStats) {
    return {
      pgvectorAvailable: Boolean(source?.pgvectorAvailable),
      vectorDimensions: Number(source?.vectorDimensions) || SEARCH_DEFAULT_DIMENSIONS,
      totalChunks: Number(source?.totalChunks) || 0,
      publicChunks: Number(source?.publicChunks) || 0,
      adminChunks: Number(source?.adminChunks) || 0,
      embeddedChunks: Number(source?.embeddedChunks) || 0,
      pendingEmbeddingChunks: Number(source?.pendingEmbeddingChunks) || 0,
    };
  }

  if (reindex) {
    return {
      pgvectorAvailable: Boolean(reindex.pgvectorAvailable),
      vectorDimensions: Number(reindex.dimensions) || SEARCH_DEFAULT_DIMENSIONS,
      totalChunks: Number(reindex.totalChunks) || 0,
      publicChunks: Number(reindex.publicChunks) || 0,
      adminChunks: Number(reindex.adminChunks) || 0,
      embeddedChunks: Number(reindex.embeddedChunks) || 0,
      pendingEmbeddingChunks: Number(reindex.pendingChunks) || 0,
    };
  }

  return null;
};

const toFormValues = (setting?: Partial<AdminSearchSetting> | null): SearchFormValues => ({
  semanticEnabled: Boolean(setting?.semanticEnabled),
  baseUrl: String(setting?.baseUrl || ''),
  apiKey: '',
  model: String(setting?.model || SEARCH_DEFAULT_MODEL),
  dimensions: Number(setting?.dimensions) || SEARCH_DEFAULT_DIMENSIONS,
});

const computeReindexPercent = (reindex: SearchReindexStatus | null): number => {
  if (!reindex) {
    return 0;
  }
  if (reindex.phase === 'completed') {
    return 100;
  }
  if (reindex.phase === 'syncing_chunks') {
    if (reindex.totalSources > 0) {
      return Math.min(99, Math.max(0, Math.round((reindex.processedSources / reindex.totalSources) * 100)));
    }
    return 0;
  }
  if (reindex.phase === 'embedding_backfill') {
    const total = reindex.embeddedChunks + reindex.pendingChunks;
    if (total > 0) {
      return Math.min(99, Math.max(0, Math.round((reindex.embeddedChunks / total) * 100)));
    }
    return 0;
  }
  if (reindex.totalChunks > 0) {
    return Math.min(100, Math.max(0, Math.round((reindex.embeddedChunks / reindex.totalChunks) * 100)));
  }
  return 0;
};

export default function SearchTab() {
  const [form] = Form.useForm<SearchFormValues>();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [reindexing, setReindexing] = useState(false);

  const [savedSetting, setSavedSetting] = useState<AdminSearchSetting>({
    ...DEFAULT_FORM_VALUES,
    apiKeySet: false,
  });
  const [clearApiKey, setClearApiKey] = useState(false);
  const [stats, setStats] = useState<SearchChunkStats | null>(null);
  const [reindexStatus, setReindexStatus] = useState<SearchReindexStatus | null>(null);
  const [testResult, setTestResult] = useState<SearchEmbeddingTestResult | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const pollTimerRef = useRef<number | null>(null);
  const semanticEnabledWatched = Boolean(Form.useWatch('semanticEnabled', form));
  const dimensionsWatched = Form.useWatch('dimensions', form);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const refreshStatus = useCallback(async () => {
    try {
      const res: any = await getSearchStatus();
      if (!mountedRef.current) {
        return null;
      }
      if (res?.statusCode === 200 && res?.data) {
        const nextReindex = res.data.reindex || null;
        setReindexStatus(nextReindex);
        setStats(normalizeStatsPayload(res.data, nextReindex));
        return nextReindex;
      }
    } catch {
      // Keep existing status visible when background refresh fails transiently.
    }
    return null;
  }, []);

  const startPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      return;
    }

    const poll = async () => {
      try {
        const res: any = await getSearchReindexStatus();
        if (!mountedRef.current) {
          return;
        }
        if (res?.statusCode !== 200 || !res?.data) {
          stopPolling();
          return;
        }

        const nextReindex: SearchReindexStatus = res.data;
        setReindexStatus(nextReindex);
        setStats((prev) => ({
          pgvectorAvailable: Boolean(nextReindex.pgvectorAvailable),
          vectorDimensions: Number(nextReindex.dimensions) || prev?.vectorDimensions || SEARCH_DEFAULT_DIMENSIONS,
          totalChunks: Number(nextReindex.totalChunks) || 0,
          publicChunks: Number(nextReindex.publicChunks) || 0,
          adminChunks: Number(nextReindex.adminChunks) || 0,
          embeddedChunks: Number(nextReindex.embeddedChunks) || 0,
          pendingEmbeddingChunks: Number(nextReindex.pendingChunks) || 0,
        }));

        if (!nextReindex.running) {
          stopPolling();
          await refreshStatus();
          if (nextReindex.phase === 'completed') {
            message.success('搜索索引重建完成');
          } else if (nextReindex.phase === 'failed') {
            message.error(nextReindex.lastError || '搜索索引重建失败');
          }
        }
      } catch {
        stopPolling();
      }
    };

    pollTimerRef.current = window.setInterval(() => {
      void poll();
    }, REINDEX_POLL_INTERVAL_MS);
  }, [refreshStatus, stopPolling]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [settingRes, statusRes]: any[] = await Promise.all([
        getSearchSetting(),
        getSearchStatus(),
      ]);
      if (!mountedRef.current) {
        return;
      }

      if (settingRes?.statusCode === 200 && settingRes?.data) {
        const nextSetting: AdminSearchSetting = {
          semanticEnabled: Boolean(settingRes.data.semanticEnabled),
          baseUrl: String(settingRes.data.baseUrl || ''),
          apiKey: '',
          apiKeySet: Boolean(settingRes.data.apiKeySet),
          model: String(settingRes.data.model || SEARCH_DEFAULT_MODEL),
          dimensions: Number(settingRes.data.dimensions) || SEARCH_DEFAULT_DIMENSIONS,
        };
        setSavedSetting(nextSetting);
        setClearApiKey(false);
        form.setFieldsValue(toFormValues(nextSetting));
      } else {
        setLoadError(getErrorMessage(settingRes, '加载搜索配置失败'));
        form.setFieldsValue(DEFAULT_FORM_VALUES);
      }

      if (statusRes?.statusCode === 200 && statusRes?.data) {
        const nextReindex = statusRes.data.reindex || null;
        setReindexStatus(nextReindex);
        setStats(normalizeStatsPayload(statusRes.data, nextReindex));
        if (nextReindex?.running) {
          startPolling();
        }
      } else if (statusRes && statusRes.statusCode !== 200) {
        setLoadError((prev) => prev || getErrorMessage(statusRes, '加载搜索索引状态失败'));
      }
    } catch (err) {
      if (mountedRef.current) {
        setLoadError(getErrorMessage(err, '加载搜索设置失败'));
      }
    } finally {
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  }, [form, startPolling]);

  useEffect(() => {
    mountedRef.current = true;
    void loadData();
    return () => {
      mountedRef.current = false;
      stopPolling();
    };
  }, [loadData, stopPolling]);

  const buildEmbeddingPayload = (values: SearchFormValues, forSave: boolean) => {
    const trimmedBaseUrl = String(values.baseUrl || '').trim();
    const trimmedModel = String(values.model || '').trim() || SEARCH_DEFAULT_MODEL;
    const trimmedApiKey = String(values.apiKey || '').trim();
    const dimensions = Number(values.dimensions) || SEARCH_DEFAULT_DIMENSIONS;

    const payload: Record<string, any> = {
      baseUrl: trimmedBaseUrl,
      model: trimmedModel,
      dimensions,
    };

    if (forSave) {
      payload.semanticEnabled = Boolean(values.semanticEnabled);
    }

    if (clearApiKey) {
      if (forSave) {
        payload.apiKey = null;
      }
    } else if (trimmedApiKey) {
      payload.apiKey = trimmedApiKey;
    }

    return payload;
  };

  const handleSave = async () => {
    let values: SearchFormValues;
    try {
      values = await form.validateFields();
    } catch {
      return;
    }

    const semanticEnabled = Boolean(values.semanticEnabled);
    const hasEffectiveKey = !clearApiKey && (Boolean(String(values.apiKey || '').trim()) || savedSetting.apiKeySet);
    if (semanticEnabled && !hasEffectiveKey) {
      message.error('启用语义向量混合搜索时必须提供 API Key');
      return;
    }

    setSaving(true);
    try {
      const payload = buildEmbeddingPayload(values, true);
      const res: any = await updateSearchSetting(payload);
      if (res?.statusCode === 200 && res?.data) {
        const nextSetting: AdminSearchSetting = {
          semanticEnabled: Boolean(res.data.semanticEnabled),
          baseUrl: String(res.data.baseUrl || ''),
          apiKey: '',
          apiKeySet: Boolean(res.data.apiKeySet),
          model: String(res.data.model || SEARCH_DEFAULT_MODEL),
          dimensions: Number(res.data.dimensions) || SEARCH_DEFAULT_DIMENSIONS,
        };
        setSavedSetting(nextSetting);
        setClearApiKey(false);
        form.setFieldsValue(toFormValues(nextSetting));
        message.success('搜索配置已保存');
        const nextReindex = await refreshStatus();
        if (nextReindex?.running) {
          startPolling();
        }
      } else {
        message.error(getErrorMessage(res, '保存搜索配置失败'));
      }
    } catch (err) {
      message.error(getErrorMessage(err, '保存搜索配置失败'));
    } finally {
      if (mountedRef.current) {
        setSaving(false);
      }
    }
  };

  const handleTestEmbedding = async () => {
    let values: SearchFormValues;
    try {
      values = await form.validateFields(['baseUrl', 'model', 'dimensions', 'apiKey']);
    } catch {
      return;
    }

    const rawValues = { ...form.getFieldsValue(true), ...values } as SearchFormValues;
    const trimmedBaseUrl = String(rawValues.baseUrl || '').trim();
    if (!trimmedBaseUrl) {
      message.error('请先填写 Embedding 接口 Base URL');
      return;
    }

    const hasEffectiveKey =
      !clearApiKey && (Boolean(String(rawValues.apiKey || '').trim()) || savedSetting.apiKeySet);
    if (!hasEffectiveKey) {
      message.error('请先输入 API Key 或使用已保存的密钥');
      return;
    }

    setTesting(true);
    setTestResult(null);
    try {
      const payload = buildEmbeddingPayload(rawValues, false);
      const res: any = await testSearchEmbedding(payload);
      if (res?.statusCode === 200 && res?.data) {
        setTestResult(res.data);
      } else {
        setTestResult({
          ok: false,
          dimensionMismatch: false,
          message: getErrorMessage(res, '连通性测试失败'),
        });
      }
    } catch (err) {
      setTestResult({
        ok: false,
        dimensionMismatch: false,
        message: getErrorMessage(err, '连通性测试失败'),
      });
    } finally {
      if (mountedRef.current) {
        setTesting(false);
      }
    }
  };

  const handleTriggerReindex = async (body: {
    backfillEmbeddings?: boolean;
    onlyMissingEmbeddings?: boolean;
  }) => {
    setReindexing(true);
    try {
      const res: any = await triggerSearchReindex(body);
      if (res?.statusCode === 200 && res?.data) {
        const nextReindex: SearchReindexStatus = res.data;
        setReindexStatus(nextReindex);
        setStats((prev) => ({
          pgvectorAvailable: Boolean(nextReindex.pgvectorAvailable),
          vectorDimensions: Number(nextReindex.dimensions) || prev?.vectorDimensions || SEARCH_DEFAULT_DIMENSIONS,
          totalChunks: Number(nextReindex.totalChunks) || 0,
          publicChunks: Number(nextReindex.publicChunks) || 0,
          adminChunks: Number(nextReindex.adminChunks) || 0,
          embeddedChunks: Number(nextReindex.embeddedChunks) || 0,
          pendingEmbeddingChunks: Number(nextReindex.pendingChunks) || 0,
        }));
        if (nextReindex.running) {
          message.success('已启动搜索索引重建任务');
          startPolling();
        } else {
          await refreshStatus();
          message.success('搜索索引已完成同步');
        }
      } else {
        message.error(getErrorMessage(res, '触发索引重建失败'));
      }
    } catch (err) {
      message.error(getErrorMessage(err, '触发索引重建失败'));
    } finally {
      if (mountedRef.current) {
        setReindexing(false);
      }
    }
  };

  if (loading) {
    return (
      <div style={{ padding: '24px 0', textAlign: 'center' }}>
        <Spin />
      </div>
    );
  }

  const pgvectorAvailable = Boolean(stats?.pgvectorAvailable);
  const isReindexRunning = Boolean(reindexStatus?.running);
  const dimensionsChanged =
    typeof dimensionsWatched === 'number' && dimensionsWatched !== savedSetting.dimensions;
  const reindexPercent = computeReindexPercent(reindexStatus);

  const apiKeyPlaceholder = clearApiKey
    ? '保存后将清空已保存的密钥'
    : savedSetting.apiKeySet
      ? '已保存密钥，留空保持不变'
      : '请输入 Embedding API Key';

  const apiKeyExtra = clearApiKey ? (
    <Space size={8}>
      <Text type="warning">保存配置后将清空已保存的 API Key</Text>
      <a
        onClick={() => {
          setClearApiKey(false);
        }}
      >
        撤销清空
      </a>
    </Space>
  ) : savedSetting.apiKeySet ? (
    <Button
      type="link"
      size="small"
      style={{ paddingInline: 0 }}
      onClick={() => {
        setClearApiKey(true);
        form.setFieldsValue({ apiKey: '' });
      }}
    >
      清空已保存密钥
    </Button>
  ) : null;

  return (
    <Space direction="vertical" size={16} style={{ display: 'flex' }}>
      {loadError ? (
        <Alert type="error" showIcon message="加载异常" description={loadError} />
      ) : null}

      <Card
        title={
          <span style={{ display: 'inline-flex', alignItems: 'center' }}>
            搜索索引状态
            <HelpTip
              title="搜索索引机制说明"
              maxWidth={440}
              content={
                <div>
                  <p>PostgreSQL 内置中文预分词全文索引开箱即用，不依赖外部 Embedding 接口。</p>
                  <p>
                    当数据库已启用 pgvector 且配置了 Embedding 模型时，系统会自动开启关键词 + 语义向量 RRF 混合检索。
                  </p>
                </div>
              }
            />
          </span>
        }
        extra={
          pgvectorAvailable ? (
            <Tag color="success">已启用 pgvector</Tag>
          ) : (
            <Tag color="warning">未检测到 pgvector</Tag>
          )
        }
      >
        {!pgvectorAvailable ? (
          <Alert
            type="warning"
            showIcon
            style={{ marginBottom: 16 }}
            message="未检测到 pgvector，当前仅使用中文预分词关键词索引"
            description="关键词检索与中文分词仍然可用；如需启用语义向量混合搜索，请在 PostgreSQL 实例中安装并启用 pgvector 扩展。"
          />
        ) : null}

        <Row gutter={[16, 16]}>
          <Col xs={12} sm={8} md={4}>
            <Statistic title="向量维度" value={stats?.vectorDimensions ?? savedSetting.dimensions} />
          </Col>
          <Col xs={12} sm={8} md={4}>
            <Statistic title="总分块数" value={stats?.totalChunks ?? 0} />
          </Col>
          <Col xs={12} sm={8} md={4}>
            <Statistic title="公开分块" value={stats?.publicChunks ?? 0} />
          </Col>
          <Col xs={12} sm={8} md={4}>
            <Statistic title="后台分块" value={stats?.adminChunks ?? 0} />
          </Col>
          <Col xs={12} sm={8} md={4}>
            <Statistic title="已向量化" value={stats?.embeddedChunks ?? 0} />
          </Col>
          <Col xs={12} sm={8} md={4}>
            <Statistic title="待补算向量" value={stats?.pendingEmbeddingChunks ?? 0} />
          </Col>
        </Row>

        {isReindexRunning && reindexStatus ? (
          <div style={{ marginTop: 16 }} data-testid="search-reindex-progress">
            <Space style={{ marginBottom: 4 }} wrap>
              <Text strong>{REINDEX_PHASE_LABELS[reindexStatus.phase] || '正在重建索引'}</Text>
              <Text type="secondary">
                来源进度：{reindexStatus.processedSources} / {reindexStatus.totalSources}
              </Text>
              <Text type="secondary">
                已向量化：{reindexStatus.embeddedChunks} / 待处理：{reindexStatus.pendingChunks}
              </Text>
            </Space>
            <Progress percent={reindexPercent} status="active" />
          </div>
        ) : null}

        {!isReindexRunning && reindexStatus?.phase === 'failed' && reindexStatus.lastError ? (
          <Alert
            type="error"
            showIcon
            style={{ marginTop: 16 }}
            message="上次索引重建失败"
            description={reindexStatus.lastError}
          />
        ) : null}

        <Space wrap style={{ marginTop: 16 }}>
          <Button
            type="primary"
            loading={reindexing}
            disabled={isReindexRunning}
            onClick={() => handleTriggerReindex({ backfillEmbeddings: true })}
          >
            重建全站索引
          </Button>
          <Button
            loading={reindexing}
            disabled={isReindexRunning || !savedSetting.semanticEnabled || !pgvectorAvailable}
            onClick={() => handleTriggerReindex({ onlyMissingEmbeddings: true })}
          >
            仅补算缺失向量
          </Button>
        </Space>
      </Card>

      <Card
        title={
          <span style={{ display: 'inline-flex', alignItems: 'center' }}>
            语义向量混合搜索配置
            <HelpTip
              title="Embedding 配置说明"
              maxWidth={440}
              content={
                <div>
                  <p>支持任意 OpenAI 兼容的 /embeddings 接口（例如 SiliconFlow、OpenAI 等）。</p>
                  <p>即使关闭语义向量或接口不可用，中文预分词关键词搜索仍可正常工作。</p>
                </div>
              }
            />
          </span>
        }
      >
        <Form
          form={form}
          layout="vertical"
          initialValues={DEFAULT_FORM_VALUES}
        >
          <Form.Item
            name="semanticEnabled"
            label="启用语义向量混合搜索"
            valuePropName="checked"
            extra="关闭时仍默认启用中文预分词关键词索引，无需额外配置即可全文搜索。"
          >
            <Switch />
          </Form.Item>

          <Form.Item
            name="baseUrl"
            label="Embedding 接口 Base URL"
            extra="系统会自动在末尾拼接 /embeddings，请填写到版本路径（例如 https://api.siliconflow.cn/v1）。"
            rules={[
              ({ getFieldValue }) => ({
                validator: async (_rule, value) => {
                  const trimmed = String(value || '').trim();
                  if (getFieldValue('semanticEnabled') && !trimmed) {
                    throw new Error('启用语义向量混合搜索时请填写 Base URL');
                  }
                  if (trimmed && !/^https?:\/\/.+/i.test(trimmed)) {
                    throw new Error('请输入以 http:// 或 https:// 开头的有效地址');
                  }
                },
              }),
            ]}
          >
            <Input placeholder="https://api.siliconflow.cn/v1" />
          </Form.Item>

          <Form.Item
            name="apiKey"
            label="API Key"
            extra={apiKeyExtra}
          >
            <Input.Password
              autoComplete="new-password"
              disabled={clearApiKey}
              placeholder={apiKeyPlaceholder}
            />
          </Form.Item>

          <Row gutter={16}>
            <Col xs={24} md={14}>
              <Form.Item
                name="model"
                label="模型名称"
                rules={[
                  ({ getFieldValue }) => ({
                    validator: async (_rule, value) => {
                      if (getFieldValue('semanticEnabled') && !String(value || '').trim()) {
                        throw new Error('请输入 Embedding 模型名称');
                      }
                    },
                  }),
                ]}
              >
                <Input placeholder={SEARCH_DEFAULT_MODEL} />
              </Form.Item>
            </Col>
            <Col xs={24} md={10}>
              <Form.Item
                name="dimensions"
                label="向量维度"
                extra="修改维度会清空已有向量并自动触发向量重建。"
                rules={[
                  { required: true, message: '请输入向量维度' },
                  {
                    type: 'number',
                    min: SEARCH_DIMENSION_MIN,
                    max: SEARCH_DIMENSION_MAX,
                    message: `维度需在 ${SEARCH_DIMENSION_MIN} 到 ${SEARCH_DIMENSION_MAX} 之间`,
                  },
                ]}
              >
                <InputNumber
                  min={SEARCH_DIMENSION_MIN}
                  max={SEARCH_DIMENSION_MAX}
                  precision={0}
                  style={{ width: '100%' }}
                />
              </Form.Item>
            </Col>
          </Row>

          {dimensionsChanged ? (
            <Alert
              type="warning"
              showIcon
              style={{ marginBottom: 16 }}
              message={`检测到向量维度已从 ${savedSetting.dimensions} 调整为 ${dimensionsWatched}，保存后将清空旧向量并重新构建向量索引。`}
            />
          ) : null}

          {semanticEnabledWatched && !pgvectorAvailable ? (
            <Alert
              type="info"
              showIcon
              style={{ marginBottom: 16 }}
              message="当前数据库尚未检测到 pgvector 扩展，保存配置后前台仍将自动降级为关键词检索，待 pgvector 就绪后生效。"
            />
          ) : null}

          {testResult ? (
            <Alert
              type={testResult.ok ? 'success' : 'error'}
              showIcon
              style={{ marginBottom: 16 }}
              message={
                testResult.ok
                  ? `连通性测试成功（耗时 ${testResult.latencyMs ?? 0} ms）`
                  : testResult.dimensionMismatch
                    ? '向量维度不匹配'
                    : '连通性测试失败'
              }
              description={
                <div>
                  {testResult.message ? <div>{testResult.message}</div> : null}
                  {typeof testResult.dimensions === 'number' ||
                  typeof testResult.expectedDimensions === 'number' ? (
                    <div>
                      接口返回维度：{testResult.dimensions ?? '-'}，当前配置维度：
                      {testResult.expectedDimensions ?? '-'}
                      {typeof testResult.latencyMs === 'number'
                        ? `，响应耗时：${testResult.latencyMs} ms`
                        : ''}
                    </div>
                  ) : null}
                </div>
              }
            />
          ) : null}

          <Space wrap>
            <Button loading={testing} onClick={handleTestEmbedding}>
              测试连通性
            </Button>
            <Button type="primary" loading={saving} onClick={handleSave}>
              保存配置
            </Button>
          </Space>
        </Form>
      </Card>
    </Space>
  );
}
