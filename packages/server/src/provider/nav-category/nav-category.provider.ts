import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { CreateNavCategoryDto, UpdateNavCategoryDto, NavCategoryItem } from 'src/types/nav.dto';
import { StructuredDataService } from 'src/storage/structured-data.service';

@Injectable()
export class NavCategoryProvider {
  constructor(private readonly structuredDataService: StructuredDataService) {}

  async getAllCategories(): Promise<NavCategoryItem[]> {
    return (await this.structuredDataService.listNavCategories()) as any;
  }

  async getCategoriesPaginated(
    page: number = 1,
    pageSize: number = 10,
  ): Promise<{
    categories: NavCategoryItem[];
    total: number;
    page: number;
    pageSize: number;
  }> {
    const pgResult = await this.structuredDataService.getNavCategoriesPaginated(page, pageSize);
    return {
      categories: pgResult.categories as any,
      total: pgResult.total,
      page,
      pageSize,
    };
  }

  async getCategoryById(id: string): Promise<NavCategoryItem | null> {
    return ((await this.structuredDataService.getNavCategoryById(id)) as any) || null;
  }

  async createCategory(categoryDto: CreateNavCategoryDto): Promise<NavCategoryItem> {
    const existingCategory = await this.structuredDataService.getNavCategoryByName(
      categoryDto.name,
    );
    if (existingCategory) {
      throw new Error(`分类名称 "${categoryDto.name}" 已存在`);
    }

    const now = new Date();
    const payload = {
      _id: randomUUID(),
      name: categoryDto.name,
      description: categoryDto.description,
      sort: categoryDto.sort ?? 0,
      hide: Boolean(categoryDto.hide),
      createdAt: now,
      updatedAt: now,
    };
    await this.structuredDataService.upsertNavCategory(payload);
    return {
      ...payload,
      toolCount: 0,
    };
  }

  async updateCategory(id: string, categoryDto: UpdateNavCategoryDto): Promise<NavCategoryItem> {
    const existing = await this.structuredDataService.getNavCategoryById(id);
    if (!existing) {
      throw new Error(`分类 "${id}" 未找到`);
    }

    if (categoryDto.name) {
      const conflict = await this.structuredDataService.getNavCategoryByName(categoryDto.name);
      if (conflict && String(conflict._id) !== String(id)) {
        throw new Error(`分类名称 "${categoryDto.name}" 已存在`);
      }
    }

    const updated = {
      ...existing,
      ...categoryDto,
      _id: existing._id,
      updatedAt: new Date(),
    };
    await this.structuredDataService.upsertNavCategory(updated);
    const toolCount = await this.structuredDataService.countNavToolsByCategory(id);
    return {
      _id: String(updated._id),
      name: updated.name,
      description: updated.description,
      sort: updated.sort,
      hide: updated.hide,
      createdAt: updated.createdAt,
      updatedAt: updated.updatedAt,
      toolCount,
    };
  }

  async deleteCategory(id: string): Promise<void> {
    const toolCount = await this.structuredDataService.countNavToolsByCategory(id);
    if (toolCount > 0) {
      throw new Error(`无法删除分类，该分类下还有 ${toolCount} 个工具`);
    }

    const existing = await this.structuredDataService.getNavCategoryById(id);
    if (!existing) {
      throw new Error(`分类 "${id}" 未找到`);
    }
    await this.structuredDataService.deleteNavCategoryById(id);
  }

  async updateCategoriesSort(categories: Array<{ id: string; sort: number }>): Promise<void> {
    await this.structuredDataService.updateNavCategorySorts(categories, new Date());
  }
}
