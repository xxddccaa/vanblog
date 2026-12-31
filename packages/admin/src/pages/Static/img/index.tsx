import CopyUploadBtn from '@/components/CopyUploadBtn';
import ObjTable from '@/components/ObjTable';
import UploadBtn from '@/components/UploadBtn';
import {
  deleteAllIMG,
  deleteImgBySign,
  deleteOrphanImgs,
  getImgs,
  getOrphanImgs,
  searchArtclesByLink,
} from '@/services/van-blog/api';
import { useNum } from '@/services/van-blog/useNum';
import { PageContainer } from '@ant-design/pro-layout';
import {
  Button,
  Checkbox,
  Empty,
  Image,
  Input,
  message,
  Modal,
  Pagination,
  Select,
  Space,
  Spin,
  Switch,
  Table,
  Tag,
  Typography,
} from 'antd';
import RcResizeObserver from 'rc-resize-observer';
import type { ReactNode } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Item, Menu, Separator, useContextMenu } from 'react-contexify';
import 'react-contexify/dist/ReactContexify.css';
import { createPortal } from 'react-dom';
import { history, useModel } from '@umijs/max';
import TipTitle from '../../../components/TipTitle';
import { useTab } from '../../../services/van-blog/useTab';
import type { StaticItem } from '../type';
import {
  batchDeleteImgsBySigns,
  copyImgLink,
  downloadImg,
  filterStaticImgs,
  getImgLink,
  IMG_ERROR_PLACEHOLDER,
  isDeleteResponseFailure,
  mergeMetaInfo,
  type StorageTypeFilter,
} from './tools';
const MENU_ID = 'static-img';
export const errorImg = IMG_ERROR_PLACEHOLDER;

const STORAGE_TYPE_OPTIONS: Array<{ label: string; value: StorageTypeFilter }> = [
  { label: '全部存储', value: 'all' },
  { label: '本地存储', value: 'local' },
  { label: 'OSS 图床', value: 'picgo' },
];

function Portal({ children }: { children: ReactNode }) {
  const container =
    typeof document !== 'undefined' ? document.querySelector('#root') || document.body : null;
  return container ? createPortal(children, container) : null;
}

type ArticleLinkHit = {
  id: number;
  title: string;
};

type UploadResult = {
  src: string;
  isNew?: boolean;
};

const WATERMARK_PREF_KEY = 'vanblog-admin-upload-watermark';

