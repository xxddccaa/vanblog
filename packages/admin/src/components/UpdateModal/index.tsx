import MediaGalleryModal from '@/components/MediaGalleryModal';
import {
  aiWritingAssist,
  createCategory,
  getAllCategories,
  getTags,
  updateArticle,
  updateDraft,
  updateDocument,
} from '@/services/van-blog/api';
import {
  normalizeOptionalMetaFieldForUpdate,
  validateCoverImageField,
  validateSummaryField,
} from '@/utils/articleMetaValidation';
import { BulbOutlined, PictureOutlined } from '@ant-design/icons';
import {
  ModalForm,
  ProFormDateTimePicker,
  ProFormSelect,
  ProFormText,
  ProFormTextArea,
} from '@ant-design/pro-form';
import { Button, Form, Image, message, Modal, Space } from 'antd';
import { useEffect, useState } from 'react';
import AuthorField from '../AuthorField';
const normalizeCategories = (value: any) => {
  const source = Array.isArray(value) ? value : value ? [value] : [];
  return Array.from(new Set(source.map((item) => String(item || '').trim()).filter(Boolean)));
};

const loadCategoryOptions = async () => {
  const { data: categories } = await getAllCategories();
  return (categories || []).map((e: string) => ({
    label: e,
    value: e,
  }));
};

const ensureCategoriesExist = async (categories: string[]) => {
  const { data: existingCategories } = await getAllCategories();
  const existing = new Set(existingCategories || []);
  const missing = categories.filter((category) => !existing.has(category));
  for (const category of missing) {
    const result = await createCategory({ name: category });
    if (result?.statusCode && result.statusCode !== 200) {
      throw new Error(result?.message || `创建分类 / 专栏 "${category}" 失败`);
    }
  }
};

