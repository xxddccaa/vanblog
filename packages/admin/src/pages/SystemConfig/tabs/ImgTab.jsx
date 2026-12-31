import HelpTip from '@/components/HelpTip';
import StaticForm from '@/components/StaticForm';
import WatchMarkForm from '@/components/WaterMarkForm';
import { getAdminApiErrorMessage, isAdminApiSuccess } from '@/services/request';
import { downloadImgExport, exportAllImgs, scanImgsOfArticles } from '@/services/van-blog/api';
import { Button, Card, message, Modal, Space, Table, Typography } from 'antd';
import { useState } from 'react';

export default function () {
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  return (
    <>
      <Card title="图床功能设置">
        <WatchMarkForm />
      </Card>
      <Card title="存储策略设置" style={{ marginTop: 16 }}>
        <StaticForm />
      </Card>
      <Card title="高级操作" style={{ marginTop: 16 }}>
        <Space direction="vertical" size="middle">
          <div style={{ display: 'inline-flex', alignItems: 'center' }}>
            <Button
              onClick={async () => {
                setLoading(true);
                try {
                  const res = await scanImgsOfArticles();
                  if (!isAdminApiSuccess(res)) {
                    message.error(getAdminApiErrorMessage(res, '扫描文章图片失败！'));
                    setLoading(false);
                    return;
                  }
                  const { data } = res;
                  message.success(`扫描成功！共 ${data?.total || 0} 项`);
                  setLoading(false);
                  const { errorLinks } = data;
                  if (errorLinks && errorLinks.length) {
                    Modal.info({
                      title: '失效链接：',
                      content: (
                        <Table
                          pagination={{
                            hideOnSinglePage: true,
                          }}
                          rowKey={'link'}
                          dataSource={errorLinks}
                          size="small"
                          columns={[
                            {
                              title: '文章 ID',
                              dataIndex: 'artcileId',
                              key: 'artcileId',
                            },
                            { title: '标题', dataIndex: 'title', key: 'title' },
                            {
                              title: '链接',
                              dataIndex: 'link',
                              key: 'link',
                              render: (val) => {
                                return (
                                  <Typography.Text
                                    copyable={val.length > 20}
                                    style={{
                                      wordBreak: 'break-all',
                                      wordWrap: 'break-word',
                                    }}
                                  >
                                    {val}
                                  </Typography.Text>
                                );
                              },
                            },
                          ]}
                        />
                      ),
                    });
                  }
                } catch (err) {
                  message.error(err instanceof Error ? err.message : '扫描文章图片失败！');
                  setLoading(false);
                }
              }}
              type="primary"
              loading={loading}
            >
              扫描现有文章图片到图床
            </Button>
            <HelpTip
              title="扫描文章图片说明"
              content="扫描文章图片会把文章内的所有图片记录扫描到数据库中，以便在图床页面查看（仅支持外链）。"
            />
          </div>
          <div style={{ display: 'inline-flex', alignItems: 'center' }}>
            <Button
              loading={exporting}
              type="primary"
              onClick={async () => {
                setExporting(true);
                try {
                  const res = await exportAllImgs();
                  if (!isAdminApiSuccess(res) || !res?.data?.fileName) {
                    message.error(getAdminApiErrorMessage(res, '导出图床压缩包失败！'));
                    return;
                  }
                  const { data } = res;
                  // The archive is served only to authenticated admins, so fetch it with
                  // the session token instead of linking to a public URL.
                  const blob = await downloadImgExport(data.fileName);
                  const url = URL.createObjectURL(blob);
                  const link = document.createElement('a');
                  link.href = url;
                  link.download = data.fileName;
                  link.click();
                  setTimeout(() => URL.revokeObjectURL(url), 0);
                } catch (err) {
                  message.error(err instanceof Error ? err.message : '导出图床压缩包失败！');
                } finally {
                  setExporting(false);
                }
              }}
            >
              导出全部本地图床内容（压缩包）
            </Button>
            <HelpTip
              title="导出本地图床说明"
              content="导出全部图片会把本地图床的全部文件打包成一个 zip 压缩包并在完成后弹出下载窗口。"
            />
          </div>
        </Space>
      </Card>
    </>
  );
}
