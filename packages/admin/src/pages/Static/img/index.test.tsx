import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StaticItem } from '../type';

type MockInitialState = {
  user?: { id: number; permissions?: string[] };
  version?: string;
};

const mockStore = {
  initialState: {
    user: { id: 0, permissions: ['all'] },
    version: 'prod',
  } as MockInitialState,
  getImgs: vi.fn(),
  deleteImgBySign: vi.fn(),
  deleteAllIMG: vi.fn(),
  getOrphanImgs: vi.fn(),
  deleteOrphanImgs: vi.fn(),
  searchArtclesByLink: vi.fn(),
  showContextMenu: vi.fn(),
  modalConfirm: vi.fn(),
  modalInfo: vi.fn(),
  messageSuccess: vi.fn(),
  messageWarning: vi.fn(),
  messageError: vi.fn(),
  lastUploadUrl: '',
};

vi.mock('@/services/van-blog/api', () => ({
  getImgs: (...args: any[]) => mockStore.getImgs(...args),
  deleteImgBySign: (...args: any[]) => mockStore.deleteImgBySign(...args),
  deleteAllIMG: (...args: any[]) => mockStore.deleteAllIMG(...args),
  getOrphanImgs: (...args: any[]) => mockStore.getOrphanImgs(...args),
  deleteOrphanImgs: (...args: any[]) => mockStore.deleteOrphanImgs(...args),
  searchArtclesByLink: (...args: any[]) => mockStore.searchArtclesByLink(...args),
}));

vi.mock('@/services/van-blog/useNum', async () => {
  const ReactModule = await import('react');
  return {
    useNum: (initial: number) => ReactModule.useState(initial),
  };
});

vi.mock('../../../services/van-blog/useTab', async () => {
  const ReactModule = await import('react');
  return {
    useTab: (initial: number) => ReactModule.useState(initial),
  };
});

vi.mock('@umijs/max', () => ({
  history: { push: vi.fn() },
  useModel: () => ({ initialState: mockStore.initialState }),
}));

vi.mock('@ant-design/pro-layout', () => ({
  PageContainer: ({ children, extra }: any) => (
    <div>
      <div>{extra}</div>
      {children}
    </div>
  ),
}));

vi.mock('rc-resize-observer', () => ({
  default: ({ children }: any) => <div>{children}</div>,
}));

vi.mock('react-contexify', () => ({
  useContextMenu: () => ({ show: (...args: any[]) => mockStore.showContextMenu(...args) }),
  Menu: ({ children, id }: any) => <div data-testid={`context-menu-${id}`}>{children}</div>,
  Item: ({ children, onClick, data }: any) => (
    <button type="button" data-testid={`context-item-${data}`} onClick={() => onClick({ data })}>
      {children}
    </button>
  ),
  Separator: () => <hr />,
}));

vi.mock('@/components/CopyUploadBtn', () => ({
  default: ({ url }: any) => (
    <button type="button" data-upload-url={url}>
      copy-upload
    </button>
  ),
}));

vi.mock('@/components/UploadBtn', () => ({
  default: ({ url }: any) => {
    mockStore.lastUploadUrl = url || '';
    return (
      <button type="button" data-testid="upload-btn" data-upload-url={url}>
        upload
      </button>
    );
  },
}));

vi.mock('@/components/ObjTable', () => ({
  default: () => <div />,
}));

vi.mock('../../../components/TipTitle', () => ({
  default: ({ title }: any) => <span>{title}</span>,
}));

