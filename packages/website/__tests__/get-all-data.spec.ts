import { afterEach, describe, expect, it, vi } from 'vitest';

const originalFetch = globalThis.fetch;

async function loadGetAllData() {
  vi.resetModules();
  return await import('../api/getAllData');
}

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
});

describe('getAllData server and browser API helpers', () => {
  it('constructs absolute server URLs for getAllIcons and getIconByName on the server', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('VAN_BLOG_SERVER_URL', 'http://server:3000');
    delete (globalThis as any).window;

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        json: async () => ({
          statusCode: 200,
          data: [{ name: 'github', type: 'preset', iconUrl: '/github.svg' }],
        }),
      })
      .mockResolvedValueOnce({
        json: async () => ({
          statusCode: 200,
          data: { name: 'my icon', type: 'custom', iconUrl: '/my-icon.svg' },
        }),
      });
    globalThis.fetch = fetchMock as any;

    const { getAllIcons, getIconByName } = await loadGetAllData();
    const icons = await getAllIcons();
    const icon = await getIconByName('my icon');

    expect(icons).toHaveLength(1);
    expect(icons[0].name).toBe('github');
    expect(icon?.name).toBe('my icon');
    expect(fetchMock.mock.calls[0][0]).toBe('http://server:3000/api/public/icon');
    expect(fetchMock.mock.calls[1][0]).toBe('http://server:3000/api/public/icon/my%20icon');
  });

  it('uses relative browser URLs for getAllIcons and getIconByName when window is present', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('NEXT_PUBLIC_BASE_URL', '');
    vi.stubGlobal('window', {
      location: { origin: 'https://blog.example.com' },
    });

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        json: async () => ({ statusCode: 200, data: [] }),
      })
      .mockResolvedValueOnce({
        json: async () => ({ statusCode: 200, data: null }),
      });
    globalThis.fetch = fetchMock as any;

    const { getAllIcons, getIconByName } = await loadGetAllData();
    await getAllIcons();
    await getIconByName('github');

    expect(fetchMock.mock.calls[0][0]).toBe('/api/public/icon');
    expect(fetchMock.mock.calls[1][0]).toBe('/api/public/icon/github');
  });

  it('logs clean English fallback messages during build when custom page endpoints are unreachable', async () => {
    vi.stubEnv('isBuild', 't');
    delete (globalThis as any).window;
    globalThis.fetch = vi.fn().mockRejectedValue(new Error('ECONNREFUSED')) as any;
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

    const { getAllCustomPages, getCustomPageByPath } = await loadGetAllData();

    expect(await getAllCustomPages()).toEqual([]);
    expect(await getCustomPageByPath('/demo')).toBeNull();
    expect(logSpy).toHaveBeenCalledWith('Failed to connect, using default values');
    for (const [message] of logSpy.mock.calls) {
      expect(String(message)).not.toContain('\ufffd');
    }
  });
});
