import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { IconDto, IconItem } from 'src/types/icon.dto';
import { StructuredDataService } from 'src/storage/structured-data.service';

@Injectable()
export class IconProvider {
  constructor(private readonly structuredDataService: StructuredDataService) {}

  async getAllIcons(usage?: 'nav' | 'social'): Promise<IconItem[]> {
    return (await this.structuredDataService.listIcons(usage)) as any;
  }

  async getIconsPaginated(
    page: number = 1,
    pageSize: number = 10,
    usage?: 'nav' | 'social',
  ): Promise<{
    icons: IconItem[];
    total: number;
    page: number;
    pageSize: number;
  }> {
    const pgResult = await this.structuredDataService.getIconsPaginated(page, pageSize, usage);
    return {
      icons: pgResult.icons as any,
      total: pgResult.total,
      page,
      pageSize,
    };
  }

  async getIconByName(name: string): Promise<IconItem | null> {
    return ((await this.structuredDataService.getIconByName(name)) as any) || null;
  }

  async createIcon(iconDto: IconDto): Promise<IconItem> {
    const existingIcon = await this.structuredDataService.getIconByName(iconDto.name);
    if (existingIcon) {
      throw new Error(`图标名称 "${iconDto.name}" 已存在`);
    }

    const now = new Date();
    const payload = {
      ...iconDto,
      _id: randomUUID(),
      usage: iconDto.usage || 'social',
      createdAt: now,
      updatedAt: now,
    };
    await this.structuredDataService.upsertIcon(payload);
    return {
      name: payload.name,
      type: payload.type,
      usage: payload.usage,
      iconUrl: payload.iconUrl,
      iconUrlDark: payload.iconUrlDark,
      presetIconType: payload.presetIconType,
      description: payload.description,
      createdAt: payload.createdAt,
      updatedAt: payload.updatedAt,
    };
  }

  async updateIcon(name: string, iconDto: Partial<IconDto>): Promise<IconItem> {
    const existing = await this.structuredDataService.getIconByName(name);
    if (!existing) {
      throw new Error(`图标 "${name}" 未找到`);
    }
    const updated = {
      ...existing,
      ...iconDto,
      _id: existing._id,
      name,
      usage: iconDto.usage || existing.usage || 'social',
      updatedAt: new Date(),
    };
    await this.structuredDataService.upsertIcon(updated);

    return {
      name: updated.name,
      type: updated.type,
      usage: updated.usage,
      iconUrl: updated.iconUrl,
      iconUrlDark: updated.iconUrlDark,
      presetIconType: updated.presetIconType,
      description: updated.description,
      createdAt: updated.createdAt,
      updatedAt: updated.updatedAt,
    };
  }

  async deleteIcon(name: string): Promise<void> {
    const existing = await this.structuredDataService.getIconByName(name);
    if (!existing) {
      throw new Error(`图标 "${name}" 未找到`);
    }
    await this.structuredDataService.deleteIconByName(name);
  }

  async deleteAllIcons(): Promise<void> {
    await this.structuredDataService.deleteAllIcons();
  }
}