function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 B';
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const ImgPage = () => {
  const [data, setData] = useState<StaticItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);

  const [page, setPage] = useTab(1, 'page');
  const [responsive, setResponsive] = useState(false);
  const [pageSize, setPageSize] = useNum(responsive ? 9 : 15, 'static-img-page-size');
  const [clickItem, setClickItem] = useState<StaticItem>();
  const [searchKeyword, setSearchKeyword] = useState('');
  const [storageTypeFilter, setStorageTypeFilter] = useState<StorageTypeFilter>('all');
  const [selectedSigns, setSelectedSigns] = useState<string[]>([]);
  const [batchDeleting, setBatchDeleting] = useState(false);
  const [withWaterMark, setWithWaterMark] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(WATERMARK_PREF_KEY) !== 'false';
    } catch {
      return true;
    }
  });
  const [orphanModalOpen, setOrphanModalOpen] = useState(false);
  const [orphanScanning, setOrphanScanning] = useState(false);
  const [orphanDeleting, setOrphanDeleting] = useState(false);
  const [orphanScanResult, setOrphanScanResult] = useState<{
    totalImages: number;
    orphanCount: number;
    totalBytes: number;
    items: Array<StaticItem & { sizeBytes?: number }>;
  } | null>(null);
  const [selectedOrphanSigns, setSelectedOrphanSigns] = useState<string[]>([]);
  const { initialState } = useModel('@@initialState');

  const showDelBtn = useMemo(() => {
    if (!initialState?.user) {
      return false;
    }
    if (initialState?.user?.id == 0) {
      return true;
    } else {
      const ps = initialState?.user?.permissions;
      if (!ps || ps.length == 0) {
        return false;
      } else {
        if (ps.includes('img:delete') || ps.includes('all')) {
          return true;
        }
        return false;
      }
    }
  }, [initialState]);

  const { show } = useContextMenu({
    id: MENU_ID,
  });
  async function deleteImg(sign: string) {
    if (!sign) {
      return;
    }
    const targetItem = data.find((item) => item.sign === sign);
    try {
      setLoading(true);
      const response = await deleteImgBySign(sign);
      if (isDeleteResponseFailure(response)) {
        const errMsg =
          typeof (response as { message?: unknown })?.message === 'string'
            ? (response as { message: string }).message
            : '删除失败！';
        message.error(errMsg);
        return;
      }
      setSelectedSigns((prev) => prev.filter((itemSign) => itemSign !== sign));
      message.success(
        `删除成功！${
          targetItem?.storageType == 'picgo' ? '但是 OSS 存储中并未删除哦' : '已彻底删除'
        }`,
      );
    } catch {
      message.error('删除失败！');
    } finally {
      setLoading(false);
    }
    try {
      await fetchData();
    } catch {
      message.error('刷新图片列表失败！');
    }
  }
  const showReferencesForItem = useCallback(async (item: StaticItem) => {
    const { data: hits } = await searchArtclesByLink(getImgLink(item.realPath));
    const articleHits: ArticleLinkHit[] = hits || [];
    Modal.info({
      title: '被引用文章',
      content: (
        <Table<ArticleLinkHit>
          pagination={{
            hideOnSinglePage: true,
          }}
          rowKey={'id'}
          dataSource={articleHits}
          size="small"
          columns={[
            { title: '文章 ID', dataIndex: 'id', key: 'id' },
            { title: '标题', dataIndex: 'title', key: 'title' },
            {
              title: '操作',
              key: 'action',
              render: (_, record) => (
                <a
                  key={'editable' + record.id}
                  onClick={() => {
                    history.push(`/editor?type=article&id=${record.id}`);
                  }}
                >
                  编辑
                </a>
              ),
            },
          ]}
        />
      ),
    });
  }, []);

  const handleToggleWatermark = useCallback((checked: boolean) => {
    setWithWaterMark(checked);
    try {
      window.localStorage.setItem(WATERMARK_PREF_KEY, checked ? 'true' : 'false');
    } catch {
      // Ignore storage errors in restricted environments.
    }
  }, []);

  const handleScanOrphans = useCallback(async () => {
    setOrphanModalOpen(true);
    setOrphanScanning(true);
    setSelectedOrphanSigns([]);
    try {
      const res = await getOrphanImgs();
      if (res?.statusCode !== 200) {
        throw new Error(res?.message || '扫描未引用图片失败');
      }
      const scanData = res?.data || { totalImages: 0, orphanCount: 0, totalBytes: 0, items: [] };
      setOrphanScanResult(scanData);
      setSelectedOrphanSigns((scanData.items || []).map((item: StaticItem) => item.sign).filter(Boolean));
    } catch (error: any) {
      message.error(error?.message || '扫描未引用图片失败');
    } finally {
      setOrphanScanning(false);
    }
  }, []);

  async function handleItemClick({ event, props, triggerEvent, data }) {
    if (!clickItem) {
      return;
    }
    switch (data) {
      case 'info':
        Modal.info({
          title: '图片信息',
          content: (
            <div>
              <ObjTable obj={mergeMetaInfo(clickItem)} />
            </div>
          ),
        });
        break;
      case 'copy':
        copyImgLink(clickItem.realPath);
        break;
      case 'copyMarkdown':
        copyImgLink(clickItem.realPath, true, undefined, false);
        break;
      case 'copyMarkdownAbsolutely':
        copyImgLink(clickItem.realPath, true, undefined, true);
        break;
      case 'delete': {
        // Capture sign when the menu action fires so a later right-click cannot retarget confirmation.
        const targetSign = clickItem.sign;
        Modal.confirm({
          title: '确定删除该图片吗？删除后不可恢复！',
          onOk: () => deleteImg(targetSign),
        });
        break;
      }
      case 'download':
        downloadImg(clickItem.name, clickItem.realPath);
        break;
      case 'searchByLink':
        await showReferencesForItem(clickItem);
        break;
    }
  }

  function displayMenu(e, item: StaticItem) {
    // put whatever custom logic you need
    // you can even decide to not display the Menu
    setClickItem(item);

    show(e);
  }
  const fetchSeqRef = useRef(0);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const fetchData = useCallback(async () => {
    const requestSeq = ++fetchSeqRef.current;
    setLoading(true);
    try {
      const hasServerFilter = searchKeyword.trim() !== '' || storageTypeFilter !== 'all';
      const { data: res } = hasServerFilter
        ? await getImgs(page, pageSize as number, {
            search: searchKeyword.trim() || undefined,
            storageType: storageTypeFilter === 'all' ? undefined : storageTypeFilter,
          })
        : await getImgs(page, pageSize as number);
      if (!mountedRef.current || requestSeq !== fetchSeqRef.current) {
        return;
      }
      setTotal(res?.total || 0);
      setData(res?.data || []);
    } catch (err) {
      if (!mountedRef.current || requestSeq !== fetchSeqRef.current) {
        return;
      }
      throw err;
    } finally {
      if (mountedRef.current && requestSeq === fetchSeqRef.current) {
        setLoading(false);
      }
    }
  }, [page, pageSize, searchKeyword, storageTypeFilter]);
  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const handleDeleteOrphans = useCallback(async () => {
    if (selectedOrphanSigns.length === 0) {
      return;
    }
    setOrphanDeleting(true);
    try {
      const res = await deleteOrphanImgs(selectedOrphanSigns);
      if (res?.statusCode !== 200) {
        throw new Error(res?.message || '清理未引用图片失败');
      }
      const deletedCount = Array.isArray(res?.data?.deletedSigns) ? res.data.deletedSigns.length : 0;
      const skippedCount = Array.isArray(res?.data?.skippedSigns) ? res.data.skippedSigns.length : 0;
      message.success(
        skippedCount > 0
          ? `已清理 ${deletedCount} 张未引用图片（跳过 ${skippedCount} 张已恢复引用/受保护图片）`
          : `已清理 ${deletedCount} 张未引用图片`,
      );
      setOrphanModalOpen(false);
      await fetchData();
    } catch (error: any) {
      message.error(error?.message || '清理未引用图片失败');
    } finally {
      setOrphanDeleting(false);
    }
  }, [fetchData, selectedOrphanSigns]);

  useEffect(() => {
    const validSigns = new Set(data.map((item) => item.sign));
    setSelectedSigns((prev) => {
      const next = prev.filter((sign) => validSigns.has(sign));
      return next.length === prev.length ? prev : next;
    });
  }, [data]);

  const filteredData = useMemo(
    () =>
      filterStaticImgs(data, {
        keyword: searchKeyword,
        storageType: storageTypeFilter,
      }),
    [data, searchKeyword, storageTypeFilter],
  );

  const selectedSignSet = useMemo(() => new Set(selectedSigns), [selectedSigns]);

  const visibleSelectedItems = useMemo(
    () => filteredData.filter((item) => selectedSignSet.has(item.sign)),
    [filteredData, selectedSignSet],
  );

  const visibleUniqueSigns = useMemo(
    () => Array.from(new Set(filteredData.map((item) => item.sign).filter(Boolean))),
    [filteredData],
  );

  const visibleSelectedCount = useMemo(
    () => new Set(visibleSelectedItems.map((item) => item.sign)).size,
    [visibleSelectedItems],
  );

  const isFiltered = searchKeyword.trim() !== '' || storageTypeFilter !== 'all';

  const toggleSelectSign = useCallback((sign: string, checked: boolean) => {
    setSelectedSigns((prev) => {
      if (checked) {
        return prev.includes(sign) ? prev : [...prev, sign];
      }
      return prev.filter((itemSign) => itemSign !== sign);
    });
  }, []);

  const toggleSelectAllVisible = useCallback(
    (checked: boolean) => {
      if (checked) {
        setSelectedSigns((prev) => Array.from(new Set([...prev, ...visibleUniqueSigns])));
        return;
      }
      const visibleSet = new Set(visibleUniqueSigns);
      setSelectedSigns((prev) => prev.filter((sign) => !visibleSet.has(sign)));
    },
    [visibleUniqueSigns],
  );

  const handleBatchDelete = useCallback(() => {
    const seen = new Set<string>();
    const targets = visibleSelectedItems.filter((item) => {
      if (!item.sign || seen.has(item.sign)) {
        return false;
      }
      seen.add(item.sign);
      return true;
    });
    if (targets.length === 0) {
      return;
    }
    const hasPicgoTarget = targets.some((item) => item.storageType === 'picgo');
    Modal.confirm({
      title: `确定删除选中的 ${targets.length} 张图片吗？删除后不可恢复！`,
      content: hasPicgoTarget
        ? '注意：OSS 图床图片仅删除站点记录，OSS 存储中的原文件不会被删除。'
        : undefined,
      onOk: async () => {
        setBatchDeleting(true);
        setLoading(true);
        try {
          const result = await batchDeleteImgsBySigns(targets, deleteImgBySign);
          const succeededSet = new Set(result.succeededSigns);
          if (succeededSet.size > 0) {
            setSelectedSigns((prev) => prev.filter((sign) => !succeededSet.has(sign)));
          }
          if (result.failedSigns.length === 0) {
            message.success(
              `成功删除 ${result.succeededSigns.length} 张图片！${
                result.hasPicgoSucceeded ? '（OSS 存储中的文件不会被删除）' : ''
              }`,
            );
          } else if (result.succeededSigns.length > 0) {
            message.warning(
              `已删除 ${result.succeededSigns.length} 张图片，${result.failedSigns.length} 张删除失败，请重试。`,
            );
          } else {
            message.error(`批量删除失败（共 ${result.failedSigns.length} 张），请稍后重试！`);
          }
          if (result.succeededSigns.length > 0) {
            await fetchData();
          }
        } catch {
          message.error('刷新图片列表失败！');
        } finally {
          setBatchDeleting(false);
          setLoading(false);
        }
      },
    });
  }, [visibleSelectedItems, fetchData]);

  const showDelAllBtn = useMemo(() => {
    if (initialState?.version && initialState?.version == 'dev') {
      return true;
    }
    return false;
  }, [initialState]);
  const uploadUrl = `/api/admin/img/upload?withWaterMark=${withWaterMark ? 'true' : 'false'}`;
  return (
    <PageContainer
      className="t-0"
      header={{
        title: (
          <TipTitle
            title="图片管理"
            tip="支持全库检索、上传水印开关、孤儿图扫描；也可直接点击卡片下方操作或右键菜单"
          />
        ),
      }}
      extra={
        <Space wrap>
          <Space size={6}>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              上传水印
            </Typography.Text>
            <Switch
              size="small"
              aria-label="上传水印开关"
              checked={withWaterMark}
              onChange={handleToggleWatermark}
            />
          </Space>
          <Button onClick={() => void handleScanOrphans()} data-testid="scan-orphan-imgs-btn">
            扫描未引用图片
          </Button>
          {showDelAllBtn && (
            <Button
              danger
              onClick={async () => {
                Modal.confirm({
                  title: '【DEV ONLY】确定删除所有图片吗？删除后不可恢复！',
                  onOk: async () => {
                    try {
                      setLoading(true);
                      const response = await deleteAllIMG();
                      if (isDeleteResponseFailure(response)) {
                        message.error(response?.message || '删除失败！');
                        return;
                      }
                      await fetchData();
                      message.success('全部删除！');
                    } catch {
                      message.error('删除失败！');
                    } finally {
                      setLoading(false);
                    }
                  },
                });
              }}
            >
              全部删除
            </Button>
          )}

          {showDelBtn && (
            <Button
              danger
              onClick={async () => {
                Modal.confirm({
                  title: '确定清空所有图片吗？',
                  content: (
                    <div>
                      <p>此操作将删除所有图片，但会自动保留以下必要图片：</p>
                      <ul>
                        <li>网站图标 (favicon)</li>
                        <li>用户头像 (authorLogo)</li>
                        <li>站点Logo (siteLogo)</li>
                      </ul>
                      <p>删除后不可恢复，请谨慎操作！</p>
                    </div>
                  ),
                  onOk: async () => {
                    try {
                      setLoading(true);
                      const response = await deleteAllIMG();
                      if (isDeleteResponseFailure(response)) {
                        message.error(response?.message || '清空失败！');
                        return;
                      }
                      await fetchData();
                      message.success(response?.data?.message || '清空完成！');
                    } catch {
                      message.error('清空失败！');
                    } finally {
                      setLoading(false);
                    }
                  },
                });
              }}
            >
              清空所有图片
            </Button>
          )}

          <CopyUploadBtn
            setLoading={setLoading}
            onError={() => {
              message.error('剪切板无图片！');
            }}
            text="剪切板上传"
            onFinish={(data: UploadResult) => {
              copyImgLink(
                data.src,
                true,
                data.isNew ? '剪切板图片上传成功! ' : '剪切板图片已存在! ',
                false,
              );

              fetchData();
            }}
            url={uploadUrl}
            accept=".png,.jpg,.jpeg,.webp,.jiff,.gif"
          />
          <UploadBtn
            setLoading={setLoading}
            muti={true}
            text="上传图片"
            onFinish={(info) => {
              copyImgLink(
                info?.response?.data?.src,
                true,
                info?.response?.data?.isNew ? `${info.name} 上传成功! ` : `${info.name} 已存在! `,
                false,
              );

              fetchData();
            }}
            url={uploadUrl}
            accept=".png,.jpg,.jpeg,.webp,.jiff,.gif"
          />
        </Space>
      }
    >
      <Portal>
        <Menu id={MENU_ID}>
          <Item onClick={handleItemClick} data="copy">
            复制链接
          </Item>
          <Item onClick={handleItemClick} data="copyMarkdown">
            复制 Markdown 链接
          </Item>
          <Item onClick={handleItemClick} data="copyMarkdownAbsolutely">
            复制完整 Markdown 链接
          </Item>
          <Separator />
          <Item onClick={handleItemClick} data="download">
            下载
          </Item>
          {showDelBtn && (
            <Item onClick={handleItemClick} data="delete">
              删除
            </Item>
          )}
          <Separator />
          <Item onClick={handleItemClick} data="info">
            信息
          </Item>
          <Item onClick={handleItemClick} data="searchByLink">
            搜索引用文章
          </Item>
        </Menu>
      </Portal>

      <RcResizeObserver
        key="resize-observer"
        onResize={(offset) => {
          if (offset.width <= 601) {
            (setPageSize as any)(9);
          } else {
            (setPageSize as any)(15);
          }
          setResponsive(offset.width < 601);
        }}
      >
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
            marginBottom: 16,
          }}
        >
          <Space wrap>
            <Input
              allowClear
              aria-label="按文件名搜索"
              placeholder="按文件名搜索全库"
              style={{ width: 220 }}
              value={searchKeyword}
              onChange={(e) => {
                setSearchKeyword(e.target.value);
                if (page !== 1) {
                  (setPage as any)(1);
                }
              }}
            />
            <Select<StorageTypeFilter>
              aria-label="按存储类型筛选"
              style={{ width: 140 }}
              value={storageTypeFilter}
              options={STORAGE_TYPE_OPTIONS}
              onChange={(val) => {
                setStorageTypeFilter(val);
                if (page !== 1) {
                  (setPage as any)(1);
                }
              }}
            />
            {isFiltered && (
              <>
                <Typography.Text type="secondary">
                  匹配 {total} 张（本页 {filteredData.length} 张）
                </Typography.Text>
                <Button
                  size="small"
                  onClick={() => {
                    setSearchKeyword('');
                    setStorageTypeFilter('all');
                    if (page !== 1) {
                      (setPage as any)(1);
                    }
                  }}
                >
                  重置筛选
                </Button>
              </>
            )}
          </Space>
          {showDelBtn && (
            <Space wrap>
              <Checkbox
                checked={
                  visibleUniqueSigns.length > 0 &&
                  visibleSelectedCount === visibleUniqueSigns.length
                }
                indeterminate={
                  visibleSelectedCount > 0 && visibleSelectedCount < visibleUniqueSigns.length
                }
                disabled={visibleUniqueSigns.length === 0 || batchDeleting}
                onChange={(e) => toggleSelectAllVisible(e.target.checked)}
              >
                全选当前
              </Checkbox>
              {visibleSelectedCount > 0 && (
                <Button size="small" disabled={batchDeleting} onClick={() => setSelectedSigns([])}>
                  取消选择
                </Button>
              )}
              <Button
                danger
                disabled={visibleSelectedCount === 0 || batchDeleting}
                loading={batchDeleting}
                onClick={handleBatchDelete}
              >
                {visibleSelectedCount > 0 ? `批量删除 (${visibleSelectedCount})` : '批量删除'}
              </Button>
            </Space>
          )}
        </div>
        <Spin spinning={loading}>
          {data.length === 0 ? (
            <Empty description="暂无图片，快上传呀~" style={{ marginTop: 100 }} />
          ) : filteredData.length === 0 ? (
            <Empty description="未找到匹配的图片" style={{ marginTop: 100 }} />
          ) : null}
          <Image.PreviewGroup>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: `repeat(${responsive ? 3 : 5}, ${
                  responsive ? '30%' : '18.5%'
                })`,
                gridAutoRows: 'auto',
                gridGap: '10px 10px',
                justifyItems: 'center',
                alignItems: 'center',
                minHeight: '400px',
              }}
            >
              {filteredData.map((item: StaticItem) => {
                const isSelected = selectedSignSet.has(item.sign);
                return (
                  <div
                    onContextMenu={(e) => {
                      displayMenu(e, item);
                    }}
                    key={item.sign + item.realPath}
                    data-testid={`static-img-card-${item.sign}`}
                    style={{
                      position: 'relative',
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      height: '100%',
                      width: '100%',
                      padding: 8,
                      borderRadius: 8,
                      border: isSelected
                        ? '2px solid #1677ff'
                        : '1px solid rgba(148, 163, 184, 0.25)',
                      background: isSelected ? 'rgba(22, 119, 255, 0.04)' : 'transparent',
                      boxSizing: 'border-box',
                    }}
                  >
                    {showDelBtn && (
                      <div
                        style={{
                          position: 'absolute',
                          top: 8,
                          left: 8,
                          zIndex: 2,
                          background: 'rgba(255, 255, 255, 0.88)',
                          borderRadius: 4,
                          padding: '0 4px',
                        }}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Checkbox
                          aria-label={`选择图片 ${item.name || item.sign}`}
                          checked={isSelected}
                          disabled={batchDeleting}
                          onChange={(e) => toggleSelectSign(item.sign, e.target.checked)}
                        />
                      </div>
                    )}
                    <div
                      style={{
                        flex: 1,
                        width: '100%',
                        display: 'flex',
                        justifyContent: 'center',
                        alignItems: 'center',
                      }}
                    >
                      {item.exists === false ? (
                        <div
                          style={{
                            width: '100%',
                            minHeight: 180,
                            display: 'flex',
                            flexDirection: 'column',
                            justifyContent: 'center',
                            alignItems: 'center',
                            gap: 8,
                            padding: 12,
                            border: '1px dashed rgba(148, 163, 184, 0.45)',
                            borderRadius: 10,
                            background: 'rgba(148, 163, 184, 0.06)',
                          }}
                        >
                          <Image
                            preview={false}
                            fallback={errorImg}
                            src={errorImg}
                            style={{ maxHeight: '96px', objectFit: 'contain' }}
                          />
                          <Typography.Text type="secondary" style={{ textAlign: 'center' }}>
                            原图文件不存在，已用占位图代替
                          </Typography.Text>
                        </div>
                      ) : (
                        <Image
                          fallback={errorImg}
                          style={{ maxHeight: '200px' }}
                          width={'auto'}
                          height={'auto'}
                          src={`${item.realPath}`}
                        />
                      )}
                    </div>
                    <div
                      style={{
                        width: '100%',
                        marginTop: 8,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 6,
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
                    <div
                      data-testid={`static-img-actions-${item.sign}`}
                      style={{
                        width: '100%',
                        marginTop: 6,
                        paddingTop: 6,
                        borderTop: '1px dashed rgba(148, 163, 184, 0.2)',
                        display: 'flex',
                        flexWrap: 'wrap',
                        justifyContent: 'space-between',
                        gap: 4,
                      }}
                    >
                      <Button
                        size="small"
                        type="link"
                        style={{ padding: 0, height: 'auto', fontSize: 12 }}
                        onClick={() => copyImgLink(item.realPath)}
                      >
                        链接
                      </Button>
                      <Button
                        size="small"
                        type="link"
                        style={{ padding: 0, height: 'auto', fontSize: 12 }}
                        onClick={() => copyImgLink(item.realPath, true, undefined, false)}
                      >
                        MD
                      </Button>
                      <Button
                        size="small"
                        type="link"
                        style={{ padding: 0, height: 'auto', fontSize: 12 }}
                        onClick={() => void showReferencesForItem(item)}
                      >
                        引用
                      </Button>
                      {showDelBtn ? (
                        <Button
                          size="small"
                          type="link"
                          danger
                          style={{ padding: 0, height: 'auto', fontSize: 12 }}
                          onClick={() => {
                            const targetSign = item.sign;
                            Modal.confirm({
                              title: '确定删除该图片吗？删除后不可恢复！',
                              onOk: () => deleteImg(targetSign),
                            });
                          }}
                        >
                          删除
                        </Button>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          </Image.PreviewGroup>
          <Pagination
            style={{ marginTop: 20, textAlign: 'right' }}
            hideOnSinglePage={true}
            current={page as number}
            showSizeChanger={false}
            pageSize={pageSize as number}
            onChange={(p, ps) => {
              if (ps != pageSize) {
                (setPageSize as any)(ps);
              }
              if (p != page) {
                (setPage as any)(p);
              }
            }}
            total={total}
          />
        </Spin>
      </RcResizeObserver>

      {orphanModalOpen ? (
        <Modal
          open={orphanModalOpen}
          title="未引用图片扫描"
          width="min(92vw, 760px)"
          onCancel={() => setOrphanModalOpen(false)}
          footer={[
            <Button key="close" onClick={() => setOrphanModalOpen(false)}>
              关闭
            </Button>,
            ...(showDelBtn && (orphanScanResult?.orphanCount || 0) > 0
              ? [
                  <Button
                    key="delete"
                    danger
                    type="primary"
                    loading={orphanDeleting}
                    disabled={selectedOrphanSigns.length === 0}
                    onClick={() => void handleDeleteOrphans()}
                  >
                    清理所选 ({selectedOrphanSigns.length})
                  </Button>,
                ]
              : []),
          ]}
        >
          <Spin spinning={orphanScanning}>
            {orphanScanResult ? (
              <div>
                <Space wrap style={{ marginBottom: 12 }}>
                  <Tag>图片总数：{orphanScanResult.totalImages}</Tag>
                  <Tag color={orphanScanResult.orphanCount > 0 ? 'orange' : 'green'}>
                    未引用：{orphanScanResult.orphanCount}
                  </Tag>
                  <Tag color="blue">
                    预计可释放：{formatByteSize(orphanScanResult.totalBytes)}
                  </Tag>
                </Space>
                {orphanScanResult.items.length === 0 ? (
                  <Empty description="所有图片均已被站点内容或配置引用，无需清理" />
                ) : (
                  <div style={{ maxHeight: 360, overflowY: 'auto' }}>
                    {orphanScanResult.items.map((item) => {
                      const checked = selectedOrphanSigns.includes(item.sign);
                      return (
                        <div
                          key={item.sign}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 10,
                            padding: '6px 8px',
                            borderBottom: '1px solid rgba(148, 163, 184, 0.16)',
                          }}
                        >
                          <Checkbox
                            checked={checked}
                            disabled={!showDelBtn}
                            onChange={(e) => {
                              setSelectedOrphanSigns((prev) =>
                                e.target.checked
                                  ? Array.from(new Set([...prev, item.sign]))
                                  : prev.filter((s) => s !== item.sign),
                              );
                            }}
                          >
                            <Space size={8}>
                              <Typography.Text>{item.name}</Typography.Text>
                              <Tag color={item.storageType === 'picgo' ? 'blue' : 'default'}>
                                {item.storageType === 'picgo' ? 'OSS' : '本地'}
                              </Tag>
                            </Space>
                          </Checkbox>
                          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                            {formatByteSize(item.sizeBytes || 0)}
                          </Typography.Text>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : null}
          </Spin>
        </Modal>
      ) : null}
    </PageContainer>
  );
};

export default ImgPage;
