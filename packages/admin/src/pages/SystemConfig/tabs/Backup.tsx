import HelpTip from '@/components/HelpTip';
import { exportAll, clearAllData, getBackupImportStatus } from '@/services/van-blog/api';
import {
  Alert,
  Button,
  Card,
  Divider,
  Modal,
  Progress,
  Space,
  Spin,
  Typography,
  Upload,
  message,
} from 'antd';
import dayjs from 'dayjs';
import { useEffect, useRef, useState } from 'react';
import {
  DeleteOutlined,
  DownloadOutlined,
  ExclamationCircleOutlined,
  UploadOutlined,
} from '@ant-design/icons';

const { Text } = Typography;

export default function BackupTab() {
  const [loading, setLoading] = useState(false);
  const [uploadLoading, setUploadLoading] = useState(false);
  const [clearLoading, setClearLoading] = useState(false);
  const [importProgressVisible, setImportProgressVisible] = useState(false);
  const [importProgress, setImportProgress] = useState(null);
  const pollTimerRef = useRef(null);
  const pollSeqRef = useRef(0);
  const mountedRef = useRef(true);

  const stopPolling = () => {
    pollSeqRef.current += 1;
    if (pollTimerRef.current !== null) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  const startPolling = (jobId) => {
    stopPolling();
    const pollSeq = pollSeqRef.current;
    const isActivePoll = () => mountedRef.current && pollSeqRef.current === pollSeq;
    setImportProgressVisible(true);
    const MAX_CONSECUTIVE_POLL_ERRORS = 3;
    const POLL_RETRY_BACKOFF_MS = 1500;
    let consecutiveErrors = 0;

    const poll = async () => {
      if (!isActivePoll()) {
        return;
      }
      try {
        const result = await getBackupImportStatus(jobId);
        if (!isActivePoll()) {
          return;
        }
        if (result?.statusCode !== 200 || !result?.data) {
          throw new Error(result?.message || '无法获取导入进度');
        }
        consecutiveErrors = 0;

        const job = result.data;
        setImportProgress(job);

        if (job.status === 'completed') {
          stopPolling();
          setUploadLoading(false);
          setImportProgressVisible(false);
          Modal.success({
            title: '导入成功！',
            content: (
              <div>
                <p>站点数据已经恢复完成。</p>
                {job.result?.skippedNotes?.length > 0 && (
                  <Alert
                    type="info"
                    showIcon
                    style={{ margin: '12px 0' }}
                    message={job.result.skippedNotes.join('；')}
                  />
                )}
                {job.result?.importResults && (
                  <div style={{ marginTop: 16 }}>
                    <Text strong>导入统计：</Text>
                    <ul style={{ marginTop: 8 }}>
                      {Object.entries(job.result.importResults).map(([key, value]) =>
                        Number(value) > 0 ? (
                          <li key={key}>
                            {key}: {String(value)} 条
                          </li>
                        ) : null,
                      )}
                    </ul>
                  </div>
                )}
              </div>
            ),
            onOk: () => {
              setTimeout(() => window.location.reload(), 1000);
            },
          });
          return;
        }

        if (job.status === 'failed') {
          stopPolling();
          setUploadLoading(false);
          setImportProgressVisible(false);
          Modal.error({
            title: '导入失败',
            content: job.error || job.message || '导入任务执行失败，请查看后端日志后重试。',
          });
          return;
        }

        // Chain the next poll only after the current request settles to avoid overlapping calls.
        pollTimerRef.current = window.setTimeout(() => {
          void poll();
        }, 1500);
      } catch (error) {
        if (!isActivePoll()) {
          return;
        }
        consecutiveErrors += 1;
        if (consecutiveErrors <= MAX_CONSECUTIVE_POLL_ERRORS) {
          pollTimerRef.current = window.setTimeout(() => {
            void poll();
          }, POLL_RETRY_BACKOFF_MS * consecutiveErrors);
          return;
        }
        stopPolling();
        setUploadLoading(false);
        setImportProgressVisible(false);
        message.error(error?.message || '获取导入进度失败');
      }
    };

    void poll();
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopPolling();
    };
  }, []);

  const handleOutPut = async () => {
    setLoading(true);
    let url;
    let scheduledRevoke = false;
    try {
      const data = await exportAll();
      url = URL.createObjectURL(data);
      const link = document.createElement('a');
      link.href = url;
      link.download = `vanblog-backup-${dayjs().format('YYYY-MM-DD-HHmmss')}.json`;
      link.click();
      // Delay revocation so the browser finishes initiating large backup downloads.
      window.setTimeout(() => {
        URL.revokeObjectURL(url);
      }, 1000);
      scheduledRevoke = true;
      message.success('备份文件导出成功！');
    } catch (error) {
      if (url && !scheduledRevoke) {
        URL.revokeObjectURL(url);
      }
      message.error('导出失败：' + (error?.message || '未知错误'));
    }
    setLoading(false);
  };

  const handleClearAll = () => {
    Modal.confirm({
      title: '危险操作确认',
      icon: <ExclamationCircleOutlined style={{ color: '#ff4d4f' }} />,
      content: (
        <div>
          <Alert
            type="error"
            showIcon
            message="此操作将不可逆转！"
            description="这将清空所有博客数据，包括文章、草稿、动态、分类、导航、自定义页面等所有内容，且无法恢复！"
            style={{ margin: '16px 0' }}
          />
          <p>
            <Text strong>请确认您要执行以下操作：</Text>
          </p>
          <ul>
            <li>删除所有文章和草稿</li>
            <li>删除所有动态/时刻</li>
            <li>删除所有思维导图</li>
            <li>删除所有分类和标签</li>
            <li>删除所有自定义页面</li>
            <li>删除所有私密文档库和文档</li>
            <li>删除所有导航工具和分类</li>
            <li>删除所有流水线配置</li>
            <li>清空访问统计数据</li>
            <li>重置网站为初始状态</li>
          </ul>
          <Alert
            type="warning"
            message="建议在执行此操作前先导出备份！"
            style={{ marginTop: 16 }}
          />
        </div>
      ),
      width: 520,
      okText: '我确认要清空所有数据',
      okType: 'danger',
      cancelText: '取消',
      onOk: () => {
        Modal.confirm({
          title: '最后确认',
          icon: <ExclamationCircleOutlined style={{ color: '#ff4d4f' }} />,
          content: (
            <div>
              <Text strong style={{ color: '#ff4d4f', fontSize: 16 }}>
                请再次确认：您真的要清空所有博客数据吗？
              </Text>
              <p style={{ marginTop: 16 }}>
                此操作执行后，您的博客将回到初始安装状态，所有内容都将丢失！
              </p>
            </div>
          ),
          okText: '是的，我要清空所有数据',
          okType: 'danger',
          cancelText: '我再想想',
          onOk: async () => {
            setClearLoading(true);
            try {
              const result = await clearAllData();
              if (result.statusCode === 200) {
                Modal.success({
                  title: '清空成功！',
                  content: (
                    <div>
                      <p>所有数据已清空，博客已重置为初始状态。</p>
                      {result.clearResults && (
                        <div style={{ marginTop: 16 }}>
                          <Text strong>清空统计：</Text>
                          <ul style={{ marginTop: 8 }}>
                            {Object.entries(result.clearResults).map(([key, value]) =>
                              Number(value) > 0 ? (
                                <li key={key}>
                                  {key}: {String(value)} 条
                                </li>
                              ) : null,
                            )}
                          </ul>
                        </div>
                      )}
                      <p style={{ marginTop: 16, color: '#1890ff' }}>页面将在3秒后自动刷新...</p>
                    </div>
                  ),
                  onOk: () => {
                    setTimeout(() => window.location.reload(), 1000);
                  },
                });
              } else {
                message.error(`清空失败: ${result?.message || '未知错误'}`);
              }
            } catch (error) {
              message.error('清空失败：' + (error?.message || '网络错误'));
            }
            setClearLoading(false);
          },
        });
      },
    });
  };

  const exportDataTypes = [
    {
      name: '文章数据 (articles)',
      desc: '所有已发布的文章：标题、内容、标签、分类、置顶、隐私设置、浏览量等完整信息',
    },
    {
      name: '草稿数据 (drafts)',
      desc: '所有草稿：标题、内容、标签、分类等，用于恢复未发布的文章',
    },
    { name: '动态数据 (moments)', desc: '所有动态/时刻：内容、发布时间、删除状态等' },
    { name: '分类管理 (categories)', desc: '文章分类列表：分类名称、隐私设置、密码保护等' },
    { name: '标签数据 (tags)', desc: '所有文章标签：自动从文章中提取和同步' },
    { name: '自定义页面 (customPages)', desc: '自定义HTML页面：路径、内容、模板等' },
    { name: '导航管理 (navTools/navCategories)', desc: '导航页面的工具链接、分类、图标等配置' },
    { name: '图标数据 (icons)', desc: '自定义上传的图标文件记录和使用信息' },
    {
      name: '静态文件记录 (static)',
      desc: '图床文件索引：文件路径、元数据、签名等（不含实际文件）',
    },
    { name: '流水线配置 (pipelines)', desc: '自动化脚本：触发条件、执行代码、配置参数' },
    { name: '访问统计 (viewer/visit)', desc: '网站访问记录：每日访客数、页面浏览量统计' },
    {
      name: '网站元数据 (meta)',
      desc: '关于页面、菜单、链接、社交账号、打赏、站点信息等完整元数据',
    },
    { name: '用户与协作者 (users)', desc: '管理员账号、协作者账号、密码哈希、权限相关字段' },
    {
      name: '系统设置 (setting/settings)',
      desc: '完整设置集合：图床、登录、菜单、ISR、音乐、自动备份、后台布局等',
    },
    { name: '定制化设置 (layoutSetting)', desc: '自定义CSS、JavaScript、HTML代码' },
    { name: 'AI标签配置 (aiTaggingConfig)', desc: 'AI自动打标：API密钥、模型参数、对话模板等' },
    {
      name: '私密文档库 (documents)',
      desc: '所有私密文档库和文档：文档库、文档、内容、层级关系等',
    },
    { name: '脑图数据 (mindMaps)', desc: '脑图标题、内容、描述、浏览量等完整记录' },
  ];

  const importDataTypes = [
    {
      name: '内容数据',
      desc: '文章、草稿、动态：按备份内容整站恢复，导入前会先清空当前内容数据',
    },
    { name: '分类和标签', desc: '按备份完整恢复，导入完成后会自动重建标签统计' },
    { name: '导航配置', desc: '导航工具和分类会按备份完整恢复' },
    { name: '自定义页面和流水线', desc: '按备份完整恢复当前页面和脚本配置' },
    { name: '静态文件记录', desc: '静态文件索引会按备份恢复（不包含真实文件）' },
    { name: '定制化设置', desc: '自定义布局、CSS、JS、后台布局等会按备份覆盖恢复' },
    { name: 'AI标签配置', desc: '按备份覆盖恢复当前 AI 配置参数' },
    { name: '私密文档库', desc: '文档库、文档内容、层级关系按备份原样恢复' },
    { name: '脑图数据', desc: '思维导图数据按备份原样恢复' },
    {
      name: '登录信息保护',
      tone: 'warning',
      desc: '导入时只保留当前管理员的登录名和密码；站点信息、动态、文档、脑图等其余站点数据都按备份恢复',
    },
    {
      name: '访问统计默认跳过',
      tone: 'muted',
      desc: '不会导入 viewer/visit 这类按日期和页面路径累计的历史访问记录，因为数据量大、恢复意义低，还会显著拖慢导入速度',
    },
  ];

  const backupSummaryContent = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <p>
        <strong>完整迁移：</strong>导出的 JSON 面向整站迁移，包含用户、站点信息、完整设置、脑图等数据库内容，同时附带兼容字段。
      </p>
      <p>
        <strong>整站恢复：</strong>导入时如果目标站点已有内容，会先清空现有数据后覆盖恢复；上传成功后转入后台异步执行并实时展示进度。
      </p>
      <p>
        <strong>登录保护：</strong>导入仅保留当前管理员账号的登录名和密码，其余站点设置与内容随备份恢复。
      </p>
      <p>
        <strong>图片文件：</strong>备份仅包含图片索引记录，不含实际图片文件；本地图床请在“图床设置”中单独导出。
      </p>
      <p>
        <strong>原样恢复与统计跳过：</strong>动态、私密文档、思维导图会尽量保持原始结构和 ID 关系；默认跳过 viewer/visit 历史访问统计以加快导入。
      </p>
    </div>
  );

  const renderDataTypeList = (items) => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {items.map((item) => (
        <div key={item.name}>
          <Text
            strong
            type={item.tone === 'warning' ? 'warning' : item.tone === 'muted' ? 'secondary' : undefined}
          >
            {item.name}
          </Text>
          <div>
            <Text type="secondary" style={{ fontSize: 12 }}>
              {item.desc}
            </Text>
          </div>
        </div>
      ))}
    </div>
  );

  const clearWarningContent = (
    <div>
      <p>
        <strong>清空所有数据</strong> 将永久删除文章、草稿、动态、思维导图、分类、导航、私密文档等全部内容，操作不可撤销。
      </p>
      <p>主要适用场景：</p>
      <ul>
        <li>重置博客到初始状态</li>
        <li>测试环境数据清理</li>
        <li>迁移前的数据清空</li>
      </ul>
      <p>执行前请务必先导出 JSON 备份。</p>
    </div>
  );

  return (
    <Card
      title={
        <span style={{ display: 'inline-flex', alignItems: 'center' }}>
          数据备份与恢复
          <HelpTip title="备份与恢复说明" maxWidth={460} content={backupSummaryContent} />
        </span>
      }
    >
      <Spin spinning={loading || uploadLoading || clearLoading}>
        <Space size="middle" wrap>
          <Upload
            showUploadList={false}
            name="file"
            accept=".json"
            action="/api/admin/backup/import"
            headers={{
              token: (() => window.localStorage.getItem('token') || 'null')(),
            }}
            beforeUpload={(file) => {
              if (!file.name.endsWith('.json')) {
                message.error('请选择正确的备份文件（.json格式）');
                return Upload.LIST_IGNORE;
              }
              if (location.hostname == 'blog-demo.mereith.com') {
                Modal.info({
                  title: '演示站禁止修改此项！',
                  content: '演示站已禁用站点数据导入功能。',
                });
                return Upload.LIST_IGNORE;
              }
              return new Promise((resolve) => {
                Modal.confirm({
                  title: '确认导入站点备份？',
                  content: `即将导入备份文件「${file.name}」，该操作会覆盖当前站点的文章、评论、配置等全部数据库记录（系统会先创建恢复前快照）。确认继续吗？`,
                  okText: '确认导入并覆盖',
                  okType: 'danger',
                  cancelText: '取消',
                  onOk: () => {
                    setUploadLoading(true);
                    setImportProgress(null);
                    resolve(true);
                  },
                  onCancel: () => {
                    resolve(Upload.LIST_IGNORE);
                  },
                });
              });
            }}
            onChange={(info) => {
              if (info.file.status === 'done') {
                const response = info.file.response;
                if (response?.statusCode === 202 && response?.data?.jobId) {
                  startPolling(response.data.jobId);
                } else if (response?.statusCode === 200) {
                  setUploadLoading(false);
                  message.success('导入完成');
                } else {
                  setUploadLoading(false);
                  message.error(`导入失败: ${response?.message || '未知错误'}`);
                }
              } else if (info.file.status === 'error') {
                setUploadLoading(false);
                message.error(`${info.file.name} 上传失败！请检查文件格式和网络连接。`);
              }
            }}
          >
            <Button icon={<UploadOutlined />} size="large" loading={uploadLoading}>
              导入站点 JSON
            </Button>
          </Upload>

          <Button
            type="primary"
            icon={<DownloadOutlined />}
            size="large"
            onClick={handleOutPut}
            loading={loading}
          >
            导出站点 JSON
          </Button>

          <Button
            danger
            icon={<DeleteOutlined />}
            size="large"
            onClick={handleClearAll}
            loading={clearLoading}
          >
            清空所有数据
          </Button>
        </Space>
      </Spin>

      <Divider style={{ margin: '20px 0 14px' }} />

      <Space size={24} wrap>
        <Text type="secondary" style={{ display: 'inline-flex', alignItems: 'center' }}>
          {`导出数据范围（${exportDataTypes.length} 项）`}
          <HelpTip
            title="导出数据范围"
            maxWidth={480}
            content={renderDataTypeList(exportDataTypes)}
          />
        </Text>
        <Text type="secondary" style={{ display: 'inline-flex', alignItems: 'center' }}>
          {`导入处理策略（${importDataTypes.length} 项）`}
          <HelpTip
            title="导入处理策略"
            maxWidth={480}
            content={renderDataTypeList(importDataTypes)}
          />
        </Text>
        <Text type="secondary" style={{ display: 'inline-flex', alignItems: 'center' }}>
          清空数据须知
          <HelpTip title="危险操作须知" maxWidth={420} content={clearWarningContent} />
        </Text>
      </Space>

      <Modal
        title="正在后台恢复备份"
        open={importProgressVisible}
        footer={null}
        closable={false}
        maskClosable={false}
      >
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 16 }}
          message="已默认跳过 viewer/visit 访问统计导入，只恢复真正有迁移价值的站点内容。"
        />
        <Progress
          percent={importProgress?.progress || 0}
          status={importProgress?.status === 'failed' ? 'exception' : 'active'}
        />
        <div style={{ marginTop: 12 }}>
          <Text strong>当前阶段：</Text>{' '}
          <Text>{importProgress?.currentStageLabel || importProgress?.message || '等待开始...'}</Text>
        </div>
        {importProgress?.currentStageDetail && (
          <div style={{ marginTop: 8 }}>
            <Text type="secondary">{importProgress.currentStageDetail}</Text>
          </div>
        )}
        {Array.isArray(importProgress?.stages) && importProgress.stages.length > 0 && (
          <div style={{ marginTop: 16, maxHeight: 260, overflowY: 'auto' }}>
            {importProgress.stages.map((stage) => {
              const total = stage.total || 1;
              const completed =
                stage.status === 'skipped' ? total : Math.min(stage.completed || 0, total);
              const percent = Math.round((completed / total) * 100);
              return (
                <div key={stage.key} style={{ marginBottom: 10 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                    <Text>{stage.label}</Text>
                    <Text type="secondary">
                      {stage.status === 'skipped' ? '已跳过' : `${completed}/${total}`}
                    </Text>
                  </div>
                  <Progress
                    percent={percent}
                    size="small"
                    status={stage.status === 'completed' ? 'success' : 'active'}
                    showInfo={false}
                  />
                </div>
              );
            })}
          </div>
        )}
      </Modal>
    </Card>
  );
}
