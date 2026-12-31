import UploadBtn from '@/components/UploadBtn';
import { getImgs } from '@/services/van-blog/api';
import {
  getImgLink,
  IMG_ERROR_PLACEHOLDER,
  type StorageTypeFilter,
} from '@/pages/Static/img/tools';
import type { StaticItem } from '@/pages/Static/type';
import { PictureOutlined } from '@ant-design/icons';
import {
  Button,
  Empty,
  Image,
  Input,
  Modal,
  Pagination,
  Select,
  Space,
  Spin,
  Switch,
  Tag,
  Typography,
  message,
} from 'antd';
import { useCallback, useEffect, useRef, useState } from 'react';

export interface MediaGallerySelection {
  sign: string;
  name: string;
  realPath: string;
  url: string;
  markdown: string;
}

export interface MediaGalleryModalProps {
  open: boolean;
  onCancel: () => void;
  onSelect: (selection: MediaGallerySelection) => void;
  title?: string;
}

const WATERMARK_PREF_KEY = 'vanblog-admin-upload-watermark';

const STORAGE_OPTIONS: Array<{ label: string; value: StorageTypeFilter }> = [
  { label: '全部存储', value: 'all' },
  { label: '本地存储', value: 'local' },
  { label: 'OSS 图床', value: 'picgo' },
];

export default function MediaGalleryModal({
  open,
  onCancel,
  onSelect,
  title = '从图片库选择图片',
}: MediaGalleryModalProps) {
  const [items, setItems] = useState<StaticItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [storageType, setStorageType] = useState<StorageTypeFilter>('all');
  const [withWaterMark, setWithWaterMark] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(WATERMARK_PREF_KEY) !== 'false';
    } catch {
      return true;
    }
  });
  const fetchSeqRef = useRef(0);
  const pageSize = 12;

  const loadImages = useCallback(async () => {
    if (!open) {
      return;
    }
    const seq = ++fetchSeqRef.current;
    setLoading(true);
    try {
      const res = await getImgs(page, pageSize, {
        search: appliedSearch || undefined,
        storageType: storageType === 'all' ? undefined : storageType,
      });
      if (seq !== fetchSeqRef.current) {
        return;
      }
      setItems(res?.data?.data || []);
      setTotal(res?.data?.total || 0);
    } catch {
      if (seq === fetchSeqRef.current) {
        message.error('加载图片库失败');
      }
    } finally {
      if (seq === fetchSeqRef.current) {
        setLoading(false);
      }
    }
  }, [appliedSearch, open, page, storageType]);

  useEffect(() => {
    if (open) {
      void loadImages();
    }
  }, [loadImages, open]);

  const handleToggleWatermark = (checked: boolean) => {
    setWithWaterMark(checked);
    try {
      window.localStorage.setItem(WATERMARK_PREF_KEY, checked ? 'true' : 'false');
    } catch {
      // Ignore storage errors in restricted contexts.
    }
  };

  const handlePick = (item: StaticItem) => {
    const safeUrl = getImgLink(encodeURI(item.realPath), false);
    const alt = item.name || 'image';
    onSelect({
      sign: item.sign,
      name: item.name,
      realPath: item.realPath,
      url: safeUrl,
      markdown: `![${alt}](${safeUrl})`,
    });
  };

  return (
    <Modal
      open={open}
      title={
        <Space>
          <PictureOutlined />
          <span>{title}</span>
        </Space>
      }
      onCancel={onCancel}
      footer={null}
      width="min(92vw, 860px)"
      destroyOnHidden
    >
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 10,
          marginBottom: 14,
        }}
      >
        <Space wrap>
          <Input.Search
            allowClear
            placeholder="按文件名搜索全库"
            style={{ width: 220 }}
            value={searchInput}
            onChange={(e) => {
              const next = e.target.value;
              setSearchInput(next);
              if (!next) {
                setAppliedSearch('');
                setPage(1);
              }
            }}
            onSearch={(val) => {
              setAppliedSearch(val.trim());
              setPage(1);
            }}
          />
          <Select<StorageTypeFilter>
            style={{ width: 120 }}
            value={storageType}
            options={STORAGE_OPTIONS}
            onChange={(val) => {
              setStorageType(val);
              setPage(1);
            }}
          />
        </Space>
        <Space>
          <Space size={6}>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              上传水印
            </Typography.Text>
            <Switch
              size="small"
              checked={withWaterMark}
              onChange={handleToggleWatermark}
            />
          </Space>
          <UploadBtn
            setLoading={setLoading}
            muti={false}
            text="上传并选用"
            url={`/api/admin/img/upload?withWaterMark=${withWaterMark ? 'true' : 'false'}`}
            accept=".png,.jpg,.jpeg,.webp,.jiff,.gif"
            onFinish={(info) => {
              const src = info?.response?.data?.src;
              if (src) {
                const safeUrl = getImgLink(encodeURI(src), false);
                onSelect({
                  sign: '',
                  name: info?.name || 'image',
                  realPath: src,
                  url: safeUrl,
                  markdown: `![${info?.name || 'image'}](${safeUrl})`,
                });
              }
              void loadImages();
            }}
          />
        </Space>
      </div>

      <Spin spinning={loading}>
        {items.length === 0 && !loading ? (
          <Empty description="未找到图片" style={{ padding: '40px 0' }} />
        ) : (
          <div
            data-testid="media-gallery-grid"
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))',
              gap: 12,
              minHeight: 280,
            }}
          >
            {items.map((item) => (
              <div
                key={item.sign + item.realPath}
                data-testid={`media-gallery-item-${item.sign}`}
                onClick={() => handlePick(item)}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  padding: 8,
                  borderRadius: 8,
                  border: '1px solid var(--ant-color-border-secondary, rgba(148, 163, 184, 0.28))',
                  cursor: 'pointer',
                  transition: 'border-color 0.15s ease',
                }}
              >
                <div
                  style={{
                    height: 124,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    overflow: 'hidden',
                    borderRadius: 6,
                    background: 'rgba(148, 163, 184, 0.08)',
                  }}
                >
                  <Image
                    preview={false}
                    fallback={IMG_ERROR_PLACEHOLDER}
                    src={item.exists === false ? IMG_ERROR_PLACEHOLDER : item.realPath}
                    style={{ maxHeight: 120, maxWidth: '100%', objectFit: 'contain' }}
                  />
                </div>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 6,
                    marginTop: 8,
                  }}
                >
                  <Typography.Text
                    ellipsis={{ tooltip: item.name }}
                    style={{ fontSize: 12, flex: 1, minWidth: 0 }}
                  >
                    {item.name}
                  </Typography.Text>
                  <Tag
                    style={{ marginInlineEnd: 0, flexShrink: 0 }}
                    color={item.storageType === 'picgo' ? 'blue' : 'default'}
                  >
                    {item.storageType === 'picgo' ? 'OSS' : '本地'}
                  </Tag>
                </div>
                <Button
                  size="small"
                  type="link"
                  style={{ padding: 0, height: 'auto', marginTop: 4, textAlign: 'left' }}
                >
                  点击插入 / 选用
                </Button>
              </div>
            ))}
          </div>
        )}
      </Spin>

      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 14 }}>
        <Pagination
          size="small"
          current={page}
          pageSize={pageSize}
          total={total}
          showSizeChanger={false}
          hideOnSinglePage
          onChange={(nextPage) => setPage(nextPage)}
        />
      </div>
    </Modal>
  );
}
