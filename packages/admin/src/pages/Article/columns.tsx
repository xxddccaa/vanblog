import CategorySearchSelect from '@/components/CategorySearchSelect';
import ArticleRevisionsDrawer from '@/components/ArticleRevisionsDrawer';
import ColumnsToolBar from '@/components/ColumnsToolBar';
import UpdateModal from '@/components/UpdateModal';
import { deleteArticle, getAdminSeries, getArticleById, getTags } from '@/services/van-blog/api';
import { downloadContentRecord } from '@/services/van-blog/batch';
import { getPathname } from '@/services/van-blog/getPathname';
import { message, Modal, Space, Tag } from 'antd';
import { history } from '@umijs/max';
import { genActiveObj } from '../../services/van-blog/activeColTools';
const getRecordCategories = (record) => {
  const source = Array.isArray(record?.categories) && record.categories.length
    ? record.categories
    : record?.category
      ? [record.category]
      : [];
  return Array.from(new Set(source.map((item) => String(item || '').trim()).filter(Boolean)));
};

export const columns = [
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
    width: 500,
    copyable: true,
    ellipsis: false,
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
    render: (_, record) => {
      const categories = getRecordCategories(record);
      if (!categories.length) {
        return '-';
      }
      return (
        <Space wrap size={[0, 4]}>
          {categories.map((category: any) => (
            <Tag color="blue" key={`${record.id}-${String(category)}`}>
              {String(category)}
            </Tag>
          ))}
        </Space>
      );
    },
  },
  {
    title: '标签',
    dataIndex: 'tags',
    valueType: 'select',
    fieldProps: { showSearch: true, placeholder: '请搜索或选择' },
    width: 160,
    search: true,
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
    title: '置顶',
    key: 'top',
    dataIndex: 'top',
    valueType: 'number',
    sorter: true,
    width: 60,
    onHeaderCell: () => ({ style: { whiteSpace: 'nowrap' } }),
    hideInSearch: true,
  },
  {
    title: '浏览量',
    key: 'viewer',
    dataIndex: 'viewer',
    valueType: 'number',
    sorter: true,
    width: 76,
    onHeaderCell: () => ({ style: { whiteSpace: 'nowrap' } }),
    hideInSearch: true,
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
    title: '隐藏状态',
    dataIndex: 'hidden',
    valueType: 'select',
    hideInTable: true,
    valueEnum: {
      false: { text: '仅公开' },
      true: { text: '仅隐藏' },
    },
  },
  {
    title: '加密状态',
    dataIndex: 'private',
    valueType: 'select',
    hideInTable: true,
    valueEnum: {
      false: { text: '未加密' },
      true: { text: '已加密' },
    },
  },
  {
    title: '置顶状态',
    dataIndex: 'hasTop',
    valueType: 'select',
    hideInTable: true,
    valueEnum: {
      true: { text: '已置顶' },
      false: { text: '未置顶' },
    },
  },
  {
    title: '所属系列',
    dataIndex: 'seriesId',
    valueType: 'select',
    hideInTable: true,
    fieldProps: { showSearch: true, placeholder: '按系列筛选' },
    request: async () => {
      try {
        const res = await getAdminSeries({ page: 1, pageSize: 100 });
        const list = res?.data?.items || res?.data?.series || res?.data || [];
        return Array.isArray(list)
          ? list.map((item) => ({ label: item.title || item.slug, value: String(item.id) }))
          : [];
      } catch {
        return [];
      }
    },
  },
  {
    title: '操作',
    valueType: 'option',
    key: 'option',
    width: 120,
    render: (text, record, _, action) => {
      return (
        <Space>
          <ColumnsToolBar
            outs={[
              <a
                key={'editable' + record.id}
                onClick={() => {
                  history.push(
                    `/editor?type=${record?.about ? 'about' : 'article'}&id=${record.id}`,
                  );
                }}
              >
                编辑
              </a>,
              <a
                href={`/post/${getPathname(record)}`}
                onClick={(ev) => {
                  if (record?.hidden) {
                    Modal.confirm({
                      title: '此文章为隐藏文章！',
                      content: (
                        <div>
                          <p>
                            隐藏文章在未开启通过 URL 访问的情况下（默认关闭），会出现 404 页面！
                          </p>
                          <p>
                            您可以在{' '}
                            <a
                              onClick={() => {
                                history.push('/site/setting?siteInfoTab=layout');
                              }}
                            >
                              布局配置
                            </a>{' '}
                            中修改此项。
                          </p>
                        </div>
                      ),
                      onOk: () => {
                        window.open(`/post/${getPathname(record)}`, '_blank');
                        return true;
                      },
                      okText: '仍然访问',
                      cancelText: '返回',
                    });
                    ev.preventDefault();
                  }
                }}
                target="_blank"
                rel="noopener noreferrer"
                key={'view' + record.id}
              >
                查看
              </a>,
            ]}
            nodes={[
              <UpdateModal
                currObj={record}
                setLoading={() => {}}
                type="article"
                onFinish={() => {
                  action?.reload();
                }}
              />,
              <ArticleRevisionsDrawer
                key={'revisions' + record.id}
                articleId={record.id}
                articleTitle={record.title}
                trigger={<a>历史版本</a>}
                onRestored={() => {
                  action?.reload();
                }}
              />,
              <a
                key={'exportArticle' + record.id}
                onClick={async () => {
                  const { data: obj } = await getArticleById(record.id);
                  downloadContentRecord(obj, record.title);
                }}
              >
                导出
              </a>,
              <a
                key={'exportPdf' + record.id}
                onClick={async () => {
                  const { exportArticlePdf } = await import('@/components/ArticleExport');
                  exportArticlePdf(record.id);
                }}
              >
                导出 PDF
              </a>,
              <a
                key={'deleteArticle' + record.id}
                onClick={() => {
                  Modal.confirm({
                    title: `确定删除 "${record.title}"吗？`,
                    onOk: async () => {
                      if (location.hostname == 'blog-demo.mereith.com') {
                        if ([28, 29].includes(record.id)) {
                          message.warning('演示站禁止删除此文章！');
                          return false;
                        }
                      }
                      await deleteArticle(record.id);
                      message.success('删除成功!');
                      action?.reload();
                    },
                  });
                }}
              >
                删除
              </a>,
            ]}
          />
        </Space>
      );
    },
  },
];
export const articleKeys = [
  'category',
  'id',
  'option',
  'showTime',
  'tags',
  'title',
  'top',
  'viewer',
];
export const articleKeysSmall = ['category', 'id', 'option', 'title'];
export const articleObjAll = genActiveObj(articleKeys, articleKeys);
export const articleObjSmall = genActiveObj(articleKeysSmall, articleKeys);
