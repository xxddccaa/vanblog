import AuthThemeSync from '@/components/AuthThemeSync';
import { restore } from '@/services/van-blog/api';
import { encryptPwd } from '@/services/van-blog/encryptPwd';
import { Alert, Button, Card, Form, Input, Space, message } from 'antd';
import { history } from '@umijs/max';
import { useState } from 'react';
import { getAdminAssetPath } from '@/utils/getAssetPath';
import styles from './index.less';

export default function Restore() {
  const [form] = Form.useForm();
  const [submitting, setSubmitting] = useState(false);

  return (
    <div
      className={styles.container}
      style={
        {
          '--restore-background-image': `url('${getAdminAssetPath('background.svg')}')`,
        } as React.CSSProperties
      }
    >
      <AuthThemeSync />
      <Card title="忘记密码" className={styles.card}>
        <Alert
          type="info"
          style={{ marginBottom: 12 }}
          message={
            <p style={{ marginBottom: 0 }}>
              VanBlog
              会在每次启动时在日志中打印随机的恢复密钥，同时也会将其写入到您挂载的日志目录中的
              restore.key 文件中。
            </p>
          }
        />
        <Form
          form={form}
          layout="vertical"
          autoComplete="off"
          onFinish={async (values) => {
            setSubmitting(true);
            try {
              const name = String(values.name || '');
              const password = String(values.password || '');
              await restore({
                ...values,
                name,
                password: encryptPwd(name, password),
              });
              message.success('重置成功！恢复密钥将重新生成！');
              history.push('/user/login');
            } finally {
              setSubmitting(false);
            }
          }}
        >
          <Form.Item
            name="key"
            label="请输入恢复密钥"
            rules={[{ required: true, message: '请输入恢复密钥' }]}
          >
            <Input.Password />
          </Form.Item>
          <Form.Item
            name="name"
            label="请输入新用户名"
            rules={[{ required: true, message: '请输入新用户名' }]}
          >
            <Input />
          </Form.Item>
          <Form.Item
            name="password"
            label="请输入新密码"
            rules={[{ required: true, message: '请输入新密码' }]}
          >
            <Input.Password />
          </Form.Item>
          <Form.Item style={{ marginBottom: 0 }}>
            <Space>
              <Button type="primary" htmlType="submit" loading={submitting}>
                提交
              </Button>
              <Button htmlType="button" onClick={() => form.resetFields()}>
                重置
              </Button>
            </Space>
          </Form.Item>
        </Form>
      </Card>
    </div>
  );
}
