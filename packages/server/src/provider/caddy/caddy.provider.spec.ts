import axios from 'axios';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { CaddyProvider } from './caddy.provider';

jest.mock('axios');
jest.mock('src/utils/sleep', () => ({
  sleep: jest.fn().mockResolvedValue(true),
}));

const mockedAxios = axios as jest.Mocked<typeof axios>;

describe('CaddyProvider', () => {
  const oldEnv = process.env['VANBLOG_CADDY_API_URL'];
  const oldManageHttpsEnv = process.env['VAN_BLOG_CADDY_MANAGE_HTTPS'];

  beforeEach(() => {
    mockedAxios.get.mockReset();
    mockedAxios.post.mockReset();
    mockedAxios.patch.mockReset();
    mockedAxios.delete.mockReset();
    process.env['VANBLOG_CADDY_API_URL'] = 'http://caddy:2019/';
    process.env['VAN_BLOG_CADDY_MANAGE_HTTPS'] = 'true';
  });

  afterAll(() => {
    if (oldEnv === undefined) {
      delete process.env['VANBLOG_CADDY_API_URL'];
    } else {
      process.env['VANBLOG_CADDY_API_URL'] = oldEnv;
    }
    if (oldManageHttpsEnv === undefined) {
      delete process.env['VAN_BLOG_CADDY_MANAGE_HTTPS'];
    } else {
      process.env['VAN_BLOG_CADDY_MANAGE_HTTPS'] = oldManageHttpsEnv;
    }
  });

  it('uses the configured Caddy API base URL with a 5s timeout on all requests', async () => {
    mockedAxios.delete.mockResolvedValue({ status: 200, data: {} });
    mockedAxios.get.mockResolvedValue({ data: { ok: true } } as any);
    mockedAxios.patch.mockResolvedValue({ status: 200, data: {} } as any);

    const provider = new CaddyProvider({
      getHttpsSetting: jest.fn().mockResolvedValue({ redirect: false }),
    } as any);

    await provider.init();
    expect(mockedAxios.delete).toHaveBeenCalledWith(
      'http://caddy:2019/config/apps/http/servers/srv1/listener_wrappers',
      { timeout: 5000 },
    );

    await provider.getConfig();
    await provider.getSubjects();
    await provider.getAutomaticDomains();
    await provider.updateSubjects(['example.com']);
    await provider.updateHttpsDomains(['example.com']);

    expect(mockedAxios.get).toHaveBeenCalledWith('http://caddy:2019/config', { timeout: 5000 });
    expect(mockedAxios.get).toHaveBeenCalledWith(
      'http://caddy:2019/config/apps/tls/automation/policies/subjects',
      { timeout: 5000 },
    );
    expect(mockedAxios.get).toHaveBeenCalledWith(
      'http://caddy:2019/config/apps/tls/certificates/automate',
      { timeout: 5000 },
    );
    expect(mockedAxios.patch).toHaveBeenCalledWith(
      'http://caddy:2019/config/apps/tls/automation/policies/0/subjects',
      ['example.com'],
      { timeout: 5000 },
    );
    expect(mockedAxios.patch).toHaveBeenCalledWith(
      'http://caddy:2019/config/apps/tls/certificates/automate',
      ['example.com'],
      { timeout: 5000 },
    );
  });

  it('toggles redirect against the configured API server', async () => {
    mockedAxios.delete.mockResolvedValue({ status: 200, data: {} });
    mockedAxios.post.mockResolvedValue({ status: 200, data: {} } as any);

    const provider = new CaddyProvider({
      getHttpsSetting: jest.fn().mockResolvedValue({ redirect: false }),
    } as any);

    await provider.setRedirect(true);

    expect(mockedAxios.post).toHaveBeenCalledWith(
      'http://caddy:2019/config/apps/http/servers/srv1/listener_wrappers',
      [{ wrapper: 'http_redirect' }],
      { timeout: 5000 },
    );
  });

  it('retries init until the Caddy API becomes reachable', async () => {
    mockedAxios.delete
      .mockRejectedValueOnce(new Error('ECONNREFUSED'))
      .mockResolvedValue({ status: 200, data: {} } as any);

    const provider = new CaddyProvider({
      getHttpsSetting: jest.fn().mockResolvedValue({ redirect: false }),
    } as any);

    await provider.init();

    expect(mockedAxios.delete).toHaveBeenCalledTimes(2);
  });

  it('skips https management when disabled', async () => {
    process.env['VAN_BLOG_CADDY_MANAGE_HTTPS'] = 'false';

    const provider = new CaddyProvider({
      getHttpsSetting: jest.fn().mockResolvedValue({ redirect: false }),
    } as any);

    await provider.init();

    expect(mockedAxios.delete).not.toHaveBeenCalled();
    expect(provider.isHttpsManagedByVanblog()).toBe(false);
  });

  it('reads only the trailing 256KB asynchronously without breaking UTF-8 sequences', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vanblog-caddy-log-'));
    const logPath = path.join(tempDir, 'caddy.log');
    try {
      const provider = new CaddyProvider({
        getHttpsSetting: jest.fn().mockResolvedValue({ redirect: false }),
      } as any);
      (provider as any).logFilePath = logPath;

      expect(await provider.getLog()).toBe('');

      fs.writeFileSync(logPath, '');
      expect(await provider.getLog()).toBe('');

      fs.writeFileSync(logPath, 'small-log-entry');
      expect(await provider.getLog()).toBe('small-log-entry');

      // Place complete 3-byte UTF-8 characters so the 256KB tail cut lands mid-character.
      const tailBytes = 256 * 1024;
      const prefix = Buffer.from('START_MARKER\n', 'utf-8');
      const filler = Buffer.alloc(1024, 'a');
      const multiByteChunk = Buffer.from('\u65e5\u5fd7\u5185\u5bb9'.repeat(Math.ceil((tailBytes + 100) / 12)), 'utf-8');
      const endMarker = Buffer.from('\nEND_MARKER', 'utf-8');
      const content = Buffer.concat([prefix, filler, multiByteChunk, endMarker]);
      fs.writeFileSync(logPath, content);

      const tail = await provider.getLog();
      expect(Buffer.byteLength(tail, 'utf-8')).toBeLessThanOrEqual(tailBytes);
      expect(tail).not.toContain('START_MARKER');
      expect(tail.endsWith('END_MARKER')).toBe(true);
      expect(tail).not.toContain('\uFFFD');
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
