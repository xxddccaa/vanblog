import { normalizeContentFormat } from 'src/types/content-format';
import { sanitizeArticleSummary, sanitizePublicImageUrl } from 'src/utils/publicArticlePolicy';
import {
  getImportConcurrency,
  runWithConcurrency,
  shouldReportProgress,
  throwIfImportFailures,
} from './backup-payload.helper';
import type { BackupProviderDeps } from './backup-deps.types';

/** Handles collection-level restoration and category auto-creation during backup imports. */
export class BackupCollectionImporter {
  constructor(private readonly deps: BackupProviderDeps) {}

  async importCategoriesWithRebuild(categories: any[]) {
    if (!categories?.length) {
      return 0;
    }

    const existingCategoryMap = new Map<string, any>();
    const allCategories = (await this.deps.categoryProvider.getAllCategories(true)) as any[];
    for (const item of allCategories || []) {
      const name = typeof item === 'string' ? item : item?.name;
      if (name) {
        existingCategoryMap.set(name, item);
      }
    }

    let successCount = 0;
    const failures: string[] = [];
    for (const category of categories) {
      try {
        let categoryName: string;
        let categoryData: any = {};

        if (typeof category === 'string') {
          categoryName = category;
        } else if (typeof category === 'object' && category?.name) {
          categoryName = category.name;
          categoryData = category;
        } else {
          this.deps.logger.warn(`跳过无效分类数据: ${JSON.stringify(category)}`);
          failures.push(JSON.stringify(category));
          continue;
        }

        if (!categoryName || categoryName.trim() === '') {
          this.deps.logger.warn(`跳过空分类名称: ${JSON.stringify(category)}`);
          failures.push(JSON.stringify(category));
          continue;
        }

        const existingCategory = existingCategoryMap.get(categoryName);

        if (existingCategory) {
          await this.deps.categoryProvider.updateCategoryByName(categoryName, {
            private: categoryData.private,
            password: categoryData.password,
          });
        } else {
          await this.deps.categoryProvider.addOne(categoryName);
          if (categoryData.private || categoryData.password) {
            await this.deps.categoryProvider.updateCategoryByName(categoryName, {
              private: categoryData.private,
              password: categoryData.password,
            });
          }
          existingCategoryMap.set(categoryName, {
            name: categoryName,
            private: categoryData.private,
            password: categoryData.password,
          });
        }
        successCount++;
      } catch (error) {
        this.deps.logger.warn(`分类 ${category} 导入失败: ${error.message}`);
        failures.push(
          typeof category === 'string' ? category : category?.name || JSON.stringify(category),
        );
      }
    }
    throwIfImportFailures('分类', failures);
    return successCount;
  }

  async importDraftsEnhanced(
    drafts: any[],
    onProgress?: (completed: number, detail?: string) => Promise<void> | void,
  ) {
    if (!drafts || drafts.length === 0) return;

    try {
      this.deps.logger.log(`开始快速恢复 ${drafts.length} 个草稿...`);
      const usedIds = new Set<number>();
      let newIdCount = 0;
      const payloads: any[] = [];

      for (const draft of drafts) {
        let targetId = Number(draft?.id);

        if (!Number.isFinite(targetId) || targetId <= 0 || usedIds.has(targetId)) {
          targetId = await this.deps.draftProvider.getNewId();
          newIdCount++;
          if (draft?.id) {
            this.deps.logger.log(`草稿ID冲突 (${draft.id} -> ${targetId}): ${draft.title}`);
          }
        }

        usedIds.add(targetId);
        const { id, _id, __v, ...createDto } = draft;
        payloads.push({
          ...createDto,
          id: targetId,
          contentFormat: normalizeContentFormat(createDto.contentFormat),
          coverImage: sanitizePublicImageUrl(createDto.coverImage),
          summary: sanitizeArticleSummary(createDto.summary),
          deleted: createDto.deleted ?? false,
          createdAt: createDto.createdAt || new Date(),
          updatedAt: createDto.updatedAt || createDto.createdAt || new Date(),
        });
      }

      let processedCount = 0;
      await runWithConcurrency(payloads, getImportConcurrency(payloads.length), async (payload) => {
        const newDraft = new this.deps.draftProvider['draftModel'](payload);
        await newDraft.save();
        processedCount++;
        if (onProgress && shouldReportProgress(processedCount, payloads.length)) {
          await onProgress(processedCount, payload.title);
        }
      });

      this.deps.logger.log(`草稿快速恢复完成: 创建 ${payloads.length} 个, 重新分配ID ${newIdCount} 个`);
    } catch (error) {
      this.deps.logger.error('批量导入草稿失败:', error.message);
      throw error;
    }
  }

