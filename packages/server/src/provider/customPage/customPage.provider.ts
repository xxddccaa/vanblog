import { ForbiddenException, Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import type { CustomPage } from 'src/types/models';
import { StructuredDataService } from 'src/storage/structured-data.service';
import { normalizeCustomPageRoutePath } from 'src/utils/customPagePath';

@Injectable()
export class CustomPageProvider {
  constructor(private readonly structuredDataService: StructuredDataService) {}

  private projectPage(page: any, includeHtml: boolean) {
    if (!page) {
      return page;
    }
    const payload = { ...page };
    if (!includeHtml) {
      delete payload.html;
    }
    return payload;
  }

  async createCustomPage(dto: CustomPage) {
    const normalizedPath = normalizeCustomPageRoutePath(dto.path);
    const old = await this.structuredDataService.getCustomPageByPath(normalizedPath);
    if (old) {
      throw new ForbiddenException('已有此路由的自定义页面！无法重复创建！');
    }
    const now = new Date();
    const created = {
      _id: randomUUID(),
      ...dto,
      path: normalizedPath,
      createdAt: now,
      updatedAt: now,
    };
    await this.structuredDataService.upsertCustomPage(created);
    return created;
  }

  async updateCustomPage(dto: CustomPage) {
    const normalizedPath = normalizeCustomPageRoutePath(dto.path);
    const current = await this.getCustomPageByPath(normalizedPath);
    if (!current) {
      return {
        acknowledged: true,
        matchedCount: 0,
        modifiedCount: 0,
      };
    }
    const payload = {
      ...current,
      ...dto,
      path: normalizedPath,
      updatedAt: new Date(),
      _id: current._id,
    };
    await this.structuredDataService.upsertCustomPage(payload);
    return {
      acknowledged: true,
      matchedCount: 1,
      modifiedCount: 1,
    };
  }

  async getCustomPageByPath(path: string) {
    const normalizedPath = normalizeCustomPageRoutePath(path);
    return ((await this.structuredDataService.getCustomPageByPath(normalizedPath)) as any) || null;
  }

  async getAll(includeHtml = false) {
    const pages = await this.structuredDataService.listCustomPages(includeHtml);
    return pages.map((page: any) => this.projectPage(page, includeHtml)) as any;
  }

  async deleteByPath(path: string) {
    const normalizedPath = normalizeCustomPageRoutePath(path);
    await this.structuredDataService.deleteCustomPageByPath(normalizedPath);
    return {
      acknowledged: true,
      deletedCount: 1,
    };
  }
}
