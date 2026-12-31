import { Injectable, NotAcceptableException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { ArticleProvider } from '../article/article.provider';
import { UpdateCategoryDto, UpdateCategorySortDto } from 'src/types/category.dto';
import { StructuredDataService } from 'src/storage/structured-data.service';
import {
  hashPasswordCredential,
  isArgonPasswordHash,
} from 'src/utils/crypto';

@Injectable()
export class CategoryProvider {
  constructor(
    private readonly articleProvider: ArticleProvider,
    private readonly structuredDataService: StructuredDataService,
  ) {}

  private async getCategoryByName(name: string) {
    return ((await this.structuredDataService.getCategoryByName(name)) as any) || null;
  }

  private toCategorySnapshot(category: any) {
    return {
      ...(category || {}),
    };
  }

  async getCategoriesWithArticle(includeHidden: boolean) {
    const payload = await this.getCategoriesWithArticlePayload(includeHidden);
    return payload.data;
  }

  async getCategoriesWithArticlePayload(includeHidden: boolean) {
    const [categoryRecords, articles] = await Promise.all([
      this.getAllCategories(true),
      this.articleProvider.getAll('list', includeHidden),
    ]);
    const data: Record<string, any[]> = {};
    for (const categoryRecord of categoryRecords as any[]) {
      const name =
        typeof categoryRecord === 'string'
          ? categoryRecord
          : String(categoryRecord?.name || '').trim();
      if (name) {
        data[name] = [];
      }
    }

    let latestTimestamp: string | Date | null = null;
    let latestValue = Number.NEGATIVE_INFINITY;
    for (const article of articles) {
      for (const category of this.articleProvider.getArticleCategories(article)) {
        if (Object.prototype.hasOwnProperty.call(data, category)) {
          data[category].push(article);
        }
      }
      const timestamp = article?.updatedAt || article?.createdAt;
      const value = new Date(timestamp).getTime();
      if (!Number.isNaN(value) && value > latestValue) {
        latestValue = value;
        latestTimestamp = timestamp;
      }
    }

    return {
      data,
      latestTimestamp,
    };
  }

  async getCategorySummaries(includeHidden: boolean) {
    return await this.structuredDataService.getCategoryArticleSummaries(includeHidden);
  }

  async getPieData() {
    return await this.structuredDataService.getCategoryDistribution(true);
  }

  async getAllCategories(all?: boolean) {
    const pgCategories = await this.structuredDataService.listCategories();
    if (all) return pgCategories as any;
    return pgCategories.map((item: any) => item.name);
  }

  async getArticlesByCategory(name: string, includeHidden: boolean) {
    return (await this.structuredDataService.getArticlesByCategory(name, includeHidden)) as any;
  }

  async addOne(name: string) {
    if (!name || typeof name !== 'string' || name.trim().length === 0) {
      throw new NotAcceptableException('分类名称不能为空或只包含空格！');
    }

    const trimmedName = name.trim();
    const existData = await this.getCategoryByName(trimmedName);
    if (existData) {
      throw new NotAcceptableException('分类名重复，无法创建！');
    }

    const categories = await this.getAllCategories(true);
    const newSort = categories.length
      ? Math.max(...categories.map((item: any) => Number(item?.sort || 0))) + 1
      : 0;
    const now = new Date();

    await this.structuredDataService.upsertCategory({
      _id: randomUUID(),
      id: await this.getNewId(),
      name: trimmedName,
      type: 'category',
      private: false,
      sort: newSort,
      createdAt: now,
      updatedAt: now,
    });
  }

  async getNewId() {
    return await this.structuredDataService.nextCategoryId();
  }

  async deleteOne(name: string) {
    const d = await this.getArticlesByCategory(name, true);
    if (d && d.length) {
      throw new NotAcceptableException('分类已有文章，无法删除！');
    }
    await this.structuredDataService.deleteCategoryByName(name);
  }

  async updateCategoryByName(name: string, dto: UpdateCategoryDto) {
    if (Object.keys(dto).length == 0) {
      throw new NotAcceptableException('无有效信息，无法修改！');
    }

    if (dto.name !== undefined) {
      if (!dto.name || typeof dto.name !== 'string' || dto.name.trim().length === 0) {
        throw new NotAcceptableException('分类名称不能为空或只包含空格！');
      }
      dto.name = dto.name.trim();
    }
    if (dto.password) {
      dto.password = isArgonPasswordHash(dto.password)
        ? dto.password
        : await hashPasswordCredential(dto.password);
    } else if (dto.password === '') {
      delete dto.password;
    }

    if (dto.name && name != dto.name) {
      const existData = await this.getCategoryByName(dto.name);
      if (existData) {
        throw new NotAcceptableException('分类名重复，无法修改！');
      }
      const articles = await this.getArticlesByCategory(name, true);
      if (articles && articles.length) {
        for (const article of articles) {
          const categories = this.articleProvider
            .getArticleCategories(article)
            .map((category) => (category === name ? dto.name : category));
          await this.articleProvider.updateById(article.id, {
            categories,
          });
        }
      }
      await this.structuredDataService.renameCategoryInArticles(name, dto.name);
    }
    const currentCategory = await this.getCategoryByName(name);
    if (currentCategory) {
      await this.structuredDataService.upsertCategory({
        ...currentCategory,
        ...dto,
        name: dto.name || currentCategory.name,
        updatedAt: new Date(),
      });
    }
  }

  async updateCategoriesSort(dto: UpdateCategorySortDto) {
    const { categories } = dto;

    if (!categories || !Array.isArray(categories)) {
      throw new NotAcceptableException('categories must be a valid array');
    }

    if (categories.length === 0) {
      throw new NotAcceptableException('categories array cannot be empty');
    }

    const normalizedUpdates = categories.map((categoryUpdate) => {
      if (
        !categoryUpdate ||
        typeof categoryUpdate.name !== 'string' ||
        typeof categoryUpdate.sort !== 'number'
      ) {
        throw new NotAcceptableException(
          'Invalid category format: each category must have a valid name (string) and sort (number)',
        );
      }

      const trimmedName = categoryUpdate.name.trim();
      if (trimmedName.length === 0) {
        throw new NotAcceptableException('分类名称不能为空或只包含空格！');
      }

      return {
        name: trimmedName,
        sort: categoryUpdate.sort,
      };
    });

    const categorySnapshot = await this.getAllCategories(true);
    const categoryMap = new Map<string, any>(
      (categorySnapshot as any[]).map((item) => {
        const snapshot = this.toCategorySnapshot(item);
        return [snapshot.name, snapshot];
      }),
    );
    const nextSnapshots: any[] = [];

    for (const categoryUpdate of normalizedUpdates) {
      const existing = categoryMap.get(categoryUpdate.name);
      if (existing) {
        const nextSnapshot = {
          ...existing,
          sort: categoryUpdate.sort,
        };
        categoryMap.set(categoryUpdate.name, nextSnapshot);
        nextSnapshots.push(nextSnapshot);
      }
    }

    await Promise.all(
      nextSnapshots.map((snapshot) => this.structuredDataService.upsertCategory(snapshot)),
    );
  }

  async initializeCategoriesSort() {
    const categories = (await this.getAllCategories(true)).map((item: any) =>
      this.toCategorySnapshot(item),
    );
    const categoriesNeedingSort = categories
      .map((category, index) => ({
        currentSort: category.sort,
        nextSnapshot: {
          ...category,
          sort: category.sort ?? index,
        },
      }))
      .filter((category) => category.currentSort === undefined || category.currentSort === null);

    await Promise.all(
      categoriesNeedingSort.map((category) =>
        this.structuredDataService.upsertCategory(category.nextSnapshot),
      ),
    );
  }
}