  async importMomentsEnhanced(
    moments: any[],
    onProgress?: (completed: number, detail?: string) => Promise<void> | void,
  ) {
    if (!moments || moments.length === 0) return;

    try {
      this.deps.logger.log(`开始快速恢复 ${moments.length} 个动态...`);
      const usedIds = new Set<number>();
      let newIdCount = 0;
      const payloads: any[] = [];

      for (const moment of moments) {
        let targetId = Number(moment?.id);

        if (!Number.isFinite(targetId) || targetId <= 0 || usedIds.has(targetId)) {
          targetId = await this.deps.momentProvider.getNewId();
          newIdCount++;
          if (moment?.id) {
            this.deps.logger.log(`动态ID冲突 (${moment.id} -> ${targetId})`);
          }
        }

        usedIds.add(targetId);
        const { id, _id, __v, ...createDto } = moment;
        payloads.push({
          ...createDto,
          id: targetId,
          deleted: createDto.deleted ?? false,
          createdAt: createDto.createdAt || new Date(),
          updatedAt: createDto.updatedAt || createDto.createdAt || new Date(),
        });
      }

      let processedCount = 0;
      await runWithConcurrency(payloads, getImportConcurrency(payloads.length), async (payload) => {
        const newMoment = new this.deps.momentProvider['momentModel'](payload);
        await newMoment.save();
        processedCount++;
        if (onProgress && shouldReportProgress(processedCount, payloads.length)) {
          await onProgress(processedCount, payload.content?.substring(0, 30));
        }
      });

      this.deps.logger.log(`动态快速恢复完成: 创建 ${payloads.length} 个, 重新分配ID ${newIdCount} 个`);
    } catch (error) {
      this.deps.logger.error('批量导入动态失败:', error.message);
      throw error;
    }
  }

  async importCustomPagesEnhanced(customPages: any[]) {
    let successCount = 0;
    const failures: string[] = [];
    for (const page of customPages) {
      try {
        const existingPage = await this.deps.customPageProvider.getCustomPageByPath(page.path);
        if (existingPage) {
          await this.deps.customPageProvider.updateCustomPage(page);
        } else {
          await this.deps.customPageProvider.createCustomPage(page);
        }
        successCount++;
      } catch (error) {
        this.deps.logger.warn(`自定义页面 ${page.path} 导入失败: ${error.message}`);
        failures.push(page?.path || 'unknown');
      }
    }
    throwIfImportFailures('自定义页面', failures);
    return successCount;
  }

  async importNavCategoriesEnhanced(navCategories: any[]) {
    if (!navCategories?.length) {
      return 0;
    }

    const existingCategoryMap = new Map<string, any>();
    const allCategories = await this.deps.navCategoryProvider.getAllCategories();
    for (const existing of allCategories || []) {
      if (existing?.name) {
        existingCategoryMap.set(existing.name, existing);
      }
    }

    let successCount = 0;
    const failures: string[] = [];
    for (const category of navCategories) {
      try {
        const existing = existingCategoryMap.get(category.name);

        if (existing) {
          await this.deps.navCategoryProvider.updateCategory(existing._id, {
            ...category,
            updatedAt: new Date(),
          });
        } else {
          const created = await this.deps.navCategoryProvider.createCategory({
            ...category,
            createdAt: category.createdAt || new Date(),
            updatedAt: category.updatedAt || new Date(),
          });
          if (created && created._id && category?.name) {
            existingCategoryMap.set(category.name, created);
          }
        }
        successCount++;
      } catch (error) {
        this.deps.logger.warn(`导航分类 ${category.name} 导入失败: ${error.message}`);
        failures.push(category?.name || 'unknown');
      }
    }
    throwIfImportFailures('导航分类', failures);
    return successCount;
  }

