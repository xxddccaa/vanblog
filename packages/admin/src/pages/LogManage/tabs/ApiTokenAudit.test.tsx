import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Modal } from 'antd';
import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mockState = {
  mobile: false,
  getLog: vi.fn(async (_type?: any, _page?: any, _pageSize?: any, _filters?: any) => ({
    data: {
      data: [
        {
          time: '2026-12-14T03:00:00.000Z',
          event: 'apiToken',
          tokenName: 'mcp-bot',
          method: 'POST',
          path: '/api/admin/article',
          routeKey: 'post-/api/admin/article',
          target: 'article#42',
          scopes: ['content:read', 'content:write'],
          success: true,
          statusCode: 200,
          ip: '127.0.0.1',
        },
        {
          time: '2026-12-14T03:05:00.000Z',
          event: 'apiToken',
          tokenName: 'ci-bot',
          method: 'DELETE',
          path: '/api/admin/draft/9',
          routeKey: 'delete-/api/admin/draft/:id',
          scopes: ['content:write'],
          success: false,
          statusCode: 403,
          error: 'Forbidden',
        },
      ],
      total: 2,
    },
  })),
};

vi.mock('@/services/van-blog/api', () => ({
  getLog: (type: any, page: any, pageSize: any, filters: any) =>
    mockState.getLog(type, page, pageSize, filters),
}));

vi.mock('@/services/van-blog/useAdminResponsive', () => ({
  default: () => ({ mobile: mockState.mobile }),
}));

vi.mock('@/components/AdminMobileCardList', () => ({
  default: ({ items, emptyText, renderCard }: any) => (
    <div data-testid="mobile-card-list">
      {items.length ? items.map((item: any, idx: number) => <div key={idx}>{renderCard(item)}</div>) : emptyText}
    </div>
  ),
}));

vi.mock('@ant-design/pro-components', () => ({
  ProTable: ({ columns, request, toolBarRender, params, actionRef }: any) => {
    const [rows, setRows] = React.useState<any[]>([]);
    const paramsRef = React.useRef(params);
    paramsRef.current = params;

    const runRequest = React.useCallback(() => {
      request?.({ current: 1, pageSize: 20, ...(paramsRef.current || {}) }).then((res: any) => {
        setRows(res?.data || []);
      });
    }, [request]);

    React.useEffect(() => {
      if (actionRef) {
        actionRef.current = {
          reload: () => runRequest(),
        };
      }
      runRequest();
    }, [actionRef, runRequest, params?.tokenName, params?.method]);

    return (
      <div>
        <div data-testid="protable-toolbar">{toolBarRender?.()}</div>
        <table>
          <thead>
            <tr>
              {columns.map((col: any, idx: number) => (
                <th key={col.key || col.dataIndex || idx}>{col.title}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row: any, rIdx: number) => (
              <tr key={rIdx}>
                {columns.map((col: any, cIdx: number) => (
                  <td key={col.key || col.dataIndex || cIdx}>
                    {col.render ? col.render(row[col.dataIndex], row, rIdx) : row[col.dataIndex]}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  },
}));

let ApiTokenAudit: React.ComponentType;

beforeAll(async () => {
  ApiTokenAudit = (await import('./ApiTokenAudit')).default;
}, 60000);

describe('LogManage ApiTokenAudit tab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.mobile = false;
  });

  afterEach(() => {
    cleanup();
  });

  it('loads apiToken audit logs on desktop and opens detail modal', async () => {
    const modalInfoSpy = vi.spyOn(Modal, 'info').mockImplementation((() => ({ destroy: vi.fn(), update: vi.fn() })) as any);

    render(<ApiTokenAudit />);

    await waitFor(() => {
      expect(mockState.getLog).toHaveBeenCalledWith('apiToken', 1, 20, {
        tokenName: '',
        method: '',
      });
      expect(screen.getByText('mcp-bot')).toBeTruthy();
      expect(screen.getByText('/api/admin/article')).toBeTruthy();
      expect(screen.getByText('article#42')).toBeTruthy();
      expect(screen.getByText('成功')).toBeTruthy();
      expect(screen.getByText('失败')).toBeTruthy();
    });

    const detailLinks = screen.getAllByText('详情');
    // First "详情" is the column header, second is the first row action link.
    fireEvent.click(detailLinks[1]);
    expect(modalInfoSpy).toHaveBeenCalledTimes(1);
    const modalConfig = modalInfoSpy.mock.calls[0][0];
    expect(modalConfig.title).toBe('Token 审计详情');
  });

  it('passes tokenName filter when searching', async () => {
    render(<ApiTokenAudit />);

    await waitFor(() => {
      expect(mockState.getLog).toHaveBeenCalledTimes(1);
    });

    const input = screen.getByPlaceholderText('按 Token 名称筛选');
    fireEvent.change(input, { target: { value: 'mcp-bot' } });
    fireEvent.click(screen.getByRole('button', { name: /查\s*询/ }));

    await waitFor(() => {
      expect(mockState.getLog).toHaveBeenLastCalledWith('apiToken', 1, 20, {
        tokenName: 'mcp-bot',
        method: '',
      });
    });
  });

  it('renders mobile cards and reloads on filter reset', async () => {
    mockState.mobile = true;
    render(<ApiTokenAudit />);

    await waitFor(() => {
      expect(screen.getByTestId('mobile-card-list')).toBeTruthy();
      expect(screen.getByText('路径：/api/admin/article')).toBeTruthy();
      expect(screen.getByText('目标：article#42')).toBeTruthy();
    });

    const input = screen.getByPlaceholderText('按 Token 名称筛选');
    fireEvent.change(input, { target: { value: 'ci-bot' } });
    fireEvent.click(screen.getByRole('button', { name: /查\s*询/ }));

    await waitFor(() => {
      expect(mockState.getLog).toHaveBeenLastCalledWith('apiToken', 1, 20, {
        tokenName: 'ci-bot',
        method: '',
      });
    });

    fireEvent.click(screen.getByRole('button', { name: /重\s*置/ }));
    await waitFor(() => {
      expect(mockState.getLog).toHaveBeenLastCalledWith('apiToken', 1, 20, {
        tokenName: '',
        method: '',
      });
    });
  });

  it('triggers filtered query when method select changes', async () => {
    render(<ApiTokenAudit />);

    await waitFor(() => {
      expect(mockState.getLog).toHaveBeenCalledTimes(1);
    });

    const combobox = screen.getByRole('combobox');
    fireEvent.mouseDown(combobox);
    const postOptions = await screen.findAllByText('POST');
    const dropdownOption = postOptions.find((el) =>
      el.classList.contains('ant-select-item-option-content'),
    );
    expect(dropdownOption).toBeTruthy();
    fireEvent.click(dropdownOption!);

    await waitFor(() => {
      expect(mockState.getLog).toHaveBeenLastCalledWith('apiToken', 1, 20, {
        tokenName: '',
        method: 'POST',
      });
    });
  });
});
