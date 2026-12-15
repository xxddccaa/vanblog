import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { message } from 'antd';
import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mockState = {
  mobile: false,
  tokens: [] as any[],
  createTokenResponse: {
    statusCode: 200,
    data: 'tok_secret_123',
    scopes: ['content:read', 'pipeline:read', 'nav:write'],
    expiresIn: 7776000,
  },
  getAllApiTokens: vi.fn(async () => ({ data: mockState.tokens })),
  createApiToken: vi.fn(async () => mockState.createTokenResponse),
  deleteApiToken: vi.fn(async () => ({ statusCode: 200 })),
};

vi.mock('@/services/van-blog/api', () => ({
  getAllApiTokens: () => mockState.getAllApiTokens(),
  createApiToken: (vals: any) => mockState.createApiToken(vals),
  deleteApiToken: (id: string) => mockState.deleteApiToken(id),
}));

vi.mock('@/services/van-blog/useAdminResponsive', () => ({
  default: () => ({ mobile: mockState.mobile }),
}));

vi.mock('@/components/AdminMobileCardList', () => ({
  default: ({ items, emptyText, renderCard }: any) => (
    <div data-testid="mobile-card-list">
      {items.length ? items.map((item: any, idx: number) => <div key={item._id || idx}>{renderCard(item)}</div>) : emptyText}
    </div>
  ),
}));