  async importNavToolsEnhanced(navTools: any[]) {
    if (!navTools?.length) {
      return 0;
    }

    const [allCategories, allTools] = await Promise.all([
      this.deps.navCategoryProvider.getAllCategories(),
      this.deps.navToolProvider.getAllTools(),
    ]);
    const categoryByName = new Map<string, any>();
    for (const category of allCategories || []) {
      if (category?.name) {
        categoryByName.set(category.name, category);
      }
    }
    const toolByName = new Map<string, any>();
    for (const existingTool of allTools || []) {
      if (existingTool?.name) {
        toolByName.set(existingTool.name, existingTool);
      }
    }

    let successCount = 0;
    const failures: string[] = [];
    for (const tool of navTools) {
      try {
        // Resolve categoryId by categoryName because record IDs are recreated on import.
        const category = categoryByName.get(tool.categoryName);

        if (!category) {
          this.deps.logger.warn(`导航工具 ${tool.name} 的分类 ${tool.categoryName} 不存在，跳过导入`);
          failures.push(tool?.name || 'unknown');
          continue;
        }

        const existing = toolByName.get(tool.name);

        const toolData = {
          ...tool,
          categoryId: category._id,
          updatedAt: new Date(),
        };

        if (existing) {
          await this.deps.navToolProvider.updateTool(existing._id, toolData);
        } else {
          const created = await this.deps.navToolProvider.createTool({
            ...toolData,
            createdAt: tool.createdAt || new Date(),
          });
          if (created && created._id && tool?.name) {
            toolByName.set(tool.name, created);
          }
        }
        successCount++;
      } catch (error) {
        this.deps.logger.warn(`导航工具 ${tool.name} 导入失败: ${error.message}`);
        failures.push(tool?.name || 'unknown');
      }
    }
    throwIfImportFailures('导航工具', failures);
    return successCount;
  }

  async importIconsEnhanced(icons: any[]) {
    let successCount = 0;
    const failures: string[] = [];
    for (const icon of icons) {
      try {
        const existing = await this.deps.iconProvider.getIconByName(icon.name);
        if (existing) {
          await this.deps.iconProvider.updateIcon(icon.name, {
            ...icon,
            updatedAt: new Date(),
          });
        } else {
          await this.deps.iconProvider.createIcon({
            ...icon,
            createdAt: icon.createdAt || new Date(),
            updatedAt: icon.updatedAt || new Date(),
          });
        }
        successCount++;
      } catch (error) {
        this.deps.logger.warn(`图标 ${icon.name} 导入失败: ${error.message}`);
        failures.push(icon?.name || 'unknown');
      }
    }
    throwIfImportFailures('图标', failures);
    return successCount;
  }

  async importPipelinesEnhanced(pipelines: any[]) {
    let successCount = 0;
    const failures: string[] = [];
    for (const pipeline of pipelines) {
      try {
        const { id, ...createDto } = pipeline;
        let existing = null;

        if (id) {
          existing = await this.deps.pipelineProvider.getPipelineById(id);
        }

        if (existing) {
          await this.deps.pipelineProvider.updatePipelineById(existing.id, {
            ...createDto,
            updatedAt: new Date(),
          });
        } else {
          await this.deps.pipelineProvider.createPipeline({
            ...createDto,
            createdAt: createDto.createdAt || new Date(),
            updatedAt: createDto.updatedAt || new Date(),
          });
        }
        successCount++;
      } catch (error) {
        this.deps.logger.warn(`流水线 ${pipeline.name || 'unknown'} 导入失败: ${error.message}`);
        failures.push(pipeline?.name || 'unknown');
      }
    }
    throwIfImportFailures('流水线', failures);
    return successCount;
  }

  async importTokensEnhanced(tokens: any[]) {
    if (!tokens || tokens.length === 0) {
      return;
    }
    await this.deps.tokenProvider.importTokens(tokens);
  }

