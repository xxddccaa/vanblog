import {
  createCategory,
  deleteCategory,
  getAllCategories,
  initializeCategoriesSort,
  updateCategoriesSort,
  updateCategory,
} from '@/services/van-blog/api';
import { encodeQuerystring } from '@/services/van-blog/encode';
import {
  ArrowDownOutlined,
  ArrowUpOutlined,
  PlusOutlined,
  QuestionCircleOutlined,
} from '@ant-design/icons';
import {
  Badge,
  Button,
  Card,
  Form,
  Input,
  Modal,
  Select,
  Space,
  Table,
  Tooltip,
  message,
} from 'antd';
import { useCallback, useEffect, useRef, useState } from 'react';

const getGlobalIndex = (tableIndex, currentPage, pageSize) =>
  (currentPage - 1) * pageSize + tableIndex;

export default function CategoryTab() {
  const [dataSource, setDataSource] = useState([]);
  const [loading, setLoading] = useState(false);
  const [pagination, setPagination] = useState({ current: 1, pageSize: 20 });
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [submittingCreate, setSubmittingCreate] = useState(false);
  const [editingCategory, setEditingCategory] = useState(null);
  const creatingRef = useRef(false);
  const [createForm] = Form.useForm();
  const [editForm] = Form.useForm();

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const { data: res } = await getAllCategories(true);
      const sortedData = [...(res || [])].sort((a, b) => (a.sort || 0) - (b.sort || 0));
      const mappedData = sortedData.map((item, index) => ({
        key: item.name,
        ...item,
        sort: item.sort !== undefined ? item.sort : index,
      }));
      setDataSource(mappedData);
      return mappedData;
    } catch {
      message.error('获取分类列表失败');
      return [];
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const moveCategory = async (tableIndex, direction, currentPage = 1, pageSize = 20) => {
    const globalIndex = getGlobalIndex(tableIndex, currentPage, pageSize);
    const newDataSource = [...dataSource];
    const targetIndex = direction === 'up' ? globalIndex - 1 : globalIndex + 1;

    if (targetIndex < 0 || targetIndex >= newDataSource.length) {
      return;
    }

    [newDataSource[globalIndex], newDataSource[targetIndex]] = [
      newDataSource[targetIndex],
      newDataSource[globalIndex],
    ];

    const updatedCategories = newDataSource.map((item, idx) => ({
      name: item.name,
      sort: idx,
    }));

    try {
      const updatedDataSource = newDataSource.map((item, idx) => ({
        ...item,
        sort: idx,
      }));
      setDataSource(updatedDataSource);

      await updateCategoriesSort(updatedCategories);
      message.success('分类排序更新成功！');
    } catch {
      message.error('排序更新失败，请重试');
      fetchData();
    }
  };

  const openEditModal = (record) => {
    setEditingCategory(record);
    editForm.setFieldsValue({
      name: undefined,
      private: record.private,
      password: record.password,
    });
  };

  const closeEditModal = () => {
    setEditingCategory(null);
    editForm.resetFields();
  };

  const closeCreateModal = () => {
    setCreateModalOpen(false);
    createForm.resetFields();
  };

  const handleCreateFinish = async (values) => {
    if (creatingRef.current) {
      return;
    }

    creatingRef.current = true;
    setSubmittingCreate(true);
    try {
      await createCategory(values);
      message.success('新建分类成功！');
      closeCreateModal();
      await fetchData();
    } catch {
      message.error('新建分类失败，请重试');
    } finally {
      creatingRef.current = false;
      setSubmittingCreate(false);
    }
  };

  const handleEditFinish = (values) => {
    if (!editingCategory) {
      return;
    }

    const payload = Object.fromEntries(
      Object.entries(values).filter(([, value]) => value !== undefined),
    );
    if (Object.keys(payload).length === 0) {
      message.error('无有效信息！请至少填写一个选项！');
      return;
    }
    if (payload.private && !payload.password) {
      message.error('如若加密，请填写密码！');
      return;
    }

    const targetName = editingCategory.name;
    Modal.confirm({
      content: `确定修改分类 "${targetName}" 吗？改动将立即生效!`,
      onOk: async () => {
        await updateCategory(targetName, payload);
        message.success('提交成功');
        closeEditModal();
        await fetchData();
      },
    });
  };

  const handleInitializeSort = () => {
    Modal.confirm({
      title: '确定要初始化分类排序吗？',
      content: '这将为所有分类设置默认排序，按创建时间顺序排列。',
      onOk: async () => {
        try {
          await initializeCategoriesSort();
          message.success('初始化成功！');
          await fetchData();
        } catch {
          message.error('初始化失败，请重试');
        }
      },
    });
  };

  const columns = [
    {
      dataIndex: 'sort',
      title: '排序',
      width: 120,
      render: (_, record, index) => {
        const globalIndex = getGlobalIndex(index, pagination.current, pagination.pageSize);
        return (
          <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
            <span style={{ minWidth: '20px' }}>{record.sort}</span>
            <Button
              type="text"
              size="small"
              icon={<ArrowUpOutlined />}
              disabled={globalIndex === 0}
              onClick={() => moveCategory(index, 'up', pagination.current, pagination.pageSize)}
              title="上移"
            />
            <Button
              type="text"
              size="small"
              icon={<ArrowDownOutlined />}
              disabled={globalIndex === dataSource.length - 1}
              onClick={() => moveCategory(index, 'down', pagination.current, pagination.pageSize)}
              title="下移"
            />
          </div>
        );
      },
    },
    {
      dataIndex: 'name',
      title: '题目',
    },
    {
      title: (
        <Space size={4}>
          <span>加密</span>
          <Tooltip title="分类加密后，此分类下的所有文章都会被加密。密码以分类的密码为准。加密后，访客仍可正常访问分类并获取文章列表。">
            <QuestionCircleOutlined style={{ color: 'rgba(0, 0, 0, 0.45)', cursor: 'help' }} />
          </Tooltip>
        </Space>
      ),
      dataIndex: 'private',
      render: (isPrivate) =>
        isPrivate ? (
          <Badge status="error" text="加密" />
        ) : (
          <Badge status="success" text="未加密" />
        ),
    },
    {
      title: '操作',
      key: 'option',
      width: 200,
      render: (_, record) => (
        <Space size="middle">
          <a
            onClick={() => {
              window.open(`/category/${encodeQuerystring(record.name)}`, '_blank');
            }}
          >
            查看
          </a>
          <a onClick={() => openEditModal(record)}>修改</a>
          <a
            onClick={() => {
              Modal.confirm({
                title: `确定删除分类 "${record.name}"吗？`,
                onOk: async () => {
                  try {
                    await deleteCategory(record.name);
                    message.success('删除成功!');
                  } catch {}
                  await fetchData();
                },
              });
            }}
          >
            删除
          </a>
        </Space>
      ),
    },
  ];

  return (
    <>
      <Card>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 12,
            marginBottom: 16,
          }}
        >
          <div style={{ color: '#666', fontSize: '14px' }}>
            提示：使用上下箭头按钮可调整分类显示顺序，支持跨页面排序
          </div>
          <Space>
            <Button onClick={handleInitializeSort}>初始化排序</Button>
            <Button
              icon={<PlusOutlined />}
              type="primary"
              onClick={() => {
                createForm.resetFields();
                setCreateModalOpen(true);
              }}
            >
              新建分类
            </Button>
          </Space>
        </div>
        <Table
          rowKey="name"
          columns={columns}
          dataSource={dataSource}
          loading={loading}
          pagination={{
            defaultPageSize: 20,
            showSizeChanger: true,
            showQuickJumper: true,
            showTotal: (total, range) => `第 ${range[0]}-${range[1]} 条/总共 ${total} 条`,
            current: pagination.current,
            pageSize: pagination.pageSize,
            onChange: (current, pageSize) => {
              setPagination({ current, pageSize });
            },
          }}
        />
      </Card>

      <Modal
        title="新建分类"
        width={450}
        open={createModalOpen}
        confirmLoading={submittingCreate}
        closable={!submittingCreate}
        maskClosable={!submittingCreate}
        keyboard={!submittingCreate}
        cancelButtonProps={{ disabled: submittingCreate }}
        destroyOnHidden
        okText="确认"
        cancelText="取消"
        onOk={() => createForm.submit()}
        onCancel={() => {
          if (!creatingRef.current) {
            closeCreateModal();
          }
        }}
      >
        <Form
          form={createForm}
          layout="horizontal"
          labelCol={{ span: 6 }}
          autoComplete="off"
          onFinish={handleCreateFinish}
        >
          <Form.Item
            name="name"
            label="分类名称"
            rules={[
              { required: true, message: '这是必填项' },
              {
                validator: (_, value) => {
                  if (value !== undefined && value !== null && value.length > 0 && value.trim().length === 0) {
                    return Promise.reject(new Error('分类名称不能为空或只包含空格'));
                  }
                  return Promise.resolve();
                },
              },
            ]}
          >
            <Input autoFocus placeholder="请输入分类名称" />
          </Form.Item>
          <button type="submit" style={{ display: 'none' }} aria-hidden="true" tabIndex={-1} />
        </Form>
      </Modal>

      <Modal
        title={editingCategory ? `修改分类 "${editingCategory.name}"` : '修改分类'}
        open={Boolean(editingCategory)}
        destroyOnHidden
        okText="确认"
        cancelText="取消"
        onOk={() => editForm.submit()}
        onCancel={closeEditModal}
      >
        <Form form={editForm} layout="vertical" autoComplete="off" onFinish={handleEditFinish}>
          <Form.Item
            name="name"
            label="分类名"
            rules={[
              {
                validator: (_, value) => {
                  if (value !== undefined && value !== null && value.trim().length === 0) {
                    return Promise.reject(new Error('分类名称不能为空或只包含空格'));
                  }
                  return Promise.resolve();
                },
              },
            ]}
          >
            <Input autoFocus placeholder="请输入新的分类名称" />
          </Form.Item>
          <Form.Item name="private" label="是否加密">
            <Select
              placeholder="是否加密"
              options={[
                { label: '未加密', value: false },
                { label: '加密', value: true },
              ]}
            />
          </Form.Item>
          <Form.Item name="password" label="密码">
            <Input.Password placeholder="请输入加密密码" />
          </Form.Item>
          <button type="submit" style={{ display: 'none' }} aria-hidden="true" tabIndex={-1} />
        </Form>
      </Modal>
    </>
  );
}
