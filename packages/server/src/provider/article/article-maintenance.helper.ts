import { Logger } from '@nestjs/common';
import { Model } from 'src/storage/mongoose-compat';
import { ArticleDocument } from 'src/scheme/article.schema';

const logger = new Logger('ArticleMaintenanceHelper');

export type RefreshStructuredArticles = (reason: string) => Promise<void>;

export interface ArticleRevisionMaintenanceHooks {
  remapArticleIds?: (
    idMapping: Map<number, number>,
    deletedArticleIds?: number[],
  ) => Promise<void>;
  deleteArticleIds?: (articleIds: number[]) => Promise<void>;
}

export async function reorderArticleIds(
  articleModel: Model<ArticleDocument>,
  refreshStructuredArticles: RefreshStructuredArticles,
  revisionHooks?: ArticleRevisionMaintenanceHooks,
) {
  try {
    logger.log('Starting article ID reorder...');

    const articles = await articleModel
      .find({
        $or: [{ deleted: false }, { deleted: { $exists: false } }],
      })
      .sort({ createdAt: 1 })
      .exec();

    if (articles.length === 0) {
      return {
        totalArticles: 0,
        updatedReferences: 0,
        customPathArticles: 0,
        message: '没有找到需要重排的文章',
      };
    }

    const idMapping = new Map<number, number>();
    const reorderItems = [];

    let newId = 1;
    for (const article of articles) {
      idMapping.set(article.id, newId);
      reorderItems.push({
        oldId: article.id,
        newId: newId,
        hasCustomPath: !!article.pathname,
        pathname: article.pathname,
        article: article,
      });
      newId++;
    }

    const customPathCount = reorderItems.filter((item) => item.hasCustomPath).length;
    logger.log(`Preparing to reorder ${articles.length} articles (${customPathCount} with custom paths)`);

    logger.debug('Pre-checking target article ID range...');
    const maxTargetId = articles.length;
    const conflictingArticles = await articleModel
      .find({
        id: { $lte: maxTargetId },
        _id: { $nin: articles.map((a) => a._id) },
      })
      .exec();
    const conflictingOriginalIds = conflictingArticles.map((article) => article.id);

    if (conflictingArticles.length > 0) {
      logger.log(
        `Found ${conflictingArticles.length} conflicting articles, relocating to temporary safe range`,
      );
      const SAFE_ID_START = 50000;
      for (let i = 0; i < conflictingArticles.length; i++) {
        await articleModel.updateOne(
          { id: conflictingArticles[i].id },
          {
            id: SAFE_ID_START + i,
            updatedAt: new Date(),
          },
        );
        logger.debug(`Relocated conflicting article: ${conflictingArticles[i].id} -> ${SAFE_ID_START + i}`);
      }
    }

    let updatedReferences = 0;
    const linkRegex = /\/post\/(\d+)/g;

    for (const article of articles) {
      let contentChanged = false;
      let newContent = article.content;

      newContent = newContent.replace(linkRegex, (match: string, oldIdStr: string) => {
        const oldReferencedId = parseInt(oldIdStr, 10);
        const newReferencedId = idMapping.get(oldReferencedId);

        if (newReferencedId && newReferencedId !== oldReferencedId) {
          contentChanged = true;
          updatedReferences++;
          logger.debug(
            `Updated internal link: ${match} -> /post/${newReferencedId} (article ${article.id})`,
          );
          return `/post/${newReferencedId}`;
        }
        return match;
      });

      if (contentChanged) {
        await articleModel.updateOne(
          { id: article.id },
          {
            content: newContent,
            updatedAt: new Date(),
          },
        );
      }
    }

    const TEMP_ID_OFFSET = 100000;

    logger.log('Phase 1: moving articles to temporary ID range...');
    for (let i = 0; i < reorderItems.length; i++) {
      const item = reorderItems[i];
      await articleModel.updateOne(
        { id: item.oldId },
        {
          id: TEMP_ID_OFFSET + i,
          updatedAt: new Date(),
        },
      );
      logger.debug(`Moved to temporary ID: ${item.oldId} -> ${TEMP_ID_OFFSET + i}`);
    }

    logger.log('Phase 2: moving articles to final IDs...');
    for (let i = 0; i < reorderItems.length; i++) {
      const item = reorderItems[i];
      await articleModel.updateOne(
        { id: TEMP_ID_OFFSET + i },
        {
          id: item.newId,
          updatedAt: new Date(),
        },
      );
      logger.debug(`Moved to final ID: ${TEMP_ID_OFFSET + i} -> ${item.newId}`);
    }

    logger.log('Cleaning up conflicting articles...');
    if (conflictingArticles.length > 0) {
      const SAFE_ID_START = 50000;
      for (let i = 0; i < conflictingArticles.length; i++) {
        const safeId = SAFE_ID_START + i;
        await articleModel.deleteOne({ id: safeId });
        logger.debug(`Deleted conflicting article: ID ${safeId}`);
      }
    }

    logger.log('Completed article ID reorder');
    logger.log('Note: viewer statistics cache may need manual refresh after article ID changes');

    await refreshStructuredArticles('article-reorder');
    await revisionHooks?.remapArticleIds?.(idMapping, conflictingOriginalIds);

    return {
      totalArticles: articles.length,
      updatedReferences,
      customPathArticles: customPathCount,
      message: '文章序号重排成功完成',
    };
  } catch (error) {
    logger.error(`Failed to reorder article IDs: ${error?.message || error}`, error?.stack);
    throw new Error(`文章序号重排失败: ${error.message}`);
  }
}

