import { publishDraft, scheduleDraft } from '@/services/van-blog/api';
import {
  normalizeOptionalMetaFieldForUpdate,
  validateCoverImageField,
  validateSummaryField,
} from '@/utils/articleMetaValidation';
import {
  ModalForm,
  ProFormDateTimePicker,
  ProFormDependency,
  ProFormSelect,
  ProFormText,
  ProFormTextArea,
} from '@ant-design/pro-components';
import { message, Modal } from 'antd';
import moment from 'moment';

export default function (props) {
  const { title, id, trigger, action, onFinish, draft, onBeforePublish } = props;
  const scheduledOptions = draft?.scheduledOptions || {};
  const ensureSuccess = (result, fallbackMessage) => {
    if (result?.statusCode !== 200) {
      throw new Error(result?.message || fallbackMessage || '发布草稿失败');
    }
    return result?.data;
  };
  return (
    <>
      <ModalForm
        title={`发布草稿: ${title}`}
        key={`publishModal-${id}`}
        trigger={trigger}
        width={600}
        autoFocusFirstInput
        modalProps={{ destroyOnClose: true }}
        submitTimeout={3000}
        initialValues={{
          publishMode: draft?.scheduledAt ? 'schedule' : 'now',
          scheduledAt: draft?.scheduledAt
            ? moment(draft.scheduledAt).format('YYYY-MM-DD HH:mm:ss')
            : undefined,
          private: scheduledOptions.private ?? false,
          Ctop: scheduledOptions.top,
          pathname: scheduledOptions.pathname,
          hidden: scheduledOptions.hidden ?? false,
          copyright: scheduledOptions.copyright,
          coverImage:
            scheduledOptions.coverImage !== undefined
              ? scheduledOptions.coverImage || ''
              : draft?.coverImage || '',
          summary:
            scheduledOptions.summary !== undefined
              ? scheduledOptions.summary || ''
              : draft?.summary || '',
        }}
        onFinish={async (values) => {
          if (location.hostname == 'blog-demo.mereith.com') {
            Modal.info({
              title: '演示站禁止新建文章！',
              content: '本来是可以的，但有个人在演示站首页放黄色信息，所以关了这个权限了。',
            });
            return;
          }
          const isScheduleMode = values.publishMode === 'schedule';
          try {
            if (typeof onBeforePublish === 'function') {
              const canContinue = await onBeforePublish();
              if (canContinue === false) {
                return false;
              }
            }
            const payload = {
              hidden: values.hidden,
              pathname: values.pathname,
              private: values.private,
              password: values.pc,
              top: values.Ctop,
              copyright: values.copyright,
              coverImage: normalizeOptionalMetaFieldForUpdate(values.coverImage),
              summary: normalizeOptionalMetaFieldForUpdate(values.summary),
            };
            if (isScheduleMode) {
              if (!values.scheduledAt) {
                message.error('请选择定时发布时间');
                return false;
              }
              const parsedSchedule = moment(values.scheduledAt);
              if (!parsedSchedule.isValid()) {
                message.error('定时发布时间格式无效');
                return false;
              }
              ensureSuccess(
                await scheduleDraft(id, {
                  ...payload,
                  scheduledAt: parsedSchedule.toISOString(),
                }),
                '设置定时发布失败！',
              );
              message.success('已设置定时发布！');
            } else {
              ensureSuccess(await publishDraft(id, payload), '发布草稿失败！');
              message.success('发布成功！');
            }
            if (action && action.reload) {
              action.reload();
            }
            if (onFinish) {
              onFinish({ mode: isScheduleMode ? 'schedule' : 'now' });
            }
            return true;
          } catch (error) {
            message.error(
              error?.response?.data?.message ||
                error?.message ||
                (isScheduleMode ? '设置定时发布失败！' : '发布草稿失败！'),
            );
            return false;
          }
        }}
        layout="horizontal"
        labelCol={{ span: 6 }}
        wrapperCol={{ span: 16 }}
      >
        <ProFormSelect
          width="md"
          name="publishMode"
          id="publishMode"
          label="发布方式"
          allowClear={false}
          options={[
            { label: '立即发布', value: 'now' },
            { label: '定时发布', value: 'schedule' },
          ]}
        />
        <ProFormDependency name={['publishMode']}>
          {({ publishMode }) =>
            publishMode === 'schedule' ? (
              <ProFormDateTimePicker
                width="md"
                name="scheduledAt"
                id="scheduledAt"
                label="定时发布时间"
                placeholder="请选择发布时间"
                rules={[{ required: true, message: '请选择定时发布时间' }]}
                fieldProps={{
                  showTime: true,
                  format: 'YYYY-MM-DD HH:mm:ss',
                }}
              />
            ) : null
          }
        </ProFormDependency>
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
        <ProFormText
          label="置顶优先级"
          width="md"
          id="top"
          name="Ctop"
          placeholder="留空或0表示不置顶，其余数字越大表示优先级越高"
          autocomplete="new-password"
          fieldProps={{
            autocomplete: 'new-password',
          }}
        />
        <ProFormText
          width="md"
          id="pathname"
          name="pathname"
          label="自定义路径名"
          tooltip="文章发布后的路径将为 /post/[自定义路径名]，如果未设置则使用文章 id 作为路径名"
          placeholder="留空或为空则使用 id 作为路径名"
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
        <ProFormText.Password
          label="密码"
          width="md"
          autocomplete="new-password"
          id="password"
          name="pc"
          placeholder={
            scheduledOptions?.hasPassword ? '已设置密码，留空则沿用原密码' : '请输入密码'
          }
          dependencies={['private']}
          fieldProps={{
            autocomplete: 'new-password',
          }}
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
        <ProFormText
          width="md"
          id="coverImage"
          name="coverImage"
          label="封面图"
          placeholder="可选，支持 /static/... 或 http(s)://..."
          rules={[{ validator: validateCoverImageField }]}
        />
        <ProFormTextArea
          width="md"
          id="summary"
          name="summary"
          label="自定义摘要"
          placeholder="可选，用于作品卡片与社交分享简介（不超过 500 字）"
          fieldProps={{ rows: 3, maxLength: 500, showCount: true }}
          rules={[{ validator: validateSummaryField }]}
        />
      </ModalForm>
    </>
  );
}
