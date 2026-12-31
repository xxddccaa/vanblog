import ArticleRevisionsDrawer from '@/components/ArticleRevisionsDrawer';
import CategorySearchSelect from '@/components/CategorySearchSelect';
import ColumnsToolBar from '@/components/ColumnsToolBar';
import PublishDraftModal from '@/components/PublishDraftModal';
import UpdateModal from '@/components/UpdateModal';
import { genActiveObj } from '@/services/van-blog/activeColTools';
import { deleteDraft, getDraftById, getTags, scheduleDraft } from '@/services/van-blog/api';
import { downloadContentRecord } from '@/services/van-blog/batch';
import { message, Modal, Space, Tag } from 'antd';
import { SwapOutlined } from '@ant-design/icons';
import { history } from '@umijs/max';
import dayjs from 'dayjs';

export const getColumns = (handleConvertToDocument) => [
  {
    dataIndex: 'id',
    valueType: 'number',
    title: 'ID',
    width: 40,
    search: false,
  },
  {
    title: '标题',
    dataIndex: 'title',
    copyable: true,
    ellipsis: false,
    width: 500,
    tip: '标题完整显示',
    render: (text) => (
      <div
        style={{
          display: '-webkit-box',
          WebkitLineClamp: 10,
          WebkitBoxOrient: 'vertical',
          overflow: 'hidden',
          wordBreak: 'break-word',
          lineHeight: '1.5'
        }}
      >
        {text}
      </div>
    ),
    formItemProps: {
      rules: [
        {
          required: true,
          message: '此项为必填项',
        },
      ],
    },
  },
  {
    title: '分类',
    dataIndex: 'category',
    width: 100,
    renderFormItem: () => <CategorySearchSelect />,
  },
  {
    title: '标签',
    dataIndex: 'tags',
    search: true,
    fieldProps: { showSearch: true, placeholder: '请搜索或选择' },
    valueType: 'select',
    width: 160,
    renderFormItem: (_, { defaultRender }) => {
      return defaultRender(_);
    },
    request: async () => {
      const { data: tags } = await getTags();
      const data = tags.map((each) => ({
        label: each,
        value: each,
      }));
      return data;
    },
    render: (val, record) => {
      if (!record?.tags?.length) {
        return '-';
      } else {
        return (
          <div
            style={{
              display: '-webkit-box',
              WebkitLineClamp: 10,
              WebkitBoxOrient: 'vertical',
              overflow: 'hidden',
              wordBreak: 'break-word',
              lineHeight: '1.5'
            }}
          >
            {record?.tags?.map((each) => (
              <Tag style={{ marginBottom: 4 }} key={`tag-${each}`}>
                {each}
              </Tag>
            ))}
          </div>
        );
      }
    },
  },
  {
    title: '创建时间',
    key: 'showTime',
    dataIndex: 'createdAt',
    valueType: 'dateTime',
    sorter: true,
    hideInSearch: true,
    width: 180,
  },
  {
    title: '创建时间',
    dataIndex: 'createdAt',
    valueType: 'dateRange',
    hideInTable: true,
    search: {
      transform: (value) => {
        return {
          startTime: value[0],
          endTime: value[1],
        };
      },
    },
  },
  {
    title: '格式',
    dataIndex: 'contentFormat',
    valueType: 'select',
    hideInTable: true,
    valueEnum: {
      markdown: { text: 'Markdown' },
      html: { text: '单页 HTML' },
    },
  },
  {
    title: '定时状态',
    dataIndex: 'scheduled',
    valueType: 'select',
    hideInTable: true,
    valueEnum: {
      true: { text: '已设定时' },
      false: { text: '未定时' },
    },
  },
  {
    title: '定时发布',
    dataIndex: 'scheduledAt',
    key: 'scheduledAt',
    hideInSearch: true,
    width: 190,
    render: (_, record) => {
      if (record?.scheduleError) {
        return (
          <Space direction="vertical" size={2}>
            {record?.scheduledAt ? (
              <Tag color="warning">{dayjs(record.scheduledAt).format('YYYY-MM-DD HH:mm')}</Tag>
            ) : null}
            <Tag color="error" title={record.scheduleError}>
              定时失败
            </Tag>
          </Space>
        );
      }
      if (record?.scheduledAt) {
        return (
          <Tag color="processing">{dayjs(record.scheduledAt).format('YYYY-MM-DD HH:mm')}</Tag>
        );
      }
      return '-';
    },
  },
  {
    title: '操作',
    valueType: 'option',
    key: 'option',
    width: 140,
    render: (text, record, _, action) => {
      return (
        <ColumnsToolBar
          outs={[
            <a
              key={'editable' + record.id}
              onClick={() => {
                history.push(`/editor?type=draft&id=${record.id}`);
              }}
            >
              编辑
            </a>,
            <PublishDraftModal
              key="publishRecord1213"
              title={record.title}
              id={record.id}
              draft={record}
              action={action}
              trigger={<a key="publishRecord123">发布</a>}
            />,
          ]}
          nodes={[
            <UpdateModal
              key={'updateDraft' + record.id}
              currObj={record}
              setLoading={() => {}}
              type="draft"
              onFinish={() => {
                action?.reload();
              }}
            />,
            <ArticleRevisionsDrawer
              key={'draftRevisions' + record.id}
              entityType="draft"
              entityId={record.id}
              entityTitle={record.title}
              trigger={<a>历史版本</a>}
              onRestored={() => {
                action?.reload();
              }}
            />,
            ...(record?.scheduledAt
              ? [
                  <a
                    key={'cancelSchedule' + record.id}
                    onClick={() => {
                      Modal.confirm({
                        title: `确定取消 "${record.title}" 的定时发布吗？`,
                        onOk: async () => {
                          const res = await scheduleDraft(record.id, { scheduledAt: null });
                          if (res?.statusCode !== 200) {
                            message.error(res?.message || '取消定时发布失败！');
                            return;
                          }
                          message.success('已取消定时发布！');
                          action?.reload();
                        },
                      });
                    }}
                  >
                    取消定时
                  </a>,
                ]
              : []),
            <a
              key={'convertToDocument' + record.id}
              onClick={() => {
                handleConvertToDocument(record);
              }}
            >
              <SwapOutlined /> 转为文档
            </a>,
            <a
              key={'exportDraft' + record.id}
              onClick={async () => {
                const { data: obj } = await getDraftById(record.id);
                downloadContentRecord(obj, record.title);
              }}
            >
              导出
            </a>,
            <a
              key={'deleteDraft' + record.id}
              onClick={() => {
                Modal.confirm({
                  title: `确定删除草稿 "${record.title}" 吗？`,
                  onOk: async () => {
                    await deleteDraft(record.id);
                    message.success('删除成功!');
                    action?.reload();
                  },
                });
              }}
            >
              删除
            </a>,
          ]}
        ></ColumnsToolBar>
      );
    },
  },
];

// 为了保持向后兼容，导出默认的columns
export const columns = getColumns(() => {
  console.warn('handleConvertToDocument function not provided');
});

export const draftKeys = [
  'category',
  'id',
  'option',
  'scheduledAt',
  'showTime',
  'tags',
  'title',
];
export const draftKeysSmall = ['category', 'id', 'option', 'title'];

export const draftKeysObj = genActiveObj(draftKeys, draftKeys);
export const draftKeysObjSmall = genActiveObj(draftKeysSmall, draftKeys);