export async function fixNegativeIds(
  articleModel: Model<ArticleDocument>,
  refreshStructuredArticles: RefreshStructuredArticles,
  revisionHooks?: ArticleRevisionMaintenanceHooks,
) {
  try {
    logger.log('Starting negative article ID repair...');

    const negativeIdArticles = await articleModel
      .find({ id: { $lt: 0 } })
      .sort({ id: 1 })
      .exec();

    if (negativeIdArticles.length === 0) {
      return {
        fixedCount: 0,
        message: '没有找到负数ID的文章',
      };
    }

    logger.log(`Found ${negativeIdArticles.length} articles with negative IDs`);

    const maxPositiveIdResult = await articleModel
      .find({ id: { $gt: 0 } })
      .sort({ id: -1 })
      .limit(1);

    let nextId = maxPositiveIdResult.length > 0 ? maxPositiveIdResult[0].id + 1 : 1;
    const idMapping = new Map<number, number>();

    for (const article of negativeIdArticles) {
      await articleModel.updateOne(
        { id: article.id },
        {
          id: nextId,
          updatedAt: new Date(),
        },
      );
      idMapping.set(article.id, nextId);
      logger.debug(`Repaired article ID: ${article.id} -> ${nextId} (${article.title})`);
      nextId++;
    }

    logger.log('Completed negative article ID repair');
    await refreshStructuredArticles('article-fix-negative-ids');
    await revisionHooks?.remapArticleIds?.(idMapping);

    return {
      fixedCount: negativeIdArticles.length,
      message: '负数ID修复成功完成',
    };
  } catch (error) {
    logger.error(`Failed to repair negative article IDs: ${error?.message || error}`, error?.stack);
    throw new Error(`修复负数ID失败: ${error.message}`);
  }
}

export async function cleanupTempIds(
  articleModel: Model<ArticleDocument>,
  refreshStructuredArticles: RefreshStructuredArticles,
  revisionHooks?: ArticleRevisionMaintenanceHooks,
) {
  try {
    logger.log('Starting temporary article ID cleanup...');

    const tempIdArticles = await articleModel.find({ id: { $gte: 50000 } }).exec();

    if (tempIdArticles.length === 0) {
      return {
        cleanedCount: 0,
        message: '没有找到需要清理的临时ID文章',
      };
    }

    logger.log(`Found ${tempIdArticles.length} articles with temporary IDs`);

    let cleanedCount = 0;
    const cleanedIds: number[] = [];
    for (const article of tempIdArticles) {
      await articleModel.deleteOne({ id: article.id });
      cleanedIds.push(article.id);
      logger.debug(`Deleted temporary ID article: ${article.id} - ${article.title}`);
      cleanedCount++;
    }

    await refreshStructuredArticles('article-cleanup-temp-ids');
    await revisionHooks?.deleteArticleIds?.(cleanedIds);

    return {
      cleanedCount: cleanedCount,
      message: `成功清理 ${cleanedCount} 篇临时ID文章`,
    };
  } catch (error) {
    logger.error(`Failed to clean temporary article IDs: ${error?.message || error}`, error?.stack);
    throw new Error(`清理临时ID失败: ${error.message}`);
  }
}

export async function cleanupDuplicatePathnames(
  articleModel: Model<ArticleDocument>,
  refreshStructuredArticles: RefreshStructuredArticles,
) {
  logger.log('Starting duplicate custom pathname cleanup...');

  const articlesWithPathname = await articleModel
    .find({
      pathname: { $exists: true, $ne: '' },
      $and: [
        {
          $or: [{ deleted: false }, { deleted: { $exists: false } }],
        },
      ],
    })
    .sort({ createdAt: 1 })
    .exec();

  if (articlesWithPathname.length === 0) {
    logger.log('No articles with custom pathnames found');
    return { cleanedCount: 0 };
  }

  const pathnameGroups = new Map<string, any[]>();
  for (const article of articlesWithPathname) {
    const pathname = article.pathname.trim();
    if (!pathnameGroups.has(pathname)) {
      pathnameGroups.set(pathname, []);
    }
    pathnameGroups.get(pathname)!.push(article);
  }

  let cleanedCount = 0;

  for (const [pathname, articles] of pathnameGroups) {
    if (articles.length > 1) {
      logger.log(`Found duplicate pathname "${pathname}" across ${articles.length} articles`);

      for (let i = 1; i < articles.length; i++) {
        const article = articles[i];
        await articleModel.updateOne({ id: article.id }, { $unset: { pathname: '' } });
        logger.debug(`Cleared duplicate pathname on article ID ${article.id} ("${article.title}")`);
        cleanedCount++;
      }
    }
  }

  if (cleanedCount > 0) {
    await refreshStructuredArticles('article-cleanup-duplicate-pathnames');
  }
  logger.log(`Duplicate pathname cleanup completed (${cleanedCount} articles updated)`);
  return { cleanedCount };
}