vi.mock('@ant-design/pro-components', () => ({
  ProTable: ({ columns, request }: any) => {
    const [rows, setRows] = React.useState<any[]>([]);
    React.useEffect(() => {
      let active = true;
      request?.().then((res: any) => {
        if (active) {
          setRows(res?.data || []);
        }
      });
      return () => {
        active = false;
      };
    }, [request]);

    return (
      <table>
        <thead>
          <tr>
            {columns.map((col: any, idx: number) => (
              <th key={col.dataIndex || col.title || idx}>{col.title}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row: any, rIdx: number) => (
            <tr key={row._id || rIdx}>
              {columns.map((col: any, cIdx: number) => (
                <td key={col.dataIndex || col.title || cIdx}>
                  {col.render ? col.render(row[col.dataIndex], row, rIdx, { reload: vi.fn() }) : row[col.dataIndex]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    );
  },
  ModalForm: ({ trigger, children, onFinish }: any) => {
    const [open, setOpen] = React.useState(false);
    return (
      <div>
        <div onClick={() => setOpen(true)}>{trigger}</div>
        {open ? (
          <div data-testid="create-token-modal">
            {children}
            <button
              type="button"
              onClick={async () => {
                await onFinish?.({ name: 'mcp-bot', scopes: ['content:read', 'pipeline:read'] });
                setOpen(false);
              }}
            >
              提交Token
            </button>
          </div>
        ) : null}
      </div>
    );
  },
  ProFormText: ({ label }: any) => <div>{label}</div>,
  ProFormCheckbox: {
    Group: ({ label, options }: any) => (
      <div data-testid="scope-options">
        <span>{label}</span>
        {options?.map((opt: any) => <div key={opt.value}>{opt.label}</div>)}
      </div>
    ),
  },
}));

let TokenTab: React.ComponentType;
let API_TOKEN_SCOPE_OPTIONS: Array<{ label: string; value: string }>;
let SCOPE_META: Record<string, { label: string; color: string }>;
let buildMcpClientConfigJson: (originUrl: string, token: string) => string;

beforeAll(async () => {
  const mod = await import('./Token');
  TokenTab = mod.default;
  API_TOKEN_SCOPE_OPTIONS = mod.API_TOKEN_SCOPE_OPTIONS;
  SCOPE_META = mod.SCOPE_META;
  buildMcpClientConfigJson = mod.buildMcpClientConfigJson;
}, 60000);

describe('SystemConfig TokenTab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.mobile = false;
    mockState.tokens = [
      {
        _id: 'tok-1',
        name: 'mcp-bot',
        scopes: ['content:read', 'pipeline:read', 'pipeline:draft', 'nav:write'],
        expiresIn: 7776000,
        createdAt: '2026-12-10T08:00:00.000Z',
        lastUsedAt: '2026-12-14T01:02:03.000Z',
      },
      {
        _id: 'tok-2',
        name: 'unused-bot',
        scopes: ['content:write'],
        expiresIn: 7776000,
        createdAt: '2026-12-11T08:00:00.000Z',
      },
    ];
    vi.spyOn(message, 'success').mockImplementation((() => () => {}) as any);
    vi.spyOn(message, 'error').mockImplementation((() => () => {}) as any);
  });

  afterEach(() => {
    cleanup();
  });

  it('includes analytics:read, pipeline:read, pipeline:draft, and nav:write scopes with expected metadata', () => {
    const values = API_TOKEN_SCOPE_OPTIONS.map((item) => item.value);
    expect(values).toContain('analytics:read');
    expect(values).toContain('pipeline:read');
    expect(values).toContain('pipeline:draft');
    expect(values).toContain('nav:write');

    const contentWriteOption = API_TOKEN_SCOPE_OPTIONS.find((item) => item.value === 'content:write');
    expect(contentWriteOption?.label).toContain('发前脱敏预检');

    expect(SCOPE_META['analytics:read']).toEqual({ label: '数据洞察', color: 'magenta' });
    expect(SCOPE_META['pipeline:read']).toEqual({ label: '流水线只读', color: 'geekblue' });
    expect(SCOPE_META['pipeline:draft']).toEqual({ label: '流水线草稿', color: 'volcano' });
    expect(SCOPE_META['nav:write']).toEqual({ label: '导航管理', color: 'lime' });
  });

  it('renders lastUsedAt column on desktop and fallback text when unused', async () => {
    render(<TokenTab />);

    await waitFor(() => {
      expect(screen.getByText('最近使用')).toBeTruthy();
      expect(screen.getByText('暂未使用')).toBeTruthy();
    });
    expect(screen.getAllByText(/流水线只读 \(pipeline:read\)/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/流水线草稿 \(pipeline:draft\)/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/导航管理 \(nav:write\)/).length).toBeGreaterThan(0);
  });

  it('renders lastUsedAt metadata in mobile cards', async () => {
    mockState.mobile = true;
    render(<TokenTab />);

    await waitFor(() => {
      expect(screen.getByText(/最近使用：暂未使用/)).toBeTruthy();
      expect(screen.getByText(/最近使用：\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/)).toBeTruthy();
    });
  });

  it('builds and copies one-click MCP client JSON in the one-time token modal', async () => {
    const writeTextMock = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeTextMock },
    });

    render(<TokenTab />);
    fireEvent.click(screen.getByRole('button', { name: /新\s*建/ }));
    fireEvent.click(screen.getByRole('button', { name: '提交Token' }));

    await waitFor(() => {
      expect(screen.getByText('MCP 客户端配置（一键复制 JSON）：')).toBeTruthy();
    });

    const expectedJson = buildMcpClientConfigJson(window.location.origin, 'tok_secret_123');
    const parsed = JSON.parse(expectedJson);
    expect(parsed.mcpServers.vanblog.env).toEqual({
      VANBLOG_URL: window.location.origin,
      VANBLOG_TOKEN: 'tok_secret_123',
    });

    fireEvent.click(screen.getByRole('button', { name: '一键复制 JSON' }));
    await waitFor(() => {
      expect(writeTextMock).toHaveBeenCalledWith(expectedJson);
    });
  });

  it('falls back to execCommand copy when navigator.clipboard rejects', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: vi.fn(async () => {
          throw new Error('blocked');
        }),
      },
    });
    const execCommandMock = vi.fn(() => true);
    Object.defineProperty(document, 'execCommand', {
      configurable: true,
      value: execCommandMock,
    });

    render(<TokenTab />);
    fireEvent.click(screen.getByRole('button', { name: /新\s*建/ }));
    fireEvent.click(screen.getByRole('button', { name: '提交Token' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: '一键复制 JSON' })).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: '一键复制 JSON' }));
    await waitFor(() => {
      expect(execCommandMock).toHaveBeenCalledWith('copy');
      expect(message.success).toHaveBeenCalledWith('已复制 MCP 客户端配置 JSON');
    });
  });
});
