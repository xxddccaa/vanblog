import { writeClipBoardText } from '@/services/van-blog/clipboard';
import { message } from 'antd';
import type { StaticItem, StorageType } from '../type';

const PLACEHOLDER_SVG = [
  '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="120" viewBox="0 0 160 120" fill="none">',
  '<rect x="1" y="1" width="158" height="118" rx="8" fill="#f8fafc" stroke="#cbd5e1" stroke-width="2" stroke-dasharray="6 4"/>',
  '<path d="M48 86l20-24 16 16 14-14 18 22H48z" fill="#cbd5e1"/>',
  '<circle cx="62" cy="46" r="7" fill="#cbd5e1"/>',
  '</svg>',
].join('');

// Inline SVG keeps fallback placeholders self-contained without a large base64 PNG or extra network request.
export const IMG_ERROR_PLACEHOLDER = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
  PLACEHOLDER_SVG,
)}`;

export type StorageTypeFilter = 'all' | StorageType;

export interface ImgFilterOptions {
  keyword: string;
  storageType: StorageTypeFilter;
}

export interface BatchDeleteResult {
  succeededSigns: string[];
  failedSigns: string[];
  hasPicgoSucceeded: boolean;
}

const getFileNameForFilter = (item: StaticItem): string => {
  if (item.name) {
    return item.name;
  }
  if (!item.realPath) {
    return '';
  }
  const cleanPath = item.realPath.split('?')[0].split('#')[0];
  const segments = cleanPath.split('/');
  return segments[segments.length - 1] || '';
};

export const filterStaticImgs = (
  items: StaticItem[],
  { keyword, storageType }: ImgFilterOptions,
): StaticItem[] => {
  const normalizedKeyword = keyword.trim().toLowerCase();
  return items.filter((item) => {
    if (storageType !== 'all' && item.storageType !== storageType) {
      return false;
    }
    if (!normalizedKeyword) {
      return true;
    }
    return getFileNameForFilter(item).toLowerCase().includes(normalizedKeyword);
  });
};

// The admin request helper returns error payloads with non-200 statusCode instead of throwing.
export const isDeleteResponseFailure = (response: unknown): boolean => {
  if (!response || typeof response !== 'object') {
    return false;
  }
  const statusCode = (response as { statusCode?: unknown }).statusCode;
  return typeof statusCode === 'number' && statusCode !== 200;
};

export const batchDeleteImgsBySigns = async (
  items: Pick<StaticItem, 'sign' | 'storageType'>[],
  deleteFn: (sign: string) => Promise<unknown>,
): Promise<BatchDeleteResult> => {
  const uniqueItems: Pick<StaticItem, 'sign' | 'storageType'>[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    if (!item?.sign || seen.has(item.sign)) {
      continue;
    }
    seen.add(item.sign);
    uniqueItems.push(item);
  }

  const succeededSigns: string[] = [];
  const failedSigns: string[] = [];
  let hasPicgoSucceeded = false;

  for (const item of uniqueItems) {
    try {
      const response = await deleteFn(item.sign);
      if (isDeleteResponseFailure(response)) {
        failedSigns.push(item.sign);
        continue;
      }
      succeededSigns.push(item.sign);
      if (item.storageType === 'picgo') {
        hasPicgoSucceeded = true;
      }
    } catch {
      failedSigns.push(item.sign);
    }
  }

  return {
    succeededSigns,
    failedSigns,
    hasPicgoSucceeded,
  };
};
export const getImgLink = (realPath, autoCompleteHost = true) => {
  if (!realPath) {
    console.error('getImgLink received null or undefined path');
    return '';
  }

  let url = realPath;
  if (realPath.includes('http://') || realPath.includes('https://')) {
    url = realPath;
  } else {
    if (autoCompleteHost) {
      url = `${window.location.protocol}//${window.location.host}${realPath}`;
    }
  }
  url = url.replace(/\)/g, '%29');
  url = url.replace(/\(/g, '%28');
  return url;
};
export const copyImgLink = (
  realPath,
  isMarkdown = false,
  info = undefined,
  autoCompleteHost = true,
) => {
  let url = getImgLink(realPath, autoCompleteHost);
  if (isMarkdown) {
    url = `![](${url})`;
  }
  writeClipBoardText(url).then((res) => {
    if (res) {
      message.success(
        `${info ? info : ''}已复制${isMarkdown ? ' markdown ' : '图片'}链接到剪切板！`,
      );
    } else {
      message.error(`${info ? info : ''}复制链接到剪切板失败！`);
    }
  });
};
export const mergeMetaInfo = (item: StaticItem) => {
  const Dic = {
    type: '格式',
    height: '高',
    width: '宽',
    name: '名称',
    sign: 'md5',
    storageType: '存储',
    url: '外链',
    size: '大小',
  };
  const KeyDic = {
    local: '本地',
  };
  let url = getImgLink(item.realPath);
  const rawObj = {
    name: item.name,
    ...item.meta,
    sign: item.sign,
    storageType: item.storageType,
    url,
  };
  const res = {};

  for (const [k, v] of Object.entries(rawObj)) {
    res[Dic[k] || k] = KeyDic[v as any] || v;
  }
  return res;
};
export const downloadImg = (name, url) => {
  const tag = document.createElement('a');
  // 此属性的值就是下载时图片的名称，注意，名称中不能有半角点，否则下载时后缀名会错误
  tag.setAttribute('download', name);
  const link = getImgLink(url);
  tag.href = link;
  tag.dispatchEvent(new MouseEvent('click'));
};
