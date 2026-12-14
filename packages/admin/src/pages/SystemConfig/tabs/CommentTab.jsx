import HelpTip from '@/components/HelpTip';
import { CommentGeneralForm, CommentNotifyForm } from '@/components/CommentSettingForm';
import { history } from '@umijs/max';
import { Card } from 'antd';

export default function () {
  return (
    <>
      <Card
        title={
          <span style={{ display: 'inline-flex', alignItems: 'center' }}>
            评论设置
            <HelpTip
              title="评论开关位置说明"
              content="评论区总开关位于「站点配置 / 高级设置」中。"
            />
          </span>
        }
        extra={<a onClick={() => history.push('/site/comment')}>前往评论管理</a>}
      >
        <CommentGeneralForm />
      </Card>
      <Card title="通知设置" style={{ marginTop: 16 }}>
        <CommentNotifyForm />
      </Card>
    </>
  );
}
