import { Injectable, Logger } from '@nestjs/common';
import axios from 'axios';
import * as fs from 'fs';
import { config } from 'src/config';
import { withRetry } from 'src/utils/retry';
import { SettingProvider } from '../setting/setting.provider';
const CADDY_API_TIMEOUT_MS = 5000;
const CADDY_LOG_PATH = '/var/log/caddy.log';
const CADDY_MAX_LOG_READ_BYTES = 256 * 1024;

@Injectable()
export class CaddyProvider {
  subjects: string[] = [];
  logger = new Logger(CaddyProvider.name);
  private readonly logFilePath = CADDY_LOG_PATH;
  private readonly maxLogReadBytes = CADDY_MAX_LOG_READ_BYTES;
  private readonly apiTimeoutMs = CADDY_API_TIMEOUT_MS;
  private readonly apiBaseUrl = (
    process.env['VANBLOG_CADDY_API_URL'] ||
    (process.env.NODE_ENV === 'production' ? 'http://caddy:2019' : 'http://127.0.0.1:2019')
  ).replace(/\/$/, '');
  constructor(private readonly settingProvider: SettingProvider) {}
  isHttpsManagedByVanblog() {
    const rawValue = process.env['VAN_BLOG_CADDY_MANAGE_HTTPS'] ?? config.caddyManageHttps;
    return rawValue === true || rawValue === 'true';
  }
  async init() {
    if (!this.isHttpsManagedByVanblog()) {
      this.logger.log('已关闭内置 Caddy HTTPS 管理，仅保留反向代理能力');
      return;
    }
    try {
      const configInDB = await this.settingProvider.getHttpsSetting();
      await withRetry(
        async () => {
          const result = await this.setRedirect(!!configInDB?.redirect);
          if (result === false) {
            throw new Error('同步 Caddy HTTPS 重定向配置失败');
          }
        },
        {
          attempts: 20,
          delayMs: 3000,
          logger: this.logger,
          description: '同步 Caddy 配置',
        },
      );
      this.logger.log(
        `初始化 caddy 配置完成！https 自动重定向已${configInDB?.redirect ? '开启' : '关闭'}`,
      );
    } catch (err) {
      this.logger.error(`初始化 caddy 配置失败：${err?.message || err}`);
    }
  }
  clearLog() {
    try {
      fs.writeFileSync('/var/log/caddy.log', '');
    } catch (err) {}
  }
  async addSubject(domain: string) {
    if (!this.subjects.includes(domain)) {
      this.subjects.push(domain);
      await this.updateSubjects(this.subjects);
    }
  }

  async setRedirect(redirect: boolean) {
    if (!this.isHttpsManagedByVanblog()) {
      this.logger.warn('内置 Caddy HTTPS 管理未开启，忽略自动重定向配置');
      return false;
    }
    if (!redirect) {
      try {
        await axios.delete(`${this.apiBaseUrl}/config/apps/http/servers/srv1/listener_wrappers`, {
          timeout: this.apiTimeoutMs,
        });
        this.logger.log('https 自动重定向已关闭');
        return '关闭成功！';
      } catch (err) {
        if (err?.response?.status === 404) {
          this.logger.log('https 自动重定向已关闭');
          return '关闭成功！';
        }
        this.logger.error('关闭 https 自动重定向失败');
        return false;
      }
    } else {
      try {
        await axios.post(
          `${this.apiBaseUrl}/config/apps/http/servers/srv1/listener_wrappers`,
          [
            {
              wrapper: 'http_redirect',
            },
          ],
          { timeout: this.apiTimeoutMs },
        );
        this.logger.log('https 自动重定向已开启');
        return '开启成功！';
      } catch (err) {
        this.logger.error('开启 https 自动重定向失败');
        return false;
      }
    }
  }

  async getSubjects() {
    try {
      const res = await axios.get(`${this.apiBaseUrl}/config/apps/tls/automation/policies/subjects`, {
        timeout: this.apiTimeoutMs,
      });
      return res?.data;
    } catch (err) {
      this.logger.error('更新 subjects 失败，通过 IP 进行 https 访问可能受限');
    }
  }
  async getAutomaticDomains() {
    try {
      const res = await axios.get(`${this.apiBaseUrl}/config/apps/tls/certificates/automate`, {
        timeout: this.apiTimeoutMs,
      });
      return res?.data;
    } catch (err) {
      this.logger.warn(`Failed to fetch Caddy automatic domains: ${err?.message || err}`);
    }
  }

  async updateSubjects(domains: string[]) {
    try {
      const res = await axios.patch(
        `${this.apiBaseUrl}/config/apps/tls/automation/policies/0/subjects`,
        domains,
        { timeout: this.apiTimeoutMs },
      );
      if (res.status == 200) {
        return true;
      }
    } catch (err) {
      this.logger.warn(
        `Failed to update Caddy TLS subjects: ${err?.data?.error || err?.message || err}`,
      );
    }
    return false;
  }
  async applyHttpsChange(domains: string[]) {
    return await this.updateHttpsDomains([...domains, ...this.subjects]);
  }

  async updateHttpsDomains(domains: string[]) {
    try {
      const res = await axios.patch(
        `${this.apiBaseUrl}/config/apps/tls/certificates/automate`,
        domains,
        { timeout: this.apiTimeoutMs },
      );
      if (res.status == 200) {
        return true;
      }
    } catch (err) {
      this.logger.warn(`Failed to update Caddy HTTPS domains: ${err?.message || err}`);
    }
    return false;
  }
  async getConfig() {
    try {
      const res = await axios.get(`${this.apiBaseUrl}/config`, {
        timeout: this.apiTimeoutMs,
      });
      return res?.data;
    } catch (err) {
      this.logger.warn(`Failed to fetch Caddy config: ${err?.message || err}`);
    }
  }
  async getLog() {
    let fileHandle: fs.promises.FileHandle | undefined;
    try {
      fileHandle = await fs.promises.open(this.logFilePath, 'r');
      const stat = await fileHandle.stat();
      if (stat.size <= 0) {
        return '';
      }
      const bytesToRead = Math.min(stat.size, this.maxLogReadBytes);
      const startPosition = stat.size - bytesToRead;
      const buffer = Buffer.allocUnsafe(bytesToRead);
      let totalRead = 0;
      while (totalRead < bytesToRead) {
        const { bytesRead } = await fileHandle.read(
          buffer,
          totalRead,
          bytesToRead - totalRead,
          startPosition + totalRead,
        );
        if (bytesRead === 0) {
          break;
        }
        totalRead += bytesRead;
      }
      const chunk = buffer.subarray(0, totalRead);
      if (startPosition === 0) {
        return chunk.toString('utf-8');
      }
      // Skip leading UTF-8 continuation bytes so tail slicing never starts mid-character.
      let offset = 0;
      while (offset < chunk.length && (chunk[offset] & 0xc0) === 0x80) {
        offset += 1;
      }
      return chunk.subarray(offset).toString('utf-8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
        this.logger.warn(`Failed to read Caddy log: ${err?.message || err}`);
      }
      return '';
    } finally {
      if (fileHandle) {
        try {
          await fileHandle.close();
        } catch (closeErr) {
          this.logger.warn(`Failed to close Caddy log handle: ${closeErr?.message || closeErr}`);
        }
      }
    }
  }
}
