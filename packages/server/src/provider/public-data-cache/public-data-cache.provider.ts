import { Injectable } from '@nestjs/common';
import { CacheProvider } from '../cache/cache.provider';

@Injectable()
export class PublicDataCacheProvider {
  constructor(private readonly cacheProvider: CacheProvider) {}

  async clearAllPublicData() {
    await Promise.all([
      this.cacheProvider.delPattern('public:*'),
      this.cacheProvider.delPattern('tag:*'),
      this.cacheProvider.delPattern('analysis:*'),
      this.cacheProvider.delPattern('welcome:insights:*'),
    ]);
  }

  async clearArticleRelatedData() {
    await Promise.all([
      this.cacheProvider.del('public:meta'),
      this.cacheProvider.del('public:site-stats'),
      this.cacheProvider.del('public:category:all'),
      this.cacheProvider.del('public:category:summary'),
      this.cacheProvider.del('public:tag:all'),
      this.cacheProvider.delPattern('public:archive:*'),
      this.cacheProvider.delPattern('public:category:archive:*'),
      this.cacheProvider.delPattern('public:tag:archive:*'),
      this.cacheProvider.delPattern('public:timeline*'),
      this.cacheProvider.delPattern('public:article:engagement:*'),
      this.cacheProvider.delPattern('public:article:fragments:*'),
      this.cacheProvider.delPattern('public:article:related:*'),
      this.cacheProvider.delPattern('tag:*'),
      this.cacheProvider.delPattern('analysis:*'),
      this.cacheProvider.delPattern('welcome:insights:*'),
    ]);
  }

  async clearTagData() {
    await Promise.all([
      this.cacheProvider.del('public:meta'),
      this.cacheProvider.del('public:site-stats'),
      this.cacheProvider.del('public:tag:all'),
      this.cacheProvider.delPattern('public:archive:*'),
      this.cacheProvider.delPattern('public:category:archive:*'),
      this.cacheProvider.delPattern('public:tag:archive:*'),
      this.cacheProvider.delPattern('tag:*'),
      this.cacheProvider.delPattern('analysis:*'),
    ]);
  }

  async clearMetaData() {
    await Promise.all([
      this.cacheProvider.del('public:meta'),
      this.cacheProvider.del('public:site-info'),
      this.cacheProvider.del('public:site-stats'),
      this.cacheProvider.delPattern('analysis:*'),
    ]);
  }

  async clearNavData() {
    await Promise.all([
      this.cacheProvider.del('public:nav:data'),
      this.cacheProvider.del('public:nav:admin-data'),
    ]);
  }

  async clearViewerData(articleKeys?: Array<string | number>) {
    const hasExplicitArticleKeys = Array.isArray(articleKeys);
    const normalizedArticleKeys = hasExplicitArticleKeys
      ? Array.from(
          new Set(
            articleKeys
              .map((item) => String(item ?? '').trim())
              .filter(Boolean),
          ),
        )
      : [];
    await Promise.all([
      this.cacheProvider.del('public:meta'),
      ...(hasExplicitArticleKeys
        ? normalizedArticleKeys.map((key) =>
            this.cacheProvider.del(`public:article:engagement:${key}`),
          )
        : [this.cacheProvider.delPattern('public:article:engagement:*')]),
      this.cacheProvider.delPattern('analysis:*'),
      this.cacheProvider.delPattern('welcome:insights:*'),
    ]);
  }
}