export default function (props: {
  currObj: any;
  setLoading: any;
  onFinish: any;
  type: 'article' | 'draft' | 'about' | 'document';
}) {
  const { currObj, setLoading, type, onFinish } = props;
  const [form] = Form.useForm();
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [aiLoadingField, setAiLoadingField] = useState<string | null>(null);
  const coverImageValue = Form.useWatch('coverImage', form);

  const handleAiMetaFill = async (field: 'summary' | 'tags' | 'title_slug') => {
    setAiLoadingField(field);
    try {
      const currentTitle = String(form.getFieldValue('title') || currObj?.title || '');
      const currentContent = String(currObj?.content || '');
      const existingTags =
        field === 'tags' ? (await getTags().catch(() => ({ data: [] })))?.data || [] : undefined;
      const res = await aiWritingAssist({
        action: field,
        title: currentTitle,
        content: currentContent,
        existingTags,
      });
      if (res?.statusCode !== 200) {
        throw new Error(res?.message || 'AI 生成失败');
      }
      if (field === 'summary' && res?.data?.summary) {
        form.setFieldsValue({ summary: res.data.summary });
        message.success('已填充 AI 生成摘要');
      } else if (field === 'tags' && Array.isArray(res?.data?.tags) && res.data.tags.length) {
        const currentTags = Array.isArray(form.getFieldValue('tags'))
          ? form.getFieldValue('tags')
          : [];
        form.setFieldsValue({
          tags: Array.from(new Set([...currentTags, ...res.data.tags])),
        });
        message.success('已填充 AI 推荐标签');
      } else if (field === 'title_slug' && res?.data?.slug) {
        form.setFieldsValue({ pathname: res.data.slug });
        message.success('已填充 AI 建议路径名');
      } else {
        message.warning('AI 未返回可用建议，请先保存正文后再试');
      }
    } catch (error: any) {
      message.error(error?.message || 'AI 生成失败，请先配置 AI 标签服务');
    } finally {
      setAiLoadingField(null);
    }
  };
  const ensureSuccess = (result: any, fallbackMessage: string) => {
    if (result?.statusCode !== 200) {
      throw new Error(result?.message || fallbackMessage);
    }
    return result?.data;
  };
  const buildSubmitValues = (values: any) => {
    if (type === 'document') {
      return {
        title: values?.title,
      };
    }
    if (type === 'article') {
      const categories = normalizeCategories(values?.categories || values?.category);
      return {
        ...values,
        coverImage: normalizeOptionalMetaFieldForUpdate(values?.coverImage),
        summary: normalizeOptionalMetaFieldForUpdate(values?.summary),
        categories,
        category: categories[0],
      };
    }
    if (type === 'draft') {
      return {
        ...values,
        coverImage: normalizeOptionalMetaFieldForUpdate(values?.coverImage),
        summary: normalizeOptionalMetaFieldForUpdate(values?.summary),
      };
    }
    return values;
  };
  useEffect(() => {
    if (form && form.setFieldsValue) {
      form.setFieldsValue({
        ...currObj,
        coverImage: currObj?.coverImage ?? '',
        summary: currObj?.summary ?? '',
        categories:
          type === 'article'
            ? normalizeCategories(currObj?.categories || currObj?.category)
            : currObj?.categories,
      });
    }
  }, [currObj, form, type]);
  return (
    <ModalForm
      form={form}
      title="修改信息"
      trigger={
        <a key="button" type="link">
          修改信息
        </a>
      }
      width={600}
      autoFocusFirstInput
      submitTimeout={3000}
      initialValues={currObj || {}}
      onFinish={async (values) => {
        const submitValues = buildSubmitValues(values);
        if (location.hostname == 'blog-demo.mereith.com' && type != 'draft') {
          Modal.info({
            title: '演示站禁止修改信息！',
            content: '本来是可以的，但有个人在演示站首页放黄色信息，所以关了这个权限了。',
          });
          return;
        }
        if (!currObj || !currObj.id) {
          return false;
        }
        setLoading(true);
        try {
          if (type == 'article') {
            await ensureCategoriesExist(submitValues.categories || []);
            ensureSuccess(await updateArticle(currObj?.id, submitValues), '修改文章失败！');
            onFinish();
            message.success('修改文章成功！');
          } else if (type == 'draft') {
            ensureSuccess(await updateDraft(currObj?.id, submitValues), '修改草稿失败！');
            onFinish();
            message.success('修改草稿成功！');
          } else if (type == 'document') {
            ensureSuccess(await updateDocument(currObj?.id, submitValues), '修改文档失败！');
            onFinish();
            message.success('修改文档成功！');
          } else {
            return false;
          }
          return true;
        } catch (error: any) {
          message.error(error?.message || '修改失败！');
          return false;
        } finally {
          setLoading(false);
        }
      }}
      layout="horizontal"
      labelCol={{ span: 6 }}
      wrapperCol={{ span: 16 }}
      key="editForm"
    >
      <ProFormText
        width="md"
        required
        id="title"
        name="title"
        label={type === 'document' ? '文档标题' : '文章标题'}
        placeholder={type === 'document' ? '请输入文档标题' : '请输入标题'}
        rules={[{ required: true, message: '这是必填项' }]}
      />
      {type !== 'document' && <AuthorField />}
      {(type === 'article' || type === 'draft') && (
        <>
          <ProFormText
            width="md"
            id="coverImage"
            name="coverImage"
            label="封面图"
            placeholder="可选，支持 /static/... 或 http(s)://..."
            rules={[{ validator: validateCoverImageField }]}
            extra={
              <Space style={{ marginTop: 6 }} align="center">
                <Button
                  size="small"
                  icon={<PictureOutlined />}
                  onClick={() => setGalleryOpen(true)}
                >
                  从图片库选择
                </Button>
                {coverImageValue ? (
                  <Image
                    src={String(coverImageValue)}
                    width={48}
                    height={30}
                    style={{ objectFit: 'cover', borderRadius: 4 }}
                  />
                ) : null}
              </Space>
            }
          />
          <ProFormTextArea
            width="md"
            id="summary"
            name="summary"
            label="自定义摘要"
            placeholder="可选，用于作品卡片与社交分享简介（不超过 500 字）"
            fieldProps={{ rows: 3, maxLength: 500, showCount: true }}
            rules={[{ validator: validateSummaryField }]}
            extra={
              <Button
                size="small"
                type="link"
                icon={<BulbOutlined />}
                loading={aiLoadingField === 'summary'}
                style={{ paddingLeft: 0 }}
                onClick={() => void handleAiMetaFill('summary')}
              >
                AI 生成摘要
              </Button>
            }
          />
          <MediaGalleryModal
            open={galleryOpen}
            title="选择封面图"
            onCancel={() => setGalleryOpen(false)}
            onSelect={(selection) => {
              form.setFieldsValue({ coverImage: selection.realPath });
              setGalleryOpen(false);
            }}
          />
        </>
      )}
      {type !== 'document' && (
        <ProFormSelect
          width="md"
          name="tags"
          label="标签"
          placeholder="请选择或输入标签"
          fieldProps={{
            mode: 'tags',
            tokenSeparators: [','],
          }}
          extra={
            type === 'article' || type === 'draft' ? (
              <Button
                size="small"
                type="link"
                icon={<BulbOutlined />}
                loading={aiLoadingField === 'tags'}
                style={{ paddingLeft: 0 }}
                onClick={() => void handleAiMetaFill('tags')}
              >
                AI 推荐标签
              </Button>
            ) : undefined
          }
          request={async () => {
            const msg = await getTags();
            return msg?.data?.map((item) => ({ label: item, value: item })) || [];
          }}
        />
      )}
      {type === 'article' && (
        <ProFormSelect
          width="md"
          required
          id="categories"
          name="categories"
          label="分类 / 专栏"
          placeholder="搜索或输入分类/专栏"
          rules={[{ required: true, message: '这是必填项' }]}
          fieldProps={{
            mode: 'tags',
            showSearch: true,
            tokenSeparators: [','],
            filterOption: (input, option) =>
              String(option?.label || option?.value || '')
                .toLowerCase()
                .includes(input.toLowerCase()),
          }}
          request={loadCategoryOptions}
        />
      )}
      {type === 'draft' && (
        <ProFormSelect
          width="md"
          required
          id="category"
          name="category"
          label="分类"
          placeholder="请选择分类"
          rules={[{ required: true, message: '这是必填项' }]}
          request={loadCategoryOptions}
        />
      )}
      {type !== 'document' && (
        <ProFormDateTimePicker
          width="md"
          name="createdAt"
          id="createdAt"
          label="创建时间"
          placeholder="不填默认为此刻"
          fieldProps={{
            showTime: true,
          }}
        />
      )}
      {type == 'article' && (
        <>
          <ProFormText
            width="md"
            id="top"
            name="top"
            label="置顶优先级"
            placeholder="留空或0表示不置顶，其余数字越大表示优先级越高"
          />
          <ProFormText
            width="md"
            id="pathname"
            name="pathname"
            label="自定义路径名"
            tooltip="文章发布后的路径将为 /post/[自定义路径名]，如果未设置则使用文章 id 作为路径名"
            placeholder="留空或为空则使用 id 作为路径名"
            extra={
              <Button
                size="small"
                type="link"
                icon={<BulbOutlined />}
                loading={aiLoadingField === 'title_slug'}
                style={{ paddingLeft: 0 }}
                onClick={() => void handleAiMetaFill('title_slug')}
              >
                AI 生成路径名
              </Button>
            }
            rules={[
              {
                validator: async (_, value) => {
                  if (!value) {
                    return Promise.resolve();
                  }
                  // 检查是否为纯数字
                  if (/^\d+$/.test(value.trim())) {
                    return Promise.reject(new Error('自定义路径名不能为纯数字，避免与文章ID冲突'));
                  }
                  return Promise.resolve();
                },
              },
            ]}
          />
          <ProFormSelect
            width="md"
            name="private"
            id="private"
            label="是否加密"
            placeholder="是否加密"
            request={async () => {
              return [
                {
                  label: '否',
                  value: false,
                },
                {
                  label: '是',
                  value: true,
                },
              ];
            }}
          />
          <ProFormText.Password
            label="密码"
            width="md"
            id="password"
            name="password"
            placeholder="请输入密码"
            dependencies={['private']}
          />
          <ProFormSelect
            width="md"
            name="hidden"
            id="hidden"
            label="是否隐藏"
            placeholder="是否隐藏"
            request={async () => {
              return [
                {
                  label: '否',
                  value: false,
                },
                {
                  label: '是',
                  value: true,
                },
              ];
            }}
          />
          <ProFormText
            width="md"
            id="copyright"
            name="copyright"
            label="版权声明"
            tooltip="设置后会替换掉文章页底部默认的版权声明文字，留空则根据系统设置中的相关选项进行展示"
            placeholder="设置后会替换掉文章底部默认的版权"
          />
        </>
      )}
    </ModalForm>
  );
}