  async importArticlesEnhanced(
    articles: any[],
    onProgress?: (completed: number, detail?: string) => Promise<void> | void,
  ): Promise<{
    idMap: Map<number, number>;
    ambiguousOldIds: Set<number>;
    importedIds: Set<number>;
    count: number;
  }> {
    const idMap = new Map<number, number>();
    const ambiguousOldIds = new Set<number>();
    const importedIds = new Set<number>();
    if (!articles || articles.length === 0) {
      return { idMap, ambiguousOldIds, importedIds, count: 0 };
    }

    try {
      this.deps.logger.log(`开始快速恢复 ${articles.length} 篇文章...`);
      const rawIdCounts = new Map<number, number>();
      for (const article of articles) {
        const rawId = Number(article?.id);
        if (Number.isFinite(rawId) && rawId > 0) {
          rawIdCounts.set(rawId, (rawIdCounts.get(rawId) || 0) + 1);
        }
      }
      for (const [rawId, count] of rawIdCounts.entries()) {
        if (count > 1) {
          ambiguousOldIds.add(rawId);
        }
      }

      const usedIds = new Set<number>();
      let newIdCount = 0;
      const payloads: any[] = [];

      for (const article of articles) {
        const rawOldId = Number(article?.id);
        let targetId = rawOldId;

        if (!Number.isFinite(targetId) || targetId <= 0 || usedIds.has(targetId)) {
          targetId = await this.deps.articleProvider.getNewId();
          newIdCount++;
          if (article?.id) {
            this.deps.logger.log(`文章ID冲突 (${article.id} -> ${targetId}): ${article.title}`);
          }
        }

        usedIds.add(targetId);
        importedIds.add(targetId);
        if (Number.isFinite(rawOldId) && rawOldId > 0 && !ambiguousOldIds.has(rawOldId)) {
          idMap.set(rawOldId, targetId);
        }
        const { id, _id, __v, ...createDto } = article;
        payloads.push({
          ...createDto,
          id: targetId,
          contentFormat: normalizeContentFormat(createDto.contentFormat),
          coverImage: sanitizePublicImageUrl(createDto.coverImage),
          summary: sanitizeArticleSummary(createDto.summary),
          deleted: createDto.deleted ?? false,
          pathname: createDto.pathname || '',
          createdAt: createDto.createdAt || new Date(),
          updatedAt: createDto.updatedAt || createDto.createdAt || new Date(),
        });
      }

      let processedCount = 0;
      await runWithConcurrency(payloads, getImportConcurrency(payloads.length), async (payload) => {
        await this.deps.structuredDataService.upsertArticle(payload, { skipTagRebuild: true });
        processedCount++;
        if (onProgress && shouldReportProgress(processedCount, payloads.length)) {
          await onProgress(processedCount, payload.title);
        }
      });
      if (typeof this.deps.structuredDataService?.rebuildArticleTagAggregates === 'function') {
        await this.deps.structuredDataService.rebuildArticleTagAggregates();
      }

      this.deps.logger.log(`文章快速恢复完成: 创建 ${payloads.length} 篇, 重新分配ID ${newIdCount} 篇`);
      await this.deps.metaProvider.updateTotalWords('增量导入文章');
      return {
        idMap,
        ambiguousOldIds,
        importedIds,
        count: payloads.length,
      };
    } catch (error) {
      this.deps.logger.error('批量导入文章失败:', error.message);
      throw error;
    }
  }

  async autoCreateCategoriesFromContent(content: any[], contentType: string) {
    if (!content || content.length === 0) return;

    try {
      const categoryNames = new Set<string>();
      content.forEach((item) => {
        if (Array.isArray(item.categories)) {
          for (const category of item.categories) {
            if (typeof category === 'string' && category.trim()) {
              categoryNames.add(category.trim());
            }
          }
        }
        if (item.category && typeof item.category === 'string' && item.category.trim()) {
          categoryNames.add(item.category.trim());
        }
      });

      if (categoryNames.size === 0) {
        this.deps.logger.log(`${contentType} 中没有发现需要创建的分类`);
        return;
      }

      const existingCategories = (await this.deps.categoryProvider.getAllCategories(false)) as string[];
      const existingCategoryNames = new Set(existingCategories);

      let createdCount = 0;
      const failures: string[] = [];
      for (const categoryName of categoryNames) {
        if (!existingCategoryNames.has(categoryName)) {
          try {
            await this.deps.categoryProvider.addOne(categoryName);
            createdCount++;
            this.deps.logger.log(`自动创建分类: ${categoryName}`);
          } catch (error) {
            this.deps.logger.warn(`创建分类 ${categoryName} 失败: ${error.message}`);
            failures.push(categoryName);
          }
        }
      }

      throwIfImportFailures(`${contentType} 分类`, failures);
      this.deps.logger.log(`${contentType} 分类自动创建完成: 新建 ${createdCount} 个分类`);
    } catch (error) {
      this.deps.logger.error(`自动创建${contentType}分类失败:`, error.message);
      throw error;
    }
  }

