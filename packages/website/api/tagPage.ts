export interface TagSummary {
  name: string;
  articleCount?: number;
}

export interface TagPageData {
  tags: TagSummary[];
  total: number;
  page: number;
  totalPages: number;
}

export interface TagQuery {
  page: number;
  search: string;
  sortBy: 'articleCount' | 'name';
  sortOrder: 'asc' | 'desc';
}

export const defaultTagQuery: TagQuery = {
  page: 1,
  search: '',
  sortBy: 'articleCount',
  sortOrder: 'desc',
};

export async function fetchTagPage(
  query: TagQuery,
  baseUrl = '/',
  options?: RequestInit,
): Promise<TagPageData> {
  const params = new URLSearchParams({
    page: String(query.page),
    pageSize: '100',
    sortBy: query.sortBy,
    sortOrder: query.sortOrder,
  });
  if (query.search) params.set('search', query.search);
  const response = await fetch(`${baseUrl}api/public/tags/paginated?${params}`, options);
  if (!response.ok) throw new Error('Tag request failed');
  const { data, statusCode } = await response.json();
  if (statusCode !== 200 || !Array.isArray(data?.tags)) throw new Error('Invalid tag page');
  return {
    tags: data.tags.map(({ name, articleCount }: TagSummary) => ({ name, articleCount })),
    total: data.total,
    page: data.page,
    totalPages: Math.max(1, data.totalPages),
  };
}

export function filterTagPage(source: TagPageData, query: TagQuery): TagPageData {
  const search = query.search.toLowerCase();
  const tags = source.tags.filter(({ name }) => name.toLowerCase().includes(search));
  const direction = query.sortOrder === 'asc' ? 1 : -1;
  tags.sort((left, right) => {
    const byName = left.name.localeCompare(right.name, 'zh-CN');
    if (query.sortBy === 'name') return direction * byName;
    return direction * ((left.articleCount ?? 0) - (right.articleCount ?? 0)) || byName;
  });
  return { tags, total: tags.length, page: 1, totalPages: 1 };
}
