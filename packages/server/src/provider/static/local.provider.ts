import { BadRequestException, Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { StaticType, StoragePath } from 'src/types/setting.dto';
import * as fs from 'fs';
import * as path from 'path';
import { config } from 'src/config';
import { formatBytes } from 'src/utils/size';
import { ImgMeta } from 'src/types/img';
import { isProd } from './isProd';
import dayjs from 'dayjs';
import { checkOrCreate } from 'src/utils/checkFolder';
import { readDirs } from './readFileList';
import { checkOrCreateFile } from './checkFile';
import { getSafeUploadFileName } from 'src/utils/uploadFileName';
import { safeImageSize } from 'src/utils/safeImageSize';
@Injectable()
export class LocalProvider {
  private getCustomPageRoot() {
    return path.resolve(config.staticPath, StoragePath['customPage']);
  }

  private resolvePathInsideRoot(root: string, ...segments: Array<string | undefined>) {
    const normalizedSegments = segments
      .filter((item) => item !== undefined && item !== null && item !== '')
      .map((item) => String(item).replace(/^\/+/, ''));
    const resolved = path.resolve(root, ...normalizedSegments);
    if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) {
      throw new BadRequestException('自定义页面路径非法');
    }
    return resolved;
  }

  private resolveCustomPagePath(pathname?: string) {
    const root = this.getCustomPageRoot();
    return this.resolvePathInsideRoot(root, pathname);
  }

  private resolveCustomPageChildPath(pathname?: string, subPath?: string) {
    const basePath = this.resolveCustomPagePath(pathname);
    return this.resolvePathInsideRoot(basePath, subPath);
  }

  resolveCustomPageAssetPath(pathname?: string, subPath?: string) {
    return this.resolveCustomPageChildPath(pathname, subPath);
  }

  private resolveFlatStaticFile(type: StaticType, fileName: string) {
    const storagePath = StoragePath[type] || StoragePath['img'];
    const safeFileName = getSafeUploadFileName(fileName);

    return {
      safeFileName,
      storagePath,
      srcPath: path.join(config.staticPath, storagePath, safeFileName),
    };
  }

  async saveFile(fileName: string, buffer: Buffer, type: StaticType, toRootPath?: boolean) {
    if (type == 'img') {
      return await this.saveImg(fileName, buffer, type, toRootPath);
    } else if (type == 'customPage') {
      const storagePath = StoragePath[type];
      const realName = fileName;
      const srcPath = this.resolveCustomPagePath(realName);
      // 创建文件夹。
      const byteLength = buffer.byteLength;
      const realPath = `/static/${storagePath}/${realName}`;
      await fs.promises.mkdir(path.dirname(srcPath), { recursive: true });
      await fs.promises.writeFile(srcPath, buffer);
      const meta = { size: formatBytes(byteLength) };
      return {
        meta,
        realPath,
      };
    } else if (type == 'music' || type == 'font') {
      const { safeFileName, srcPath } = this.resolveFlatStaticFile(type, fileName);
      let realPath = `/static/${type}/${safeFileName}`;

      if (isProd()) {
        if (toRootPath) {
          realPath = `/${safeFileName}`;
        }
      }

      await fs.promises.mkdir(path.dirname(srcPath), { recursive: true });

      const byteLength = buffer.byteLength;
      await fs.promises.writeFile(srcPath, buffer);

      const meta = { size: formatBytes(byteLength) };
      return {
        meta,
        realPath,
      };
    }
  }

  private buildTempFilePath(filePath: string) {
    return path.join(
      path.dirname(filePath),
      `.${path.basename(filePath)}.${process.pid}.${Date.now()}.${randomBytes(6).toString('hex')}.tmp`,
    );
  }

  private async writeFileAtomically(filePath: string, buffer: Buffer) {
    await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
    const tmpPath = this.buildTempFilePath(filePath);
    try {
      await fs.promises.writeFile(tmpPath, buffer);
      await fs.promises.rename(tmpPath, filePath);
    } catch (error) {
      await fs.promises.rm(tmpPath, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  private async pruneOldImgExports(exportDir: string, keepCount = 3) {
    try {
      const entries = await fs.promises.readdir(exportDir);
      const matching = entries.filter((name) => LocalProvider.IMG_EXPORT_FILE_PATTERN.test(name));
      if (matching.length <= keepCount) {
        return;
      }
      const withStats = await Promise.all(
        matching.map(async (name) => {
          const fullPath = path.join(exportDir, name);
          const stats = await fs.promises.stat(fullPath).catch(() => null);
          return { name, fullPath, mtimeMs: stats ? stats.mtimeMs : 0 };
        }),
      );
      withStats.sort((a, b) => b.mtimeMs - a.mtimeMs || b.name.localeCompare(a.name));
      const stale = withStats.slice(keepCount);
      await Promise.all(
        stale.map((item) => fs.promises.rm(item.fullPath, { force: true }).catch(() => undefined)),
      );
    } catch {
      // Do not fail the export if pruning older archives hits a transient filesystem error.
    }
  }

  async getFolderFiles(p: string) {
    const absPath = this.resolveCustomPagePath(p);
    const res = await readDirs(absPath, absPath);
    return res;
  }
  async createFile(p: string, subPath: string) {
    const absPath = this.resolveCustomPageChildPath(p, subPath);
    checkOrCreateFile(absPath);
  }
  async createFolder(p: string, subPath: string) {
    const absPath = this.resolveCustomPageChildPath(p, subPath);
    checkOrCreate(absPath);
  }
  async getFileContent(p: string, subPath: string) {
    const absPath = this.resolveCustomPageChildPath(p, subPath);

    const r = await fs.promises.readFile(absPath, { encoding: 'utf-8' });
    return r;
  }
  async updateCustomPageFileContent(pathname: string, filePath: string, content: string) {
    const absPath = this.resolveCustomPageChildPath(pathname, filePath);
    await fs.promises.writeFile(absPath, content, { encoding: 'utf-8' });
  }

  async saveImg(fileName: string, buffer: Buffer, type: StaticType, toRootPath?: boolean) {
    const { safeFileName, srcPath } = this.resolveFlatStaticFile(type, fileName);
    let realPath = `/static/${type}/${safeFileName}`;

    if (isProd()) {
      if (toRootPath) {
        realPath = `/${safeFileName}`;
      }
    }
    const result = safeImageSize(buffer);
    const byteLength = buffer.byteLength;

    await this.writeFileAtomically(srcPath, buffer);
    const meta: ImgMeta = { ...result, size: formatBytes(byteLength) };
    return {
      meta,
      realPath,
    };
  }

  async deleteCustomPageFolder(name: string) {
    const srcPath = this.resolveCustomPagePath(name);
    try {
      await fs.promises.rm(srcPath, { recursive: true, force: true });
    } catch (err) {
      console.log('删除实际文件夹失败：', name);
    }
  }

  async deleteFile(fileName: string, type: StaticType) {
    try {
      const { srcPath } = this.resolveFlatStaticFile(type, fileName);
      await fs.promises.rm(srcPath);
    } catch (err) {
      console.log('删除实际文件失败：', fileName, '可能是更新版本后没映射静态文件目录导致的');
    }
  }
  /**
   * Image exports bundle every local upload, including images only referenced by
   * drafts or private articles, so they live outside the public static root and are
   * downloaded through an authenticated admin route.
   */
  static readonly IMG_EXPORT_FILE_PATTERN = /^export-img-\d{4}-\d{2}-\d{2}\.zip$/;

  getPrivateExportDir() {
    const dir = path.join(config.log, 'exports');
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    return dir;
  }

  resolveImgExportFile(fileName: string) {
    const safeName = String(fileName || '');
    if (!LocalProvider.IMG_EXPORT_FILE_PATTERN.test(safeName)) {
      return null;
    }
    const filePath = path.join(this.getPrivateExportDir(), safeName);
    return fs.existsSync(filePath) ? filePath : null;
  }

  async exportAllImg() {
    const compressing = require('compressing');
    const src = path.join(config.staticPath, 'img');
    const exportDir = this.getPrivateExportDir();
    const fileName = `export-img-${dayjs().format('YYYY-MM-DD')}.zip`;
    const dst = path.join(exportDir, fileName);
    const tmpPath = this.buildTempFilePath(dst);

    try {
      await compressing.zip.compressDir(src, tmpPath);
      await fs.promises.rename(tmpPath, dst);
      await this.pruneOldImgExports(exportDir, 3);
      return {
        success: true,
        fileName,
      };
    } catch (err) {
      await fs.promises.rm(tmpPath, { force: true }).catch(() => undefined);
      console.log(err);
      return {
        success: false,
        error: err,
      };
    }
  }
}