vi.mock('antd', () => {
  const ImageComponent: any = ({ src, fallback }: any) => (
    <img src={src} data-fallback={fallback} alt="" />
  );
  ImageComponent.PreviewGroup = ({ children }: any) => <div>{children}</div>;

  const ModalComponent: any = ({ open, title, children, footer }: any) =>
    open ? (
      <div data-testid="mock-modal">
        <div>{title}</div>
        <div>{children}</div>
        <div>{footer}</div>
      </div>
    ) : null;
  ModalComponent.confirm = (...args: any[]) => mockStore.modalConfirm(...args);
  ModalComponent.info = (...args: any[]) => mockStore.modalInfo(...args);

  return {
    Button: ({ children, onClick, disabled, ...rest }: any) => (
      <button
        type="button"
        disabled={disabled}
        data-testid={rest['data-testid']}
        onClick={onClick}
      >
        {children}
      </button>
    ),
    Checkbox: ({ children, checked, indeterminate, disabled, onChange, ...rest }: any) => (
      <label>
        <input
          type="checkbox"
          checked={Boolean(checked)}
          data-indeterminate={indeterminate ? 'true' : 'false'}
          disabled={disabled}
          aria-label={rest['aria-label']}
          onChange={(e) => onChange?.({ target: { checked: e.target.checked } })}
        />
        {children}
      </label>
    ),
    Empty: ({ description }: any) => <div data-testid="empty-state">{description}</div>,
    Image: ImageComponent,
    Input: ({ value, onChange, placeholder, ...rest }: any) => (
      <input
        value={value}
        placeholder={placeholder}
        aria-label={rest['aria-label']}
        onChange={onChange}
      />
    ),
    Modal: ModalComponent,
    Pagination: ({ current, pageSize, onChange }: any) => (
      <div data-testid="pagination">
        <button type="button" onClick={() => onChange?.((current || 1) + 1, pageSize)}>
          next-page
        </button>
      </div>
    ),
    Select: ({ value, options, onChange, ...rest }: any) => (
      <select
        aria-label={rest['aria-label']}
        value={value}
        onChange={(e) => onChange?.(e.target.value)}
      >
        {(options || []).map((opt: any) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    ),
    Space: ({ children }: any) => <div>{children}</div>,
    Spin: ({ children }: any) => <div>{children}</div>,
    Switch: ({ checked, onChange, ...rest }: any) => (
      <input
        type="checkbox"
        role="switch"
        aria-label={rest['aria-label']}
        checked={Boolean(checked)}
        onChange={(e) => onChange?.(e.target.checked)}
      />
    ),
    Table: () => <table />,
    Tag: ({ children }: any) => <span>{children}</span>,
    Typography: {
      Text: ({ children }: any) => <span>{children}</span>,
    },
    message: {
      success: (...args: any[]) => mockStore.messageSuccess(...args),
      warning: (...args: any[]) => mockStore.messageWarning(...args),
      error: (...args: any[]) => mockStore.messageError(...args),
    },
  };
});

let ImgPage: React.ComponentType;
let errorImg: string;
let toolsModule: typeof import('./tools');

const sampleImgs: StaticItem[] = [
  {
    sign: 'sign-local-1',
    name: 'banner-home.png',
    realPath: '/static/img/banner-home.png',
    storageType: 'local',
    staticType: 'img',
    fileType: 'png',
    meta: {},
  },
  {
    sign: 'sign-picgo-2',
    name: 'cover-oss.webp',
    realPath: 'https://cdn.example.com/cover-oss.webp',
    storageType: 'picgo',
    staticType: 'img',
    fileType: 'webp',
    meta: {},
  },
  {
    sign: 'sign-local-3',
    name: 'diagram-flow.svg',
    realPath: '/static/img/diagram-flow.svg',
    storageType: 'local',
    staticType: 'img',
    fileType: 'svg',
    meta: {},
    exists: false,
  },
];

beforeAll(async () => {
  toolsModule = await import('./tools');
  const pageModule = await import('./index');
  ImgPage = pageModule.default;
  errorImg = pageModule.errorImg;
});

describe('Static/img helpers', () => {
  it('uses a lightweight inline SVG placeholder instead of a base64 PNG', () => {
    expect(errorImg).toBe(toolsModule.IMG_ERROR_PLACEHOLDER);
    expect(errorImg.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true);
    expect(errorImg).not.toContain('data:image/png;base64');
    expect(errorImg.length).toBeLessThan(1000);
  });

  it('filters images by filename keyword and storage type', () => {
    expect(
      toolsModule.filterStaticImgs(sampleImgs, { keyword: '  BANNER ', storageType: 'all' }),
    ).toEqual([sampleImgs[0]]);
    expect(toolsModule.filterStaticImgs(sampleImgs, { keyword: '', storageType: 'picgo' })).toEqual(
      [sampleImgs[1]],
    );
    expect(
      toolsModule.filterStaticImgs(sampleImgs, { keyword: 'cover', storageType: 'local' }),
    ).toEqual([]);
    expect(
      toolsModule.filterStaticImgs(
        [
          {
            ...sampleImgs[0],
            name: '',
            realPath: '/static/img/fallback-name.jpg?v=1',
          },
        ],
        { keyword: 'fallback-name', storageType: 'local' },
      ),
    ).toHaveLength(1);
  });

  it('deduplicates signs and collects partial success and failure in batchDeleteImgsBySigns', async () => {
    const deleteFn = vi.fn(async (sign: string) => {
      if (sign === 'sign-local-1') {
        return { statusCode: 200 };
      }
      if (sign === 'sign-picgo-2') {
        return { statusCode: 401, message: 'demo forbidden' };
      }
      throw new Error('network error');
    });

    const result = await toolsModule.batchDeleteImgsBySigns(
      [
        { sign: 'sign-local-1', storageType: 'local' },
        { sign: 'sign-local-1', storageType: 'local' },
        { sign: 'sign-picgo-2', storageType: 'picgo' },
        { sign: 'sign-local-3', storageType: 'local' },
      ],
      deleteFn,
    );

    expect(deleteFn).toHaveBeenCalledTimes(3);
    expect(deleteFn).toHaveBeenNthCalledWith(1, 'sign-local-1');
    expect(deleteFn).toHaveBeenNthCalledWith(2, 'sign-picgo-2');
    expect(deleteFn).toHaveBeenNthCalledWith(3, 'sign-local-3');
    expect(result).toEqual({
      succeededSigns: ['sign-local-1'],
      failedSigns: ['sign-picgo-2', 'sign-local-3'],
      hasPicgoSucceeded: false,
    });
    expect(toolsModule.isDeleteResponseFailure({ statusCode: 401 })).toBe(true);
    expect(toolsModule.isDeleteResponseFailure({ statusCode: 200 })).toBe(false);
    expect(toolsModule.isDeleteResponseFailure(undefined)).toBe(false);
  });
});

describe('Static/img ImgPage', () => {
  beforeEach(() => {
    mockStore.getImgs = vi.fn().mockResolvedValue({
      data: {
        total: sampleImgs.length,
        data: sampleImgs,
      },
    });
    mockStore.deleteImgBySign = vi.fn().mockResolvedValue({ statusCode: 200 });
    mockStore.deleteAllIMG = vi.fn().mockResolvedValue({ statusCode: 200, data: {} });
    mockStore.getOrphanImgs = vi.fn().mockResolvedValue({
      statusCode: 200,
      data: { totalImages: 3, orphanCount: 1, totalBytes: 2048, items: [sampleImgs[2]] },
    });
    mockStore.deleteOrphanImgs = vi.fn().mockResolvedValue({
      statusCode: 200,
      data: { deletedSigns: ['sign-local-3'], skippedSigns: [], failedSigns: [] },
    });
    mockStore.searchArtclesByLink = vi.fn().mockResolvedValue({ statusCode: 200, data: [] });
    mockStore.lastUploadUrl = '';
    window.localStorage.clear();
    mockStore.showContextMenu = vi.fn();
    mockStore.modalConfirm = vi.fn();
    mockStore.modalInfo = vi.fn();
    mockStore.messageSuccess = vi.fn();
    mockStore.messageWarning = vi.fn();
    mockStore.messageError = vi.fn();
    mockStore.initialState = {
      user: { id: 0, permissions: ['all'] },
      version: 'prod',
    };
  });

  afterEach(() => {
    cleanup();
  });

  it('deletes the exact target sign even if clickItem changes before confirmation', async () => {
    render(<ImgPage />);
    await screen.findByTestId('static-img-card-sign-local-1');

    fireEvent.contextMenu(screen.getByTestId('static-img-card-sign-local-1'));
    fireEvent.click(screen.getByTestId('context-item-delete'));

    expect(mockStore.modalConfirm).toHaveBeenCalledTimes(1);
    const confirmConfig = mockStore.modalConfirm.mock.calls[0][0];

    // Switch clickItem to a different picgo image before confirming deletion.
    fireEvent.contextMenu(screen.getByTestId('static-img-card-sign-picgo-2'));

    await act(async () => {
      await confirmConfig.onOk?.();
    });

    expect(mockStore.deleteImgBySign).toHaveBeenCalledTimes(1);
    expect(mockStore.deleteImgBySign).toHaveBeenCalledWith('sign-local-1');
    expect(mockStore.messageSuccess).toHaveBeenCalledWith('删除成功！已彻底删除');
  });

  it('shows error feedback when single delete returns a non-200 statusCode', async () => {
    mockStore.deleteImgBySign.mockResolvedValueOnce({
      statusCode: 401,
      message: '演示站禁止删除图片！',
    });

    render(<ImgPage />);
    await screen.findByTestId('static-img-card-sign-local-1');

    fireEvent.contextMenu(screen.getByTestId('static-img-card-sign-local-1'));
    fireEvent.click(screen.getByTestId('context-item-delete'));

    const confirmConfig = mockStore.modalConfirm.mock.calls[0][0];
    await act(async () => {
      await confirmConfig.onOk?.();
    });

    expect(mockStore.deleteImgBySign).toHaveBeenCalledWith('sign-local-1');
    expect(mockStore.messageError).toHaveBeenCalledWith('演示站禁止删除图片！');
    expect(mockStore.messageSuccess).not.toHaveBeenCalled();
  });

  it('filters displayed images by filename and storage type and supports reset', async () => {
    render(<ImgPage />);
    await screen.findByTestId('static-img-card-sign-local-1');

    const searchInput = screen.getByLabelText('按文件名搜索');
    fireEvent.change(searchInput, { target: { value: 'banner' } });

    expect(screen.getByTestId('static-img-card-sign-local-1')).not.toBeNull();
    expect(screen.queryByTestId('static-img-card-sign-picgo-2')).toBeNull();
    expect(screen.queryByTestId('static-img-card-sign-local-3')).toBeNull();

    const storageSelect = screen.getByLabelText('按存储类型筛选');
    fireEvent.change(storageSelect, { target: { value: 'picgo' } });

    expect(screen.getByTestId('empty-state').textContent).toContain('未找到匹配的图片');

    fireEvent.click(screen.getByRole('button', { name: '重置筛选' }));
    expect(screen.getByTestId('static-img-card-sign-local-1')).not.toBeNull();
    expect(screen.getByTestId('static-img-card-sign-picgo-2')).not.toBeNull();
    expect(screen.getByTestId('static-img-card-sign-local-3')).not.toBeNull();
  });

  it('supports multi-select batch delete with confirmation and success feedback', async () => {
    render(<ImgPage />);
    await screen.findByTestId('static-img-card-sign-local-1');

    fireEvent.click(screen.getByLabelText('选择图片 banner-home.png'));
    fireEvent.click(screen.getByLabelText('选择图片 cover-oss.webp'));

    const batchDeleteBtn = screen.getByRole('button', {
      name: '批量删除 (2)',
    }) as HTMLButtonElement;
    expect(batchDeleteBtn.disabled).toBe(false);
    fireEvent.click(batchDeleteBtn);

    expect(mockStore.modalConfirm).toHaveBeenCalledTimes(1);
    const confirmConfig = mockStore.modalConfirm.mock.calls[0][0];
    expect(String(confirmConfig.title)).toContain('2 张图片');
    expect(String(confirmConfig.content)).toContain('OSS');

    await act(async () => {
      await confirmConfig.onOk?.();
    });

    expect(mockStore.deleteImgBySign).toHaveBeenCalledTimes(2);
    expect(mockStore.deleteImgBySign).toHaveBeenNthCalledWith(1, 'sign-local-1');
    expect(mockStore.deleteImgBySign).toHaveBeenNthCalledWith(2, 'sign-picgo-2');
    expect(mockStore.messageSuccess).toHaveBeenCalledWith(
      '成功删除 2 张图片！（OSS 存储中的文件不会被删除）',
    );
    await waitFor(() => {
      expect(mockStore.getImgs).toHaveBeenCalledTimes(2);
    });
  });

  it('reports partial failures during batch delete and keeps only failed items selected', async () => {
    mockStore.deleteImgBySign
      .mockResolvedValueOnce({ statusCode: 200 })
      .mockRejectedValueOnce(new Error('delete failed'));
    mockStore.getImgs
      .mockResolvedValueOnce({
        data: {
          total: sampleImgs.length,
          data: sampleImgs,
        },
      })
      .mockResolvedValueOnce({
        data: {
          total: 2,
          data: [sampleImgs[1], sampleImgs[2]],
        },
      });

    render(<ImgPage />);
    await screen.findByTestId('static-img-card-sign-local-1');

    fireEvent.click(screen.getByLabelText('选择图片 banner-home.png'));
    fireEvent.click(screen.getByLabelText('选择图片 cover-oss.webp'));
    fireEvent.click(screen.getByRole('button', { name: '批量删除 (2)' }));

    const confirmConfig = mockStore.modalConfirm.mock.calls[0][0];
    await act(async () => {
      await confirmConfig.onOk?.();
    });

    expect(mockStore.messageWarning).toHaveBeenCalledWith(
      '已删除 1 张图片，1 张删除失败，请重试。',
    );
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '批量删除 (1)' })).not.toBeNull();
    });
    expect((screen.getByLabelText('选择图片 cover-oss.webp') as HTMLInputElement).checked).toBe(
      true,
    );
  });

  it('reports error feedback when every batch delete request fails', async () => {
    mockStore.deleteImgBySign.mockRejectedValue(new Error('network error'));

    render(<ImgPage />);
    await screen.findByTestId('static-img-card-sign-local-1');

    fireEvent.click(screen.getByLabelText('选择图片 banner-home.png'));
    fireEvent.click(screen.getByRole('button', { name: '批量删除 (1)' }));

    const confirmConfig = mockStore.modalConfirm.mock.calls[0][0];
    await act(async () => {
      await confirmConfig.onOk?.();
    });

    expect(mockStore.messageError).toHaveBeenCalledWith('批量删除失败（共 1 张），请稍后重试！');
    expect(mockStore.messageSuccess).not.toHaveBeenCalled();
    expect((screen.getByLabelText('选择图片 banner-home.png') as HTMLInputElement).checked).toBe(
      true,
    );
  });

  it('batch deletes only currently visible filtered selections', async () => {
    render(<ImgPage />);
    await screen.findByTestId('static-img-card-sign-local-1');

    fireEvent.click(screen.getByLabelText('选择图片 banner-home.png'));
    fireEvent.click(screen.getByLabelText('选择图片 cover-oss.webp'));

    fireEvent.change(screen.getByLabelText('按存储类型筛选'), { target: { value: 'local' } });

    const batchDeleteBtn = screen.getByRole('button', { name: '批量删除 (1)' });
    fireEvent.click(batchDeleteBtn);

    const confirmConfig = mockStore.modalConfirm.mock.calls[0][0];
    await act(async () => {
      await confirmConfig.onOk?.();
    });

    expect(mockStore.deleteImgBySign).toHaveBeenCalledTimes(1);
    expect(mockStore.deleteImgBySign).toHaveBeenCalledWith('sign-local-1');
  });

  it('supports select-all for current visible items and clear selection', async () => {
    render(<ImgPage />);
    await screen.findByTestId('static-img-card-sign-local-1');

    fireEvent.click(screen.getByLabelText('全选当前'));
    expect(screen.getByRole('button', { name: '批量删除 (3)' })).not.toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '取消选择' }));
    expect((screen.getByRole('button', { name: '批量删除' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it('hides selection checkboxes and batch delete controls without delete permission', async () => {
    mockStore.initialState = {
      user: { id: 2, permissions: ['article:read'] },
      version: 'prod',
    };

    render(<ImgPage />);
    await screen.findByTestId('static-img-card-sign-local-1');

    expect(screen.queryByRole('button', { name: /批量删除/ })).toBeNull();
    expect(screen.queryByLabelText('选择图片 banner-home.png')).toBeNull();
  });

  it('ignores out-of-order responses when paging quickly', async () => {
    const createDeferred = <T,>() => {
      let resolve!: (value: T) => void;
      const promise = new Promise<T>((res) => {
        resolve = res;
      });
      return { promise, resolve };
    };
    const page1 = createDeferred<any>();
    const page2 = createDeferred<any>();
    mockStore.getImgs = vi.fn((page: number) => (page === 1 ? page1.promise : page2.promise));

    render(<ImgPage />);
    fireEvent.click(screen.getByRole('button', { name: 'next-page' }));

    await act(async () => {
      page2.resolve({
        data: {
          total: 2,
          data: [sampleImgs[1]],
        },
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    await screen.findByTestId('static-img-card-sign-picgo-2');

    await act(async () => {
      page1.resolve({
        data: {
          total: 2,
          data: [sampleImgs[0]],
        },
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByTestId('static-img-card-sign-picgo-2')).not.toBeNull();
    expect(screen.queryByTestId('static-img-card-sign-local-1')).toBeNull();
  });

  it('toggles upload watermark URL, exposes visible card actions, and scans/deletes orphan images', async () => {
    render(<ImgPage />);
    await screen.findByTestId('static-img-card-sign-local-1');

    // Visible action bar renders on every card without requiring right-click.
    expect(screen.getByTestId('static-img-actions-sign-local-1').textContent).toContain('链接');
    expect(screen.getByTestId('static-img-actions-sign-local-1').textContent).toContain('MD');

    // Toggling watermark updates upload URL query param.
    expect(screen.getByTestId('upload-btn').getAttribute('data-upload-url')).toBe(
      '/api/admin/img/upload?withWaterMark=true',
    );
    fireEvent.click(screen.getByLabelText('上传水印开关'));
    expect(screen.getByTestId('upload-btn').getAttribute('data-upload-url')).toBe(
      '/api/admin/img/upload?withWaterMark=false',
    );

    // Scanning orphans opens modal and cleans up selected signs.
    fireEvent.click(screen.getByTestId('scan-orphan-imgs-btn'));
    await waitFor(() => {
      expect(mockStore.getOrphanImgs).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByTestId('mock-modal').textContent).toContain('diagram-flow.svg');
    fireEvent.click(screen.getByRole('button', { name: '清理所选 (1)' }));
    await waitFor(() => {
      expect(mockStore.deleteOrphanImgs).toHaveBeenCalledWith(['sign-local-3']);
    });
  });
});
