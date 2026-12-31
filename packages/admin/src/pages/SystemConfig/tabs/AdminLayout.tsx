import HelpTip from '@/components/HelpTip';
import {
  ArrowDownOutlined,
  ArrowUpOutlined,
  EyeInvisibleOutlined,
  EyeOutlined,
  ReloadOutlined,
} from '@ant-design/icons';
import {
  Button,
  Card,
  Form,
  Input,
  Modal,
  Space,
  Table,
  Tooltip,
  Typography,
  message,
} from 'antd';
import { useCallback, useEffect, useState } from 'react';
import { history } from '@umijs/max';
import {
  getAdminLayoutConfig,
  resetAdminLayoutToDefault,
  updateAdminLayoutConfig,
} from '@/services/van-blog/api';

export default function AdminLayout() {
  const [loading, setLoading] = useState(false);
  const [menuItems, setMenuItems] = useState([]);
  const [modalVisible, setModalVisible] = useState(false);
  const [editingItem, setEditingItem] = useState(null);
  const [form] = Form.useForm();

  const fetchLayoutData = useCallback(async () => {
    const { data } = await getAdminLayoutConfig();
    if (data?.menuItems) {
      const sortedItems = [...data.menuItems].sort((a, b) => a.order - b.order);
      setMenuItems(sortedItems);
    }
  }, []);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      await fetchLayoutData();
    } catch (error) {
      message.error('获取后台布局配置失败');
    } finally {
      setLoading(false);
    }
  }, [fetchLayoutData]);

  const handleResetToDefault = () => {
    Modal.confirm({
      title: '恢复系统默认设置',
      content: (
        <div>
          <p>确定要恢复到系统默认的后台布局设置吗？</p>
          <p style={{ color: '#ff4d4f' }}>
            此操作将清除所有自定义菜单布局设置，恢复为系统默认菜单顺序与显示状态。
          </p>
        </div>
      ),
      onOk: async () => {
        try {
          setLoading(true);
          await resetAdminLayoutToDefault();
          await fetchLayoutData();
          message.success('后台菜单布局已恢复默认');
        } catch (error) {
          message.error('恢复默认菜单布局失败，请重试');
        } finally {
          setLoading(false);
        }
      },
    });
  };

  const handleSave = async () => {
    setLoading(true);
    try {
      await updateAdminLayoutConfig({ menuItems });
      message.success('后台布局已保存，刷新页面后可看到菜单结构变化');
    } catch (error) {
      message.error('保存后台布局失败');
    } finally {
      setLoading(false);
    }
  };

  const moveUp = (index) => {
    if (index <= 0) {
      return;
    }
    const newItems = [...menuItems];
    [newItems[index], newItems[index - 1]] = [newItems[index - 1], newItems[index]];
    setMenuItems(newItems.map((item, idx) => ({ ...item, order: idx })));
  };

  const moveDown = (index) => {
    if (index >= menuItems.length - 1) {
      return;
    }
    const newItems = [...menuItems];
    [newItems[index], newItems[index + 1]] = [newItems[index + 1], newItems[index]];
    setMenuItems(newItems.map((item, idx) => ({ ...item, order: idx })));
  };

  const toggleVisible = (key) => {
    setMenuItems((items) =>
      items.map((item) => (item.key === key ? { ...item, visible: !item.visible } : item)),
    );
  };

  const handleEdit = (item) => {
    setEditingItem(item);
    form.setFieldsValue({ name: item.name });
    setModalVisible(true);
  };

  const handleModalOk = async () => {
    try {
      const values = await form.validateFields();
      if (editingItem) {
        setMenuItems((items) =>
          items.map((item) =>
            item.key === editingItem.key ? { ...item, name: values.name } : item,
          ),
        );
      }
      setModalVisible(false);
      setEditingItem(null);
      form.resetFields();
    } catch (error) {}
  };

  const handleModalCancel = () => {
    setModalVisible(false);
    setEditingItem(null);
    form.resetFields();
  };

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const columns = [
    {
      title: '排序',
      dataIndex: 'order',
      align: 'center',
      render: (_, __, index) => (
        <Space>
          <span style={{ minWidth: '20px', display: 'inline-block' }}>{index + 1}</span>
          <Button
            type="text"
            size="small"
            icon={<ArrowUpOutlined />}
            onClick={() => moveUp(index)}
            disabled={index === 0}
          />
          <Button
            type="text"
            size="small"
            icon={<ArrowDownOutlined />}
            onClick={() => moveDown(index)}
            disabled={index === menuItems.length - 1}
          />
        </Space>
      ),
    },
    {
      title: '菜单名称',
      dataIndex: 'name',
      render: (text, record) => (
        <span style={{ textDecoration: !record.visible ? 'line-through' : 'none' }}>{text}</span>
      ),
    },
    {
      title: '原始名称',
      dataIndex: 'originalName',
      render: (text) => <span style={{ color: 'var(--admin-auth-text-secondary)' }}>{text}</span>,
    },
    {
      title: '图标',
      dataIndex: 'icon',
      align: 'center',
      render: (icon) => <code>{icon}</code>,
    },
    {
      title: '路径',
      dataIndex: 'path',
      render: (text) => <code style={{ fontSize: '12px' }}>{text}</code>,
    },
    {
      title: '可见性',
      dataIndex: 'visible',
      align: 'center',
      render: (visible, record) => (
        <Tooltip title={visible ? '点击隐藏' : '点击显示'}>
          <Button
            type="text"
            icon={visible ? <EyeOutlined /> : <EyeInvisibleOutlined />}
            onClick={() => toggleVisible(record.key)}
            style={{ color: visible ? '#52c41a' : '#ff4d4f' }}
          />
        </Tooltip>
      ),
    },
    {
      title: '操作',
      align: 'center',
      render: (_, record) => (
        <Button type="link" onClick={() => handleEdit(record)}>
          编辑名称
        </Button>
      ),
    },
  ];

  return (
    <div>
      <Card size="small" style={{ marginBottom: 16 }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 12,
          }}
        >
          <div>
            <Typography.Text strong>后台视觉配色与编辑器预览</Typography.Text>
            <div style={{ fontSize: 12, opacity: 0.72, marginTop: 2 }}>
              已升级为独立的后台风格引擎（含 6 套工作台预设、圆角材质、密度及编辑器三模式预览）。
            </div>
          </div>
          <Button
            type="primary"
            onClick={() => history.push('/site/setting?tab=adminStyle')}
          >
            前往「后台风格」工作台
          </Button>
        </div>
      </Card>

      <Card
        title={
          <span style={{ display: 'inline-flex', alignItems: 'center' }}>
            后台布局管理
            <HelpTip
              title="布局操作说明"
              maxWidth={400}
              content={
                <ul>
                  <li>点击上移/下移按钮可以调整菜单顺序</li>
                  <li>点击眼睛图标可以切换菜单显示/隐藏</li>
                  <li>点击“编辑名称”可以修改菜单显示名称</li>
                  <li>点击“恢复系统默认设置”只恢复菜单布局，不影响后台主题色</li>
                  <li>修改菜单布局后需要刷新页面才能看到完整菜单变化</li>
                </ul>
              }
            />
          </span>
        }
        extra={
          <Space>
            <Button onClick={fetchLayoutData} loading={loading}>
              刷新
            </Button>
            <Button type="primary" onClick={handleSave} loading={loading}>
              保存配置
            </Button>
            <Button
              type="default"
              icon={<ReloadOutlined />}
              onClick={handleResetToDefault}
              loading={loading}
            >
              恢复系统默认设置
            </Button>
          </Space>
        }
      >
        <Table
          dataSource={menuItems}
          columns={columns as any}
          rowKey="key"
          pagination={false}
          loading={loading}
          size="small"
        />
      </Card>

      <Modal
        title="编辑菜单名称"
        open={modalVisible}
        onOk={handleModalOk}
        onCancel={handleModalCancel}
        width={400}
      >
        <Form form={form} layout="vertical">
          <Form.Item
            name="name"
            label="菜单名称"
            rules={[
              { required: true, message: '请输入菜单名称' },
              { max: 10, message: '菜单名称不能超过10个字符' },
            ]}
          >
            <Input placeholder="请输入菜单名称" />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
