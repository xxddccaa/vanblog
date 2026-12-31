import {
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotImplementedException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { SearchStaticOption, StaticType, StorageType } from 'src/types/setting.dto';
import type { Static } from 'src/types/models';
import { encryptFileMD5 } from 'src/utils/crypto';
import { ArticleProvider } from '../article/article.provider';
import { SettingProvider } from '../setting/setting.provider';
import { MetaProvider } from '../meta/meta.provider';
import { LocalProvider } from './local.provider';
import { ImgMeta } from 'src/types/img';
import { formatBytes } from 'src/utils/size';
import axios from 'axios';
import { UploadConfig } from 'src/types/upload';
import { addWaterMarkToIMG } from './watermark';
import { isTrue } from 'src/utils/isTrue';
import { compressImgToWebp } from 'src/utils/webp';
import { StructuredDataService } from 'src/storage/structured-data.service';
import { config } from 'src/config';
import { StoragePath } from 'src/types/setting.dto';
import * as fs from 'fs';
import * as path from 'path';
import {
  getSafeOutboundAxiosConfig,
  normalizeSafeOutboundHttpUrl,
} from 'src/utils/aiRequestUrl';
import {
  sanitizeStorageFileStem,
  splitSafeUploadFileName,
} from 'src/utils/uploadFileName';
import {
  ImagePixelLimitError,
  safeImageSize,
  SAFE_IMAGE_TYPES,
} from 'src/utils/safeImageSize';
import { mapWithConcurrency } from './readFileList';

const ALLOWED_IMAGE_TYPES = SAFE_IMAGE_TYPES;
const MAX_IMAGE_PROCESSING_CONCURRENCY = 3;
const STATIC_LIST_STAT_CONCURRENCY = 8;

@Injectable()
export class StaticProvider {
  private readonly logger = new Logger(StaticProvider.name);
  private activeImageJobs = 0;
  private readonly imageJobWaiters: Array<() => void> = [];

  constructor(
    private readonly settingProvider: SettingProvider,
    private readonly metaProvider: MetaProvider,
    private readonly localProvider: LocalProvider,
    private readonly articleProvder: ArticleProvider,
    private readonly structuredDataService: StructuredDataService,
  ) {}

  private async runWithImageProcessingLimit<T>(task: () => Promise<T>): Promise<T> {
    if (this.activeImageJobs >= MAX_IMAGE_PROCESSING_CONCURRENCY) {
      await new Promise<void>((resolve) => {
        this.imageJobWaiters.push(resolve);
      });
    } else {
      this.activeImageJobs += 1;
    }
    try {
      return await task();
    } finally {
      const next = this.imageJobWaiters.shift();
      if (next) {
        // Hand the occupied slot directly to the next waiter so activeImageJobs stays bounded.
        next();
      } else {
        this.activeImageJobs -= 1;
      }
    }
  }

  private async decorateStaticItem(item: any) {
    const payload = { ...(item?._doc || item) };
    delete payload._id;

    if (payload?.storageType === 'local' && payload?.staticType && payload?.name) {
      const storagePath = StoragePath[payload.staticType] || StoragePath['img'];
      const filePath = path.join(config.staticPath, storagePath, payload.name);
      payload.exists = await fs.promises.access(filePath).then(
        () => true,
        () => false,
      );
    }

    return payload;
  }

  private getAllowedImageMeta(buffer: Buffer) {
    let meta;
    try {
      meta = safeImageSize(buffer);
    } catch (error) {
      if (error instanceof ImagePixelLimitError) {
        throw new HttpException('图片像素尺寸超出安全上限', HttpStatus.PAYLOAD_TOO_LARGE);
      }
      throw new HttpException(
        '不支持的图片格式，仅支持 PNG、JPG、JPEG、WEBP、GIF、BMP、ICO',
        HttpStatus.BAD_REQUEST,
      );
    }
    const detectedType = String(meta?.type || '').toLowerCase();

    if (!detectedType || !ALLOWED_IMAGE_TYPES.has(detectedType)) {
      throw new HttpException(
        '不支持的图片格式，仅支持 PNG、JPG、JPEG、WEBP、GIF、BMP、ICO',
        HttpStatus.BAD_REQUEST,
      );
    }

    return {
      meta,
      detectedType,
    };
  }

  async upload(
    file: any,
    type: StaticType,
    isFavicon?: boolean,
    customPathname?: string,
    updateConfig?: UploadConfig,
  ) {
    const { buffer } = file;
    const { extension: originalFileType, nameWithoutExtension } = splitSafeUploadFileName(
      file.originalname,
    );
    let fileType = originalFileType;
    let buf = buffer;
    let currentSign = encryptFileMD5(buf);
    const staticConfigInDB = await this.settingProvider.getStaticSetting();
    let compressSuccess = true;
    let uploadBaseName = sanitizeStorageFileStem(
      nameWithoutExtension,
      type === 'music' ? 'music' : type === 'font' ? 'font' : 'image',
    );
    if (type == 'img') {
      const { detectedType } = this.getAllowedImageMeta(buffer);
      fileType = detectedType;
      const shouldWatermark =
        Boolean(updateConfig && updateConfig.withWaterMark && detectedType != 'gif') &&
        Boolean(staticConfigInDB && isTrue(staticConfigInDB?.enableWaterMark)) &&
        Boolean((updateConfig?.waterMarkText || staticConfigInDB?.waterMarkText || '').trim());
      const shouldCompressWebp =
        isTrue(staticConfigInDB.enableWebp) && !updateConfig?.skipCompress;

      if (shouldWatermark || shouldCompressWebp) {
        await this.runWithImageProcessingLimit(async () => {
          if (shouldWatermark) {
            try {
              const waterMarkText =
                updateConfig?.waterMarkText || staticConfigInDB.waterMarkText;
              buf = await addWaterMarkToIMG(buffer, waterMarkText);
              currentSign = encryptFileMD5(buf);
            } catch (err) {
              this.logger.warn(
                `Failed to apply watermark to uploaded image: ${(err as any)?.message || err}`,
              );
            }
          }

          if (shouldCompressWebp) {
            try {
              buf = await compressImgToWebp(buf);
              currentSign = encryptFileMD5(buf);
            } catch (err) {
              this.logger.warn(
                `Failed to compress image to WebP, keeping original format: ${(err as any)?.message || err}`,
              );
              compressSuccess = false;
            }
          }
        });
      }

      const hasFile = await this.getOneBySign(currentSign);

      if (hasFile) {
        return {
          src: hasFile.realPath,
          isNew: false,
        };
      }
    }

    // 对音乐文件也进行重复检测
    if (type == 'music') {
      const hasFile = await this.getOneBySign(currentSign);
      if (hasFile) {
        throw new HttpException('文件已存在，请勿重复上传', HttpStatus.CONFLICT);
      }
    }

    // 字体文件重复上传时直接复用已有文件（内容哈希相同即同一份字体）
    if (type == 'font') {
      const hasFile = await this.getOneBySign(currentSign);
      if (hasFile) {
        return {
          src: hasFile.realPath,
          isNew: false,
        };
      }
    }

    let fileName = `${currentSign}.${uploadBaseName}.${fileType || 'bin'}`;
    if (type == 'customPage') {
      fileName = customPathname + '/' + file.originalname;
    }
    if (
      type == 'img' &&
      isTrue(staticConfigInDB.enableWebp) &&
      compressSuccess &&
      !updateConfig?.skipCompress
    ) {
      fileName = `${currentSign}.${uploadBaseName}.webp`;
      fileType = 'webp';
    }
    if (type == 'music') {
      // 对于音乐文件，保持原始文件名以支持中文
      // 确保正确的 UTF-8 编码处理
      try {
        const originalName = decodeURIComponent(escape(nameWithoutExtension));
        uploadBaseName = sanitizeStorageFileStem(originalName, 'music');
        fileName = `${currentSign}.${uploadBaseName}${fileType ? `.${fileType}` : ''}`;
      } catch (error) {
        // 如果解码失败，使用原始文件名
        fileName = `${currentSign}.${uploadBaseName}${fileType ? `.${fileType}` : ''}`;
      }
    }
    const realPath = await this.saveFile(
      fileType,
      isFavicon ? `favicon.${fileType}` : fileName,
      buf,
      type,
      currentSign,
      isFavicon,
    );
    if (!realPath) {
      throw new HttpException('上传失败', HttpStatus.INTERNAL_SERVER_ERROR);
    }
    return {
      src: realPath,
      isNew: true,
    };
  }
  async importItems(items: Static[], clearExisting: boolean = false) {
    if (clearExisting) {
      await this.structuredDataService.deleteAllStatics();
    }

    for (const each of items) {
      const oldItem = await this.getOneBySign(each.sign);
      if (!oldItem) {
        await this.createInDB(each);
      } else {
        await this.structuredDataService.upsertStatic({
          ...oldItem,
          ...each,
        });
      }
    }
  }
  async fetchImg(link: string): Promise<Buffer | null> {
    try {
      const safeLink = normalizeSafeOutboundHttpUrl(link, 'Image URL');
      // normalizeSafeOutboundHttpUrl returns URL#toString(), so avoid encodeURI (breaks IPv6 brackets and double-encodes %).
      const res = await axios({
        method: 'GET',
        url: safeLink,
        responseType: 'arraybuffer',
        ...getSafeOutboundAxiosConfig(safeLink),
      });

      return res.data;
    } catch (err) {
      this.logger.warn(`Failed to fetch remote image "${link}": ${(err as any)?.message || err}`);
      return null;
    }
  }
  async getImgInfoByLink(link: string) {
    const buffer = await this.fetchImg(link);
    if (!buffer) {
      return null;
    }
    const result = safeImageSize(buffer);
    const meta: ImgMeta = { ...result, size: formatBytes(buffer.byteLength) };
    const filename = link.split('/').pop();
    const fileType = filename?.split('.')?.pop() || '';
    const currentSign = encryptFileMD5(buffer);
    return {
      meta,
      staticType: 'img' as StaticType,
      storageType: 'picgo' as StorageType,
      fileType: result?.type || fileType,
      realPath: link,
      name: filename,
      sign: currentSign,
    };
  }
  async scanLinksOfArticles() {
    const linkObjs = await this.articleProvder.getAllImageLinks();
    const errorLinks = [];
    let total = 0;
    for (const linkObj of linkObjs) {
      const links = linkObj.links;
      for (const link of links) {
        total = total + 1;
        const dto = await this.getImgInfoByLink(link);
        if (!dto) {
          errorLinks.push({
            artcileId: linkObj.articleId,
            title: linkObj.title,
            link,
          });
        } else {
          const hasPicture = await this.getOneBySign(dto?.sign || '');
          this.logger.debug(`Scanned article image link ${link} (sign=${dto?.sign || 'unknown'})`);
          if (!hasPicture) {
            await this.createInDB(dto);
          }
        }
      }
    }
    return { total: total, errorLinks };
  }

  async exportAllImg(): Promise<{ fileName: string }> {
    const storageSetting = await this.settingProvider.getStaticSetting();
    const storageType = storageSetting?.storageType || 'local';
    if (storageType == 'local') {
      const { success, fileName } = await this.localProvider.exportAllImg();
      if (success && fileName) {
        return { fileName };
      } else {
        throw new HttpException({ statusCode: 500, message: '打包错误！' }, 500);
      }
    } else {
      throw new NotImplementedException('其他图床暂不支持打包导出！');
    }
  }

  resolveImgExportFile(fileName: string) {
    return this.localProvider.resolveImgExportFile(fileName);
  }
  async saveFile(
    fileType: string,
    fileName: string,
    buffer: Buffer,
    type: StaticType,
    sign: string,
    toRootPath?: boolean,
  ) {
    const storageSetting = await this.settingProvider.getStaticSetting();
    let storageType = storageSetting?.storageType || 'local';
    if (type == 'customPage' || type == 'font') {
      // 自定义页面与字体固定走本地存储（picgo 图床仅支持图片）
      storageType = 'local';
    }
    switch (storageType) {
      case 'local': {
        const { realPath, meta } = await this.localProvider.saveFile(
          fileName,
          buffer,
          type,
          toRootPath,
        );
        if (type != 'customPage') {
          try {
            await this.createInDB({
              fileType: (meta as any)?.type || fileType,
              staticType: type,
              storageType: storageType,
              sign,
              name: fileName,
              realPath,
              meta,
            });
          } catch (error) {
            await this.localProvider.deleteFile(fileName, type).catch(() => undefined);
            throw error;
          }
        }
        return realPath;
      }
      case 'picgo':
        throw new NotImplementedException('PicGo 已停用，请将存储方式切换为本地存储');
    }
  }
  async createInDB(dto: Partial<Static>) {
    const payload = {
      _id: randomUUID(),
      ...dto,
      updatedAt: dto.updatedAt || new Date(),
    };
    await this.structuredDataService.upsertStatic(payload);
    return payload;
  }
  async getOneBySign(sign: string) {
    return ((await this.structuredDataService.getStaticBySign(sign)) as any) || null;
  }
  async getAll(type: StaticType, view: 'admin' | 'public') {
    const items = await this.structuredDataService.listStatics(type);
    if (view === 'public') {
      return items.map((item: any) => {
        const payload = { ...item };
        delete payload._id;
        return payload;
      }) as any;
    }
    return items as any;
  }
  async exportAll() {
    const items = await this.structuredDataService.exportStatics();
    return items.map((item: any) => {
      const payload = { ...item };
      delete payload._id;
      return payload;
    }) as any;
  }
  async getByOption(option: SearchStaticOption) {
    const pgResult = await this.structuredDataService.queryStatics(option);
    const data = await mapWithConcurrency(
      pgResult.items,
      STATIC_LIST_STAT_CONCURRENCY,
      (item: any) => this.decorateStaticItem(item),
    );
    return {
      total: pgResult.total,
      data,
    };
  }
  async deleteCustomPage(path: string) {
    const folderName = path.replace('/', '');
    // 直接删除文件夹
    await this.localProvider.deleteCustomPageFolder(folderName);
  }

  async getFolderFiles(path: string) {
    return this.localProvider.getFolderFiles(path);
  }
  async getFileContent(path: string, subPath: string) {
    return this.localProvider.getFileContent(path, subPath);
  }
  async createFile(path: string, subPath: string) {
    return this.localProvider.createFile(path, subPath);
  }
  async createFolder(path: string, subPath: string) {
    return this.localProvider.createFolder(path, subPath);
  }
  async updateCustomPageFileContent(pathname: string, filePath: string, content: string) {
    return this.localProvider.updateCustomPageFileContent(pathname, filePath, content);
  }

  resolveCustomPageAssetPath(pathname: string, subPath?: string) {
    return this.localProvider.resolveCustomPageAssetPath(pathname, subPath);
  }

  async deleteOneBySign(sign: string) {
    const toDeleteData = await this.getOneBySign(sign);
    if (!toDeleteData) {
      await this.structuredDataService.deleteStaticBySign(sign);
      return { acknowledged: true, deletedCount: 0 };
    }
    const storageType = toDeleteData.storageType;
    switch (storageType) {
      case 'local':
        await this.localProvider.deleteFile(toDeleteData.name, toDeleteData.staticType);
        break;
      case 'picgo':
        this.logger.warn(
          `Deleted database record only for external PicGo asset: ${toDeleteData.name || sign}`,
        );
    }
    await this.structuredDataService.deleteStaticBySign(sign);
    return { acknowledged: true, deletedCount: 1 };
  }
  async deleteAllIMG() {
    // 获取站点信息，确定哪些图片需要保留
    const siteInfo = await this.metaProvider.getSiteInfo();
    const all = await this.getAll('img', 'admin');

    let deletedCount = 0;
    let skippedCount = 0;

    for (const each of all) {
      let shouldSkip = false;

      // 检查是否是网站图标（favicon）
      if (each.name && each.name.startsWith('favicon.')) {
        shouldSkip = true;
      }

      // 检查是否是用户头像（authorLogo）
      if (siteInfo?.authorLogo && each.realPath) {
        // 从 authorLogo URL 中提取文件名进行比较
        const authorLogoFileName = siteInfo.authorLogo.split('/').pop();
        const currentFileName = each.realPath.split('/').pop();
        if (authorLogoFileName === currentFileName) {
          shouldSkip = true;
        }
      }

      // 检查是否是站点 Logo
      if (siteInfo?.siteLogo && each.realPath) {
        const siteLogoFileName = siteInfo.siteLogo.split('/').pop();
        const currentFileName = each.realPath.split('/').pop();
        if (siteLogoFileName === currentFileName) {
          shouldSkip = true;
        }
      }

      // 检查是否是后台 Logo
      if (siteInfo?.adminLogo && each.realPath) {
        const adminLogoFileName = siteInfo.adminLogo.split('/').pop();
        const currentFileName = each.realPath.split('/').pop();
        if (adminLogoFileName === currentFileName) {
          shouldSkip = true;
        }
      }

      // 检查是否是后台图标
      if (siteInfo?.adminFavicon && each.realPath) {
        const adminFaviconFileName = siteInfo.adminFavicon.split('/').pop();
        const currentFileName = each.realPath.split('/').pop();
        if (adminFaviconFileName === currentFileName) {
          shouldSkip = true;
        }
      }

      if (shouldSkip) {
        skippedCount++;
        this.logger.log(`Skipped deleting protected site image: ${each.name || each.realPath}`);
      } else {
        await this.deleteOneBySign(each.sign);
        deletedCount++;
      }
    }

    return {
      deletedCount,
      skippedCount,
      message: `成功删除 ${deletedCount} 张图片，跳过 ${skippedCount} 张必要图片（网站图标、用户头像、站点Logo、后台品牌图）`,
    };
  }

  private safeDecodeText(raw: string): string {
    // Decode each contiguous percent-encoded sequence independently so a single literal '%'
    // (such as "100%" or CSS widths) never aborts decoding for the rest of the corpus.
    return String(raw || '').replace(/(?:%[0-9a-fA-F]{2})+/g, (seq) => {
      try {
        return decodeURIComponent(seq);
      } catch {
        return seq;
      }
    });
  }

  private isProtectedSiteImage(item: any, siteInfo: any): boolean {
    if (item?.name && String(item.name).startsWith('favicon.')) {
      return true;
    }
    const protectedFields = [
      siteInfo?.authorLogo,
      siteInfo?.authorLogoDark,
      siteInfo?.siteLogo,
      siteInfo?.siteLogoDark,
      siteInfo?.adminLogo,
      siteInfo?.adminFavicon,
      siteInfo?.favicon,
    ]
      .map((val) => String(val || '').trim())
      .filter(Boolean);
    const currentRealPath = String(item?.realPath || '').trim();
    const currentFileName = currentRealPath.split('/').pop() || '';
    for (const url of protectedFields) {
      if (url === currentRealPath) {
        return true;
      }
      const fieldFileName = url.split('?')[0].split('#')[0].split('/').pop() || '';
      if (fieldFileName && (fieldFileName === currentFileName || fieldFileName === item?.name)) {
        return true;
      }
    }
    return false;
  }

  private async estimateImageBytes(item: any): Promise<number> {
    if (item?.storageType === 'local' && item?.staticType && item?.name) {
      const storagePath = StoragePath[item.staticType] || StoragePath['img'];
      const filePath = path.join(config.staticPath, storagePath, item.name);
      try {
        const stat = await fs.promises.stat(filePath);
        if (Number.isFinite(stat.size) && stat.size >= 0) {
          return stat.size;
        }
      } catch {
        return 0;
      }
    }
    const sizeText = String(item?.meta?.size || '').trim();
    const match = sizeText.match(/^([\d.]+)\s*(B|KB|MB|GB)$/i);
    if (!match) {
      return 0;
    }
    const num = Number(match[1]);
    const unit = match[2].toUpperCase();
    if (!Number.isFinite(num) || num <= 0) {
      return 0;
    }
    const scale =
      unit === 'GB' ? 1024 ** 3 : unit === 'MB' ? 1024 ** 2 : unit === 'KB' ? 1024 : 1;
    return Math.round(num * scale);
  }

  async findOrphanImages() {
    const [allImages, siteInfo, refTexts] = await Promise.all([
      this.getAll('img', 'admin'),
      this.metaProvider.getSiteInfo(),
      this.structuredDataService.collectImageReferenceTexts(),
    ]);

    const rawCorpus = (refTexts || []).join('\n');
    const decodedCorpus = this.safeDecodeText(rawCorpus);

    const orphanCandidates = (allImages || []).filter((item: any) => {
      if (this.isProtectedSiteImage(item, siteInfo)) {
        return false;
      }
      const candidates = new Set<string>();
      const realPath = String(item?.realPath || '').trim();
      const name = String(item?.name || '').trim();
      if (realPath) {
        candidates.add(realPath);
        candidates.add(this.safeDecodeText(realPath));
        try {
          candidates.add(encodeURI(realPath));
        } catch {
          // Ignore malformed URI paths.
        }
      }
      if (name) {
        candidates.add(name);
        candidates.add(this.safeDecodeText(name));
      }
      for (const token of candidates) {
        if (token && (rawCorpus.includes(token) || decodedCorpus.includes(token))) {
          return false;
        }
      }
      return true;
    });

    const decorated = await mapWithConcurrency(
      orphanCandidates,
      STATIC_LIST_STAT_CONCURRENCY,
      async (item: any) => {
        const [decoratedItem, bytes] = await Promise.all([
          this.decorateStaticItem(item),
          this.estimateImageBytes(item),
        ]);
        return {
          ...decoratedItem,
          sizeBytes: bytes,
        };
      },
    );

    const totalBytes = decorated.reduce(
      (sum: number, item: any) => sum + Number(item?.sizeBytes || 0),
      0,
    );

    return {
      totalImages: Array.isArray(allImages) ? allImages.length : 0,
      orphanCount: decorated.length,
      totalBytes,
      items: decorated,
    };
  }

  async deleteOrphanImages(signs: string[]) {
    const requestedSigns = Array.from(
      new Set((Array.isArray(signs) ? signs : []).map((s) => String(s || '').trim()).filter(Boolean)),
    );
    if (requestedSigns.length === 0) {
      return {
        deletedSigns: [] as string[],
        skippedSigns: [] as string[],
        failedSigns: [] as string[],
      };
    }

    // Re-verify orphan status on the server so referenced or protected images cannot be deleted via forged signs.
    const scanResult = await this.findOrphanImages();
    const validOrphanSigns = new Set(
      (scanResult.items || []).map((item: any) => String(item?.sign || '')).filter(Boolean),
    );

    const deletedSigns: string[] = [];
    const skippedSigns: string[] = [];
    const failedSigns: string[] = [];

    for (const sign of requestedSigns) {
      if (!validOrphanSigns.has(sign)) {
        skippedSigns.push(sign);
        continue;
      }
      try {
        await this.deleteOneBySign(sign);
        deletedSigns.push(sign);
      } catch (error) {
        this.logger.warn(
          `Failed to delete orphan image ${sign}: ${(error as any)?.message || error}`,
        );
        failedSigns.push(sign);
      }
    }

    return {
      deletedSigns,
      skippedSigns,
      failedSigns,
    };
  }
}
