import { Logger } from '@nestjs/common';
import type { QueryExecutor } from 'src/storage/structured-data.schema';
import type { StructuredDataService } from 'src/storage/structured-data.service';

const logger = new Logger('ArticleMaintenanceHelper');

export interface ArticleRevisionMaintenanceHooks {
  remapArticleIds?: (
    idMapping: Map<number, number>,
    deletedArticleIds?: number[],
    query?: QueryExecutor,
  ) => Promise<void>;
  deleteArticleIds?: (articleIds: number[], query?: QueryExecutor) => Promise<void>;
  remapReactionArticleIds?: (
    idMapping: Map<number, number>,
    deletedArticleIds?: number[],
  ) => Promise<void>;
  deleteReactionArticleIds?: (articleIds: number[]) => Promise<void>;
}

export async function reorderArticleIds(
  structuredDataService: StructuredDataService,
  revisionHooks?: ArticleRevisionMaintenanceHooks,
) {
  try {
    logger.log('Starting article ID reorder...');
    const result = await structuredDataService.reorderArticlesStructured({
      deleteArticleIds: async (articleIds, query) => {
        await revisionHooks?.deleteArticleIds?.(articleIds, query);
      },
      remapArticleIds: async (idMapping, deletedArticleIds, query) => {
        await revisionHooks?.remapArticleIds?.(idMapping, deletedArticleIds, query);
      },
    });

    if (result.totalArticles === 0) {
      return {
        totalArticles: 0,
        updatedReferences: 0,
        customPathArticles: 0,
        message: '没有找到需要重排的文章',
      };
    }

    await revisionHooks?.remapReactionArticleIds?.(result.idMapping, result.deletedArticleIds);
    logger.log('Completed article ID reorder');

    return {
      totalArticles: result.totalArticles,
      updatedReferences: result.updatedReferences,
      customPathArticles: result.customPathArticles,
      message: '文章序号重排成功完成',
    };
  } catch (error) {
    logger.error(`Failed to reorder article IDs: ${error?.message || error}`, error?.stack);
    throw new Error(`文章序号重排失败: ${error.message}`);
  }
}

export async function fixNegativeIds(
  structuredDataService: StructuredDataService,
  revisionHooks?: ArticleRevisionMaintenanceHooks,
) {
  try {
    logger.log('Starting negative article ID repair...');
    const result = await structuredDataService.fixNegativeArticleIdsStructured({
      remapArticleIds: async (idMapping, deletedArticleIds, query) => {
        await revisionHooks?.remapArticleIds?.(idMapping, deletedArticleIds, query);
      },
    });

    if (result.fixedCount === 0) {
      return {
        fixedCount: 0,
        message: '没有找到负数ID的文章',
      };
    }

    await revisionHooks?.remapReactionArticleIds?.(result.idMapping, []);
    logger.log('Completed negative article ID repair');

    return {
      fixedCount: result.fixedCount,
      message: '负数ID修复成功完成',
    };
  } catch (error) {
    logger.error(`Failed to repair negative article IDs: ${error?.message || error}`, error?.stack);
    throw new Error(`修复负数ID失败: ${error.message}`);
  }
}

export async function cleanupTempIds(
  structuredDataService: StructuredDataService,
  revisionHooks?: ArticleRevisionMaintenanceHooks,
) {
  try {
    logger.log('Starting temporary article ID cleanup...');
    const result = await structuredDataService.cleanupTempArticleIdsStructured({
      deleteArticleIds: async (articleIds, query) => {
        await revisionHooks?.deleteArticleIds?.(articleIds, query);
      },
    });

    if (result.cleanedCount === 0) {
      return {
        cleanedCount: 0,
        message: '没有找到需要清理的临时ID文章',
      };
    }

    await revisionHooks?.deleteReactionArticleIds?.(result.cleanedIds);
    logger.log(`Completed temporary article ID cleanup (${result.cleanedCount} articles removed)`);

    return {
      cleanedCount: result.cleanedCount,
      message: `成功清理 ${result.cleanedCount} 篇临时ID文章`,
    };
  } catch (error) {
    logger.error(`Failed to clean temporary article IDs: ${error?.message || error}`, error?.stack);
    throw new Error(`清理临时ID失败: ${error.message}`);
  }
}

export async function cleanupDuplicatePathnames(structuredDataService: StructuredDataService) {
  logger.log('Starting duplicate custom pathname cleanup...');
  const result = await structuredDataService.cleanupDuplicateArticlePathnamesStructured();
  logger.log(`Duplicate pathname cleanup completed (${result.cleanedCount} articles updated)`);
  return result;
}
