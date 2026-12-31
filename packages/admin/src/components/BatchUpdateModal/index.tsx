import {
  batchUpdateArticles,
  batchUpdateDrafts,
  getAllCategories,
  getTags,
} from '@/services/van-blog/api';
import { Form, Input, InputNumber, Modal, Radio, Select, Space, Typography, message } from 'antd';
import { useEffect, useState } from 'react';

export interface BatchUpdateModalProps {
  open: boolean;
  type: 'article' | 'draft';
  selectedIds: Array<string | number>;
  onCancel: () => void;
  onSuccess: () => void;
}

const TRI_STATE_OPTIONS = [
  { label: '保持不变', value: 'unchanged' },
  { label: '是', value: 'true' },
  { label: '否', value: 'false' },
];

export default function BatchUpdateModal({
  open,
  type,
  selectedIds,
  onCancel,
  onSuccess,
}: BatchUpdateModalProps) {
  const [form] = Form.useForm();
  const [submitting, setSubmitting] = useState(false);
  const [categories, setCategories] = useState<string[]>([]);
  const [tags, setTags] = useState<string[]>([]);
  const privateMode = Form.useWatch('privateState', form);

  useEffect(() => {
    if (!open) {
      return;
    }
    form.resetFields();
    form.setFieldsValue({
      tagsMode: 'add',
      hiddenState: 'unchanged',
      privateState: 'unchanged',
    });
    void Promise.all([getAllCategories(), getTags()])
      .then(([catRes, tagRes]) => {
        setCategories(Array.isArray(catRes?.data) ? catRes.data : []);
        setTags(Array.isArray(tagRes?.data) ? tagRes.data : []);
      })
      .catch(() => undefined);
  }, [form, open]);

  const handleSubmit = async () => {
    const values = await form.validateFields();
    const numericIds = selectedIds
      .map((id) => Number(id))
      .filter((id) => Number.isSafeInteger(id) && id > 0);
    if (!numericIds.length) {
      message.warning('请先选择需要批量修改的记录');
      return;
    }

    const payload: Record<string, any> = { ids: numericIds };
    if (type === 'article') {
      if (Array.isArray(values.categories) && values.categories.length > 0) {
        payload.categories = values.categories;
        payload.category = values.categories[0];
      }
      if (values.hiddenState === 'true' || values.hiddenState === 'false') {
        payload.hidden = values.hiddenState === 'true';
      }
      if (values.privateState === 'true' || values.privateState === 'false') {
        payload.private = values.privateState === 'true';
        if (values.privateState === 'true' && values.password) {
          payload.password = values.password;
        }
      }
      if (typeof values.top === 'number' && Number.isFinite(values.top)) {
        payload.top = values.top;
      }
    } else if (values.category) {
      payload.category = values.category;
    }

    if (Array.isArray(values.tags) && values.tags.length > 0) {
      payload.tags = values.tags;
      payload.tagsMode = values.tagsMode || 'add';
    } else if (values.tagsMode === 'replace' && values.clearTags) {
      payload.tags = [];
      payload.tagsMode = 'replace';
    }

    if (Object.keys(payload).length <= 1) {
      message.info('未选择任何要修改的属性');
      return;
    }

    setSubmitting(true);
    try {
      const res =
        type === 'article'
          ? await batchUpdateArticles(payload)
          : await batchUpdateDrafts(payload);
      if (res?.statusCode !== 200) {
        throw new Error(res?.message || '批量修改失败');
      }
      const updatedCount = Number(res?.data?.updatedCount || 0);
      const failed = Array.isArray(res?.data?.failed) ? res.data.failed : [];
      if (failed.length > 0) {
        message.warning(
          `已更新 ${updatedCount} 项，${failed.length} 项失败（${failed[0]?.message || '请检查配置'}）`,
        );
      } else {
        message.success(`已批量更新 ${updatedCount} 项${type === 'article' ? '文章' : '草稿'}`);
      }
      onSuccess();
    } catch (error: any) {
      message.error(error?.message || '批量修改失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      title={`批量修改属性（已选 ${selectedIds.length} 项）`}
      onCancel={onCancel}
      onOk={() => void handleSubmit()}
      confirmLoading={submitting}
      okText="应用修改"
      cancelText="取消"
      width={560}
      destroyOnHidden
    >
      <Typography.Paragraph type="secondary" style={{ marginBottom: 14 }}>
        留空或“保持不变”的字段不会被覆盖，仅修改你显式设置的字段。
      </Typography.Paragraph>
      <Form form={form} layout="vertical">
        {type === 'article' ? (
          <Form.Item name="categories" label="分类 / 专栏">
            <Select
              mode="tags"
              allowClear
              placeholder="留空则不修改"
              options={categories.map((item) => ({ label: item, value: item }))}
            />
          </Form.Item>
        ) : (
          <Form.Item name="category" label="分类">
            <Select
              allowClear
              showSearch
              placeholder="留空则不修改"
              options={categories.map((item) => ({ label: item, value: item }))}
            />
          </Form.Item>
        )}

        <Form.Item label="标签修改方式" name="tagsMode" initialValue="add">
          <Radio.Group
            options={[
              { label: '追加标签', value: 'add' },
              { label: '替换全部标签', value: 'replace' },
              { label: '移除指定标签', value: 'remove' },
            ]}
          />
        </Form.Item>

        <Form.Item name="tags" label="目标标签">
          <Select
            mode="tags"
            allowClear
            placeholder="留空则不修改标签"
            options={tags.map((item) => ({ label: item, value: item }))}
          />
        </Form.Item>

        {type === 'article' ? (
          <>
            <Space style={{ width: '100%' }} size={16}>
              <Form.Item
                name="hiddenState"
                label="隐藏状态"
                style={{ flex: 1, minWidth: 150 }}
                initialValue="unchanged"
              >
                <Select options={TRI_STATE_OPTIONS} />
              </Form.Item>
              <Form.Item
                name="privateState"
                label="加密状态"
                style={{ flex: 1, minWidth: 150 }}
                initialValue="unchanged"
              >
                <Select options={TRI_STATE_OPTIONS} />
              </Form.Item>
              <Form.Item name="top" label="置顶优先级" style={{ flex: 1, minWidth: 140 }}>
                <InputNumber
                  min={0}
                  max={9999}
                  style={{ width: '100%' }}
                  placeholder="留空不改"
                />
              </Form.Item>
            </Space>
            {privateMode === 'true' ? (
              <Form.Item
                name="password"
                label="统一访问密码"
                extra="若文章本身无密码且所属分类未加密，需设置访问密码"
              >
                <Input.Password placeholder="可选：为加密文章设置统一密码" />
              </Form.Item>
            ) : null}
          </>
        ) : null}
      </Form>
    </Modal>
  );
}
