import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { CreateNavToolDto, UpdateNavToolDto, NavToolItem } from 'src/types/nav.dto';
import { StructuredDataService } from 'src/storage/structured-data.service';

@Injectable()
export class NavToolProvider {
  constructor(private readonly structuredDataService: StructuredDataService) {}

  async getAllTools(): Promise<NavToolItem[]> {
    return (await this.structuredDataService.listNavTools()) as any;
  }

  async getToolsPaginated(
    page: number = 1,
    pageSize: number = 10,
  ): Promise<{
    tools: NavToolItem[];
    total: number;
    page: number;
    pageSize: number;
  }> {
    const pgResult = await this.structuredDataService.getNavToolsPaginated(page, pageSize);
    return {
      tools: pgResult.tools as any,
      total: pgResult.total,
      page,
      pageSize,
    };
  }

  async getToolById(id: string): Promise<NavToolItem | null> {
    return ((await this.structuredDataService.getNavToolById(id)) as any) || null;
  }

  async createTool(toolDto: CreateNavToolDto): Promise<NavToolItem> {
    const now = new Date();
    const payload = {
      _id: randomUUID(),
      ...toolDto,
      sort: toolDto.sort ?? 0,
      hide: Boolean(toolDto.hide),
      useCustomIcon: Boolean(toolDto.useCustomIcon),
      createdAt: now,
      updatedAt: now,
    };
    await this.structuredDataService.upsertNavTool(payload);
    return ((await this.getToolById(payload._id)) || payload) as NavToolItem;
  }

  async updateTool(id: string, toolDto: UpdateNavToolDto): Promise<NavToolItem> {
    const existing = await this.structuredDataService.getNavToolById(id);
    if (!existing) {
      throw new Error(`工具 "${id}" 未找到`);
    }
    const updated = {
      ...existing,
      ...toolDto,
      _id: existing._id,
      updatedAt: new Date(),
    };
    await this.structuredDataService.upsertNavTool(updated);
    return ((await this.getToolById(id)) || updated) as NavToolItem;
  }

  async deleteTool(id: string): Promise<void> {
    const existing = await this.structuredDataService.getNavToolById(id);
    if (!existing) {
      throw new Error(`工具 "${id}" 未找到`);
    }
    await this.structuredDataService.deleteNavToolById(id);
  }

  async getToolsByCategory(categoryId: string): Promise<NavToolItem[]> {
    return (await this.structuredDataService.getNavToolsByCategory(categoryId)) as any;
  }

  async updateToolsSort(tools: Array<{ id: string; sort: number }>): Promise<void> {
    await this.structuredDataService.updateNavToolSorts(tools, new Date());
  }
}
