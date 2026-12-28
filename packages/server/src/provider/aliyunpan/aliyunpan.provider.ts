import { BadRequestException, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { spawn } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { config } from 'src/config';

const CONTROL_CHAR_PATTERN = /[\x00-\x1f\x7f]/;
const MAX_CLI_OUTPUT_BYTES = 1024 * 1024;

function appendBoundedOutput(current: string, chunk: string, maxBytes = MAX_CLI_OUTPUT_BYTES): string {
  if (Buffer.byteLength(current, 'utf8') >= maxBytes) {
    return current;
  }
  const combined = current + chunk;
  if (Buffer.byteLength(combined, 'utf8') <= maxBytes) {
    return combined;
  }
  return Buffer.from(combined, 'utf8').subarray(0, maxBytes).toString('utf8');
}

export function resolveAliyunpanConfigDir(
  env: NodeJS.ProcessEnv = process.env,
  homeDir: string = os.homedir(),
): string {
  const configured = env.ALIYUNPAN_CONFIG_DIR?.trim() || env.VANBLOG_ALIYUNPAN_CONFIG_DIR?.trim();
  if (configured) {
    return path.resolve(configured);
  }
  const xdgConfigHome = env.XDG_CONFIG_HOME?.trim();
  if (xdgConfigHome) {
    return path.join(path.resolve(xdgConfigHome), 'aliyunpan');
  }
  return path.join(homeDir, '.config', 'aliyunpan');
}

export function getAllowedAliyunpanLocalRoots(): string[] {
  const roots = [path.resolve(config.staticPath), path.resolve(config.log, 'backups')];
  return Array.from(new Set(roots));
}

function isPathWithinRoot(targetPath: string, rootPath: string): boolean {
  const relative = path.relative(rootPath, targetPath);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

function resolveCanonicalPath(targetPath: string): string {
  const resolved = path.resolve(targetPath);
  const trailingSegments: string[] = [];
  let current = resolved;

  while (true) {
    try {
      const realCurrent = fs.realpathSync(current);
      return trailingSegments.length > 0
        ? path.join(realCurrent, ...trailingSegments.reverse())
        : realCurrent;
    } catch (error: any) {
      if (error?.code !== 'ENOENT' && error?.code !== 'ENOTDIR') {
        throw new BadRequestException('本地同步路径不可访问或包含非法软链接');
      }
      // Reject dangling symlinks rather than treating them as ordinary missing paths.
      try {
        const stat = fs.lstatSync(current);
        if (stat.isSymbolicLink()) {
          throw new BadRequestException('本地同步路径包含非法软链接');
        }
      } catch (lstatError: any) {
        if (lstatError instanceof BadRequestException) {
          throw lstatError;
        }
        if (lstatError?.code !== 'ENOENT' && lstatError?.code !== 'ENOTDIR') {
          throw new BadRequestException('本地同步路径不可访问或包含非法软链接');
        }
      }

      const parent = path.dirname(current);
      if (parent === current) {
        return resolved;
      }
      trailingSegments.push(path.basename(current));
      current = parent;
    }
  }
}

export function validateAliyunpanLocalPath(
  localPath: string,
  options?: { mustExist?: boolean },
): string {
  const trimmed = String(localPath || '').trim();
  if (!trimmed) {
    throw new BadRequestException('同步路径不能为空');
  }
  if (
    trimmed.startsWith('-') ||
    CONTROL_CHAR_PATTERN.test(trimmed) ||
    !path.isAbsolute(trimmed) ||
    trimmed.split(/[\\/]/).includes('..')
  ) {
    throw new BadRequestException('本地同步路径不合法');
  }

  const resolvedTarget = path.resolve(trimmed);
  const allowedRoots = getAllowedAliyunpanLocalRoots();
  const canonicalRoots = allowedRoots.map((root) => resolveCanonicalPath(root));

  // Reject out-of-bounds paths before probing target filesystem entries.
  const withinAllowedLexically =
    allowedRoots.some((root) => isPathWithinRoot(resolvedTarget, root)) ||
    canonicalRoots.some((root) => isPathWithinRoot(resolvedTarget, root));
  if (!withinAllowedLexically) {
    throw new BadRequestException('本地同步路径超出允许目录范围');
  }

  let realTarget: string;
  if (options?.mustExist) {
    try {
      realTarget = fs.realpathSync(resolvedTarget);
    } catch (error: any) {
      if (error?.code === 'ENOENT') {
        try {
          if (fs.lstatSync(resolvedTarget).isSymbolicLink()) {
            throw new BadRequestException('本地同步路径包含非法软链接');
          }
        } catch (lstatError: any) {
          if (lstatError instanceof BadRequestException) {
            throw lstatError;
          }
        }
        throw new Error(`Local path does not exist: ${resolvedTarget}`);
      }
      throw new BadRequestException('本地同步路径不可访问或包含非法软链接');
    }
  } else {
    realTarget = resolveCanonicalPath(resolvedTarget);
  }

  if (!canonicalRoots.some((root) => isPathWithinRoot(realTarget, root))) {
    throw new BadRequestException('本地同步路径超出允许目录范围');
  }

  return realTarget;
}

export function validateAliyunpanPanPath(panPath: string): string {
  const trimmed = String(panPath || '').trim();
  if (!trimmed) {
    throw new BadRequestException('同步路径不能为空');
  }
  if (
    trimmed.startsWith('-') ||
    !trimmed.startsWith('/') ||
    trimmed.includes('\\') ||
    CONTROL_CHAR_PATTERN.test(trimmed)
  ) {
    throw new BadRequestException('云盘同步路径不合法');
  }
  const segments = trimmed.split('/').filter((segment) => segment.length > 0);
  if (segments.some((segment) => segment === '.' || segment === '..')) {
    throw new BadRequestException('云盘同步路径不合法');
  }
  return trimmed;
}

@Injectable()
export class AliyunpanProvider implements OnModuleDestroy {
  private readonly logger = new Logger(AliyunpanProvider.name);
  private readonly configDir = resolveAliyunpanConfigDir();
  private readonly configFile = path.join(this.configDir, 'config.json');
  private readonly commandTimeoutMs = 3 * 60 * 60 * 1000;
  private readonly shortCommandTimeoutMs = 30 * 1000;

  onModuleDestroy() {
    if (this.loginProcess) {
      try {
        this.loginProcess.kill?.();
      } catch {
        // Ignore shutdown kill errors for already-exited login helpers.
      }
      this.loginProcess = null;
    }
  }

  private redactSensitiveCliOutput(output: string) {
    return String(output || '')
      .replace(/https:\/\/openapi\.alipan\.com[^\s\n]+/g, '[REDACTED_LOGIN_URL]')
      .trim();
  }

  private async runAliyunpanCommand(
    args: string[],
    timeoutMs = this.commandTimeoutMs,
  ): Promise<{ stdout: string; stderr: string }> {
    return await new Promise((resolve, reject) => {
      const child = spawn('aliyunpan', args, {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      let settled = false;

      const finish = (handler: () => void) => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timeout);
        handler();
      };

      const timeout = setTimeout(() => {
        child.kill('SIGTERM');
        finish(() => reject(new Error('阿里云盘命令执行超时')));
      }, timeoutMs);

      child.stdout.on('data', (data) => {
        stdout = appendBoundedOutput(stdout, data.toString());
      });
      child.stderr.on('data', (data) => {
        stderr = appendBoundedOutput(stderr, data.toString());
      });
      child.on('error', (error) => {
        finish(() => reject(error));
      });
      child.on('close', (code) => {
        finish(() => {
          if (code === 0) {
            resolve({ stdout, stderr });
            return;
          }
          reject(new Error(stderr.trim() || stdout.trim() || `aliyunpan 退出码: ${code}`));
        });
      });
    });
  }

  // 获取登录状态
  async getLoginStatus(): Promise<{ isLoggedIn: boolean; userInfo?: any }> {
    try {
      const { stdout } = await this.runAliyunpanCommand(['who'], this.shortCommandTimeoutMs);

      if (stdout.includes('未登录账号')) {
        return { isLoggedIn: false };
      }

      // 解析用户信息
      const userInfo = this.parseUserInfo(stdout);
      return { isLoggedIn: true, userInfo };
    } catch (error) {
      this.logger.error('Failed to get Aliyunpan login status:', error.message);
      return { isLoggedIn: false };
    }
  }

  private loginProcess: any = null;

  // 生成登录链接并启动登录进程
  async generateLoginUrl(): Promise<{ loginUrl?: string; error?: string }> {
    try {
      // 如果已有登录进程在运行，先清理
      if (this.loginProcess) {
        this.loginProcess.kill();
        this.loginProcess = null;
      }

      const child = spawn('aliyunpan', ['login'], {
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      this.loginProcess = child;

      return await new Promise((resolve) => {
        let loginUrl = '';
        let settled = false;

        const cleanupProcess = () => {
          if (this.loginProcess === child) {
            this.loginProcess = null;
          }
        };

        const finish = (result: { loginUrl?: string; error?: string }) => {
          if (settled) {
            return;
          }
          settled = true;
          clearTimeout(timeout);
          resolve(result);
        };

        const timeout = setTimeout(() => {
          child.kill();
          cleanupProcess();
          finish({ error: '获取登录链接超时' });
        }, 15000);

        child.stdin?.on?.('error', (error: Error) => {
          this.logger.error(`aliyunpan login stdin error: ${error.message}`);
        });

        child.on('error', (error: Error) => {
          this.logger.error(`aliyunpan login process error: ${error.message}`);
          cleanupProcess();
          finish({ error: `启动登录进程失败: ${error.message}` });
        });

        child.stdout.on('data', (data) => {
          const output = data.toString();
          const sanitizedOutput = this.redactSensitiveCliOutput(output);
          if (sanitizedOutput) {
            this.logger.log(`aliyunpan login output received: ${sanitizedOutput}`);
          }

          // Extract login URL from stdout
          const urlMatch = output.match(/(https:\/\/openapi\.alipan\.com[^\s\n]+)/);
          if (urlMatch && !loginUrl) {
            loginUrl = urlMatch[1];
            // Keep child alive until completeLogin sends the newline confirmation.
            finish({ loginUrl });
          }
        });

        child.stderr.on('data', (data) => {
          const error = data.toString();
          this.logger.error(
            `aliyunpan login error: ${this.redactSensitiveCliOutput(error) || 'unknown error'}`,
          );
          if (!settled) {
            child.kill();
            cleanupProcess();
            finish({ error: `登录进程错误: ${error}` });
          }
        });

        child.on('exit', (code) => {
          this.logger.log(`aliyunpan login process exited with code: ${code}`);
          cleanupProcess();

          if (!loginUrl) {
            finish({ error: '登录进程异常退出' });
          }
        });
      });
    } catch (error) {
      this.logger.error('Failed to start Aliyunpan login process:', error.message);
      return { error: error.message };
    }
  }

    // 完成登录（向已存在的登录进程发送回车键）
  async completeLogin(): Promise<{ success: boolean; message: string }> {
    try {
      if (!this.loginProcess) {
        return { success: false, message: '没有活跃的登录进程，请先点击"登录阿里云盘"' };
      }

      // 检查进程是否还存在且stdin可用
      if (!this.loginProcess.stdin || this.loginProcess.stdin.destroyed) {
        this.loginProcess = null;
        return { success: false, message: '登录进程已失效，请重新开始登录' };
      }

      this.logger.log('Sending enter key to Aliyunpan login process');
      this.loginProcess.stdin.write('\n');
      
      // 等待一段时间让登录完成
      await new Promise(resolve => setTimeout(resolve, 3000));
      
      // 检查登录状态
      const status = await this.getLoginStatus();
      
      // 清理登录进程
      if (this.loginProcess) {
        this.loginProcess.kill();
        this.loginProcess = null;
      }

      if (status.isLoggedIn) {
        return { success: true, message: '登录成功' };
      } else {
        return { success: false, message: '登录未完成，请确保已在浏览器中完成扫码后再点击"完成登录"' };
      }
    } catch (error) {
      this.logger.error('Failed to complete Aliyunpan login:', error.message);
      if (this.loginProcess) {
        this.loginProcess.kill();
        this.loginProcess = null;
      }
      return { success: false, message: error.message };
    }
  }

  // 检查登录完成状态
  async checkLoginCompletion(): Promise<{ isCompleted: boolean; userInfo?: any }> {
    try {
      const status = await this.getLoginStatus();
      return {
        isCompleted: status.isLoggedIn,
        userInfo: status.userInfo
      };
    } catch (error) {
      this.logger.error('Failed to check Aliyunpan login completion:', error.message);
      return { isCompleted: false };
    }
  }

  // 退出登录
  async logout(): Promise<{ success: boolean; message: string }> {
    try {
      return await new Promise((resolve) => {
        const logoutProcess = spawn('aliyunpan', ['logout'], {
          stdio: ['pipe', 'pipe', 'pipe'],
        });

        let output = '';
        let settled = false;

        const finish = (result: { success: boolean; message: string }) => {
          if (settled) {
            return;
          }
          settled = true;
          clearTimeout(timeout);
          resolve(result);
        };

        const timeout = setTimeout(() => {
          logoutProcess.kill();
          finish({ success: false, message: '退出登录超时' });
        }, 10000);

        logoutProcess.stdin?.on?.('error', (error: Error) => {
          this.logger.error(`aliyunpan logout stdin error: ${error.message}`);
        });

        logoutProcess.on('error', (error: Error) => {
          this.logger.error(`aliyunpan logout process error: ${error.message}`);
          finish({ success: false, message: `退出登录失败: ${error.message}` });
        });

        logoutProcess.stdout.on('data', (data) => {
          const text = data.toString();
          output = appendBoundedOutput(output, text);
          const sanitizedText = this.redactSensitiveCliOutput(text);
          if (sanitizedText) {
            this.logger.log(`aliyunpan logout output received: ${sanitizedText}`);
          }

          // 如果看到确认提示，自动发送 'y'
          if (text.includes('? (y/n)') || text.includes('(y/n) >')) {
            this.logger.log('Sending logout confirmation');
            logoutProcess.stdin.write('y\n');
          }
        });

        logoutProcess.stderr.on('data', (data) => {
          const error = data.toString();
          this.logger.error(
            `aliyunpan logout error: ${this.redactSensitiveCliOutput(error) || 'unknown error'}`,
          );
          if (!settled) {
            logoutProcess.kill();
            finish({ success: false, message: `退出登录错误: ${error}` });
          }
        });

        logoutProcess.on('exit', (code) => {
          this.logger.log(`aliyunpan logout process exited with code: ${code}`);

          if (code === 0 || output.includes('退出用户成功')) {
            finish({ success: true, message: '退出登录成功' });
          } else {
            finish({ success: false, message: '退出登录失败' });
          }
        });
      });
    } catch (error) {
      this.logger.error('Failed to log out from Aliyunpan:', error.message);
      return { success: false, message: error.message };
    }
  }

  // 执行同步备份
  async executeSync(localPath: string, panPath: string): Promise<{ success: boolean; message: string }> {
    try {
      const safeLocalPath = validateAliyunpanLocalPath(localPath, { mustExist: true });
      const safePanPath = validateAliyunpanPanPath(panPath);

      this.logger.log(`Running Aliyunpan upload: local=${safeLocalPath}, pan=${safePanPath}`);

      const { stdout, stderr } = await this.runAliyunpanCommand([
        'upload',
        '--skip',
        '--',
        safeLocalPath,
        safePanPath,
      ]);

      this.logger.log(`Upload output: ${stdout}`);
      if (stderr) {
        this.logger.warn(`Upload warning: ${stderr}`);
      }

      // 解析上传结果，提取关键信息
      let resultMessage = '阿里云盘上传完成';
      if (stdout.includes('上传结束')) {
        const lines = stdout.split('\n');
        const endLine = lines.find(line => line.includes('上传结束'));
        if (endLine) {
          resultMessage = `阿里云盘上传完成 - ${endLine.trim()}`;
        }
      }

      return { success: true, message: resultMessage };
    } catch (error) {
      this.logger.error('Aliyunpan sync failed:', error.message);
      return { success: false, message: error.message };
    }
  }

  // 测试阿里云盘连接
  async testConnection(): Promise<{ success: boolean; message: string }> {
    try {
      await this.runAliyunpanCommand(['ls', '/'], this.shortCommandTimeoutMs);
      return { success: true, message: '连接测试成功' };
    } catch (error) {
      this.logger.error('Aliyunpan connection test failed:', error.message);
      return { success: false, message: error.message };
    }
  }

  // 获取网盘空间信息
  async getQuotaInfo(): Promise<{ quota?: any; error?: string }> {
    try {
      const { stdout } = await this.runAliyunpanCommand(['quota'], this.shortCommandTimeoutMs);
      const quotaInfo = this.parseQuotaInfo(stdout);
      return { quota: quotaInfo };
    } catch (error) {
      this.logger.error('Failed to fetch Aliyunpan quota:', error.message);
      return { error: error.message };
    }
  }

  // 解析用户信息
  private parseUserInfo(output: string): any {
    try {
      const lines = output.split('\n').filter(line => line.trim());
      const userInfo: any = {};
      
      for (const line of lines) {
        if (line.includes('用户ID:')) {
          userInfo.userId = line.split(':')[1]?.trim();
        } else if (line.includes('用户名:')) {
          userInfo.userName = line.split(':')[1]?.trim();
        } else if (line.includes('昵称:')) {
          userInfo.nickName = line.split(':')[1]?.trim();
        }
      }
      
      return userInfo;
    } catch (error) {
      this.logger.warn('Failed to parse Aliyunpan user info:', error.message);
      return null;
    }
  }

  // 解析配额信息
  private parseQuotaInfo(output: string): any {
    try {
      const lines = output.split('\n').filter(line => line.trim());
      const quotaInfo: any = {};
      
      for (const line of lines) {
        if (line.includes('总空间:')) {
          quotaInfo.totalSpace = line.split(':')[1]?.trim();
        } else if (line.includes('已使用:')) {
          quotaInfo.usedSpace = line.split(':')[1]?.trim();
        } else if (line.includes('可用空间:')) {
          quotaInfo.freeSpace = line.split(':')[1]?.trim();
        }
      }
      
      return quotaInfo;
    } catch (error) {
      this.logger.warn('Failed to parse Aliyunpan quota info:', error.message);
      return null;
    }
  }
} 