  async autoCreateNavCategoriesFromTools(navTools: any[]) {
    if (!navTools || navTools.length === 0) return;

    try {
      const categoryNames = new Set<string>();
      navTools.forEach((tool) => {
        if (
          tool.categoryName &&
          typeof tool.categoryName === 'string' &&
          tool.categoryName.trim()
        ) {
          categoryNames.add(tool.categoryName.trim());
        }
      });

      if (categoryNames.size === 0) {
        this.deps.logger.log('导航工具中没有发现需要创建的分类');
        return;
      }

      const existingCategories = await this.deps.navCategoryProvider.getAllCategories();
      const existingCategoryNames = new Set(existingCategories.map((c) => c.name));

      let createdCount = 0;
      const failures: string[] = [];
      for (const categoryName of categoryNames) {
        if (!existingCategoryNames.has(categoryName)) {
          try {
            await this.deps.navCategoryProvider.createCategory({
              name: categoryName,
              description: '',
              sort: 0,
              hide: false,
            });
            createdCount++;
            this.deps.logger.log(`自动创建导航分类: ${categoryName}`);
          } catch (error) {
            this.deps.logger.warn(`创建导航分类 ${categoryName} 失败: ${error.message}`);
            failures.push(categoryName);
          }
        }
      }

      throwIfImportFailures('导航分类自动创建', failures);
      this.deps.logger.log(`导航分类自动创建完成: 新建 ${createdCount} 个分类`);
    } catch (error) {
      this.deps.logger.error('自动创建导航分类失败:', error.message);
      throw error;
    }
  }

  async importDocumentsEnhanced(
    documents: any[],
    onProgress?: (completed: number, detail?: string) => Promise<void> | void,
  ) {
    if (!documents || documents.length === 0) return;

    try {
      this.deps.logger.log(`开始快速恢复 ${documents.length} 个私密文档...`);
      // Insert library roots and shallower path nodes before child documents so parent IDs map cleanly.
      const orderedDocuments = [...documents].sort((a, b) => {
        if (a.type !== b.type) {
          return a.type === 'library' ? -1 : 1;
        }
        const aDepth = Array.isArray(a.path) ? a.path.length : 0;
        const bDepth = Array.isArray(b.path) ? b.path.length : 0;
        if (aDepth !== bDepth) {
          return aDepth - bDepth;
        }
        if ((a.sort_order || 0) !== (b.sort_order || 0)) {
          return (a.sort_order || 0) - (b.sort_order || 0);
        }
        return new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime();
      });

      const idMap = new Map<number, number>();
      const usedIds = new Set<number>();
      let newIdCount = 0;
      const payloads: any[] = [];

      for (const document of orderedDocuments) {
        let targetId = Number(document?.id);

        if (!Number.isFinite(targetId) || targetId <= 0 || usedIds.has(targetId)) {
          targetId = await this.deps.documentProvider.getNewId();
          newIdCount++;
          if (document.id) {
            this.deps.logger.log(`文档ID冲突 (${document.id} -> ${targetId}): ${document.title}`);
          }
        }

        if (typeof document.id === 'number') {
          idMap.set(document.id, targetId);
        }
        usedIds.add(targetId);
        const { id, _id, __v, ...createDto } = document;
        const mappedParentId =
          createDto.parent_id === null || createDto.parent_id === undefined
            ? createDto.parent_id
            : idMap.get(createDto.parent_id) ?? createDto.parent_id;
        const mappedLibraryId =
          createDto.library_id === null || createDto.library_id === undefined
            ? createDto.library_id
            : idMap.get(createDto.library_id) ?? createDto.library_id;
        const mappedPath = Array.isArray(createDto.path)
          ? createDto.path.map((pathId: number) => idMap.get(pathId) ?? pathId)
          : [];

        payloads.push({
          ...createDto,
          id: targetId!,
          parent_id: mappedParentId,
          library_id: mappedLibraryId,
          path: mappedPath,
          deleted: createDto.deleted ?? false,
          createdAt: createDto.createdAt || new Date(),
          updatedAt: createDto.updatedAt || createDto.createdAt || new Date(),
        });
      }

      let processedCount = 0;
      await runWithConcurrency(
        payloads,
        getImportConcurrency(payloads.length, 6),
        async (payload) => {
          const newDocument = new this.deps.documentProvider['documentModel'](payload);
          await newDocument.save();
          processedCount++;
          if (onProgress && shouldReportProgress(processedCount, orderedDocuments.length)) {
            await onProgress(processedCount, payload.title);
          }
        },
      );

      this.deps.logger.log(
        `私密文档快速恢复完成: 创建 ${payloads.length} 个, 重新分配ID ${newIdCount} 个`,
      );
    } catch (error) {
      this.deps.logger.error('批量导入私密文档失败:', error.message);
      throw error;
    }
  }
}
