import {
  ADDITIVE_CREATE_ANNOTATIONS,
  DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
  DESTRUCTIVE_NON_IDEMPOTENT_ANNOTATIONS,
  READ_ONLY_ANNOTATIONS,
  requireIsoDateTime,
  requireOptionalHttpOrStaticUrl,
  requirePositiveInt,
  requireSeriesSlug,
  requireSinglePathSegment,
  requireString,
} from './validation.mjs';

export const ARTICLE_TOOLS = [
  {
    name: 'list_articles',
    description: 'List published or hidden articles with pagination and optional filters.',
    requiredScope: 'content:read',
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        page: { type: 'integer', minimum: 1, default: 1 },
        pageSize: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
        category: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
        title: { type: 'string' },
        toListView: { type: 'boolean', default: true },
        sortCreatedAt: { type: 'string', enum: ['asc', 'desc'] },
        sortTop: { type: 'string', enum: ['asc', 'desc'] },
      },
      additionalProperties: false,
    },
    handler: (client, args) => client.listArticles(args),
  },
  {
    name: 'get_article',
    description:
      'Fetch a single article with full Markdown or single-file HTML content and contentFormat by numeric ID or pathname.',
    requiredScope: 'content:read',
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        idOrPathname: { type: 'string', description: 'Numeric article ID or URL pathname slug' },
      },
      required: ['idOrPathname'],
      additionalProperties: false,
    },
    handler: (client, args) =>
      client.getArticle(requireSinglePathSegment(args.idOrPathname, 'idOrPathname')),
  },
  {
    name: 'create_article',
    description: 'Create and immediately publish (or hide/encrypt) an article.',
    requiredScope: 'content:write',
    annotations: ADDITIVE_CREATE_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        category: { type: 'string' },
        categories: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional multi-category names array',
        },
        content: { type: 'string', default: '' },
        contentFormat: {
          type: 'string',
          enum: ['markdown', 'html'],
          description: 'Content format: "markdown" (default) or "html" (single-file sandboxed HTML)',
        },
        tags: { type: 'array', items: { type: 'string' } },
        pathname: { type: 'string', description: 'Custom URL slug; cannot be digits-only' },
        coverImage: {
          type: ['string', 'null'],
          description: 'Optional cover image path (/static/...) or http(s):// URL',
        },
        summary: {
          type: ['string', 'null'],
          description: 'Optional manual summary (plain text, up to 500 characters)',
        },
        createdAt: {
          type: 'string',
          description: 'Optional ISO-8601 creation timestamp for backfilling older posts',
        },
        top: { type: 'number', default: 0 },
        hidden: { type: 'boolean', default: false },
        private: { type: 'boolean', default: false },
        password: { type: 'string' },
        copyright: { type: 'string' },
      },
      required: ['title', 'category'],
      additionalProperties: false,
    },
    handler: (client, args) => {
      const payload = {
        ...args,
        title: requireString(args.title, 'title'),
        category: requireString(args.category, 'category'),
        content: typeof args.content === 'string' ? args.content : '',
      };
      if (args.createdAt !== undefined) {
        payload.createdAt = requireIsoDateTime(args.createdAt, 'createdAt');
      }
      if (args.coverImage !== undefined && args.coverImage !== null) {
        payload.coverImage = requireOptionalHttpOrStaticUrl(args.coverImage, 'coverImage');
      }
      return client.createArticle(payload);
    },
  },
  {
    name: 'update_article',
    description:
      'Update fields or Markdown/HTML content of an existing article by numeric ID. Omitting contentFormat preserves the article existing format.',
    requiredScope: 'content:write',
    annotations: DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', minimum: 1 },
        title: { type: 'string' },
        category: { type: 'string' },
        categories: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional multi-category names array',
        },
        content: { type: 'string' },
        contentFormat: {
          type: 'string',
          enum: ['markdown', 'html'],
          description:
            'Optional content format ("markdown" or "html"). Omitting contentFormat preserves the existing format.',
        },
        tags: { type: 'array', items: { type: 'string' } },
        pathname: { type: 'string' },
        coverImage: {
          type: ['string', 'null'],
          description: 'Optional cover image path (/static/...) or http(s):// URL (null to clear)',
        },
        summary: {
          type: ['string', 'null'],
          description: 'Optional manual summary up to 500 characters (null to clear)',
        },
        createdAt: {
          type: 'string',
          description: 'Optional ISO-8601 creation timestamp with timezone',
        },
        top: { type: 'number' },
        hidden: { type: 'boolean' },
        private: { type: 'boolean' },
        password: { type: 'string' },
        copyright: { type: 'string' },
      },
      required: ['id'],
      additionalProperties: false,
    },
    handler: (client, args) => {
      const id = requirePositiveInt(args.id, 'id');
      const { id: _ignored, ...payload } = args;
      if (payload.title !== undefined) {
        payload.title = requireString(payload.title, 'title');
      }
      if (payload.category !== undefined) {
        payload.category = requireString(payload.category, 'category');
      }
      if (payload.coverImage !== undefined && payload.coverImage !== null) {
        payload.coverImage = requireOptionalHttpOrStaticUrl(payload.coverImage, 'coverImage');
      }
      if (payload.createdAt !== undefined) {
        payload.createdAt = requireIsoDateTime(payload.createdAt, 'createdAt');
      }
      return client.updateArticle(id, payload);
    },
  },
  {
    name: 'delete_article',
    description: 'Soft-delete an article by numeric ID.',
    requiredScope: 'content:write',
    annotations: DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', minimum: 1 },
      },
      required: ['id'],
      additionalProperties: false,
    },
    handler: (client, args) => client.deleteArticle(requirePositiveInt(args.id, 'id')),
  },
  {
    name: 'list_article_revisions',
    description: 'List historical revision snapshots saved for an article by numeric ID.',
    requiredScope: 'content:read',
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', minimum: 1 },
        limit: { type: 'integer', minimum: 1, maximum: 100, default: 30 },
      },
      required: ['id'],
      additionalProperties: false,
    },
    handler: (client, args) =>
      client.listArticleRevisions(requirePositiveInt(args.id, 'id'), args.limit ?? 30),
  },
  {
    name: 'get_article_revision',
    description: 'Fetch full content and metadata of a specific article revision snapshot.',
    requiredScope: 'content:read',
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', minimum: 1 },
        revisionId: { type: 'integer', minimum: 1 },
      },
      required: ['id', 'revisionId'],
      additionalProperties: false,
    },
    handler: (client, args) =>
      client.getArticleRevision(
        requirePositiveInt(args.id, 'id'),
        requirePositiveInt(args.revisionId, 'revisionId'),
      ),
  },
  {
    name: 'restore_article_revision',
    description:
      'Restore an article to a previous revision snapshot (automatically saves pre-restore state first).',
    requiredScope: 'content:write',
    annotations: DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', minimum: 1 },
        revisionId: { type: 'integer', minimum: 1 },
      },
      required: ['id', 'revisionId'],
      additionalProperties: false,
    },
    handler: (client, args) =>
      client.restoreArticleRevision(
        requirePositiveInt(args.id, 'id'),
        requirePositiveInt(args.revisionId, 'revisionId'),
      ),
  },
  {
    name: 'hybrid_search_blog',
    description:
      'Run keyword + pgvector semantic hybrid search across historical articles, drafts, moments, and private documents (plus mindmaps with admin:full) to recall prior posts, avoid duplicate topics, and insert internal links (/post/<pathname || id> or /post/<pathname || id>#<headingAnchor>). Requires content:read scope.',
    requiredScope: 'content:read',
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Search keywords, phrase, or natural-language question',
        },
        type: {
          type: 'string',
          enum: ['article', 'moment', 'draft', 'document', 'mindmap'],
          description: 'Optional content type filter (mindmap requires admin:full scope)',
        },
        mode: {
          type: 'string',
          enum: ['auto', 'hybrid', 'keyword'],
          default: 'auto',
          description: 'Retrieval mode: auto, hybrid, or keyword',
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 100,
          default: 20,
          description: 'Maximum number of matched sources to return (1-100)',
        },
      },
      required: ['query'],
      additionalProperties: false,
    },
    handler: (client, args) => {
      const payload = {
        query: requireString(args.query, 'query'),
      };
      if (args.limit !== undefined) payload.limit = args.limit;
      if (args.mode !== undefined) payload.mode = args.mode;
      if (args.type !== undefined) payload.type = args.type;
      return client.hybridSearchBlog(payload);
    },
  },
  {
    name: 'list_series',
    description: 'List article series collections with pagination and status/keyword filters.',
    requiredScope: 'content:read',
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        page: { type: 'integer', minimum: 1, default: 1 },
        pageSize: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
        status: { type: 'string', enum: ['draft', 'published', 'archived', 'all'] },
        keyword: { type: 'string' },
      },
      additionalProperties: false,
    },
    handler: (client, args) => client.listSeries(args),
  },
  {
    name: 'get_series',
    description: 'Fetch a series collection and its ordered chapter items by numeric ID.',
    requiredScope: 'content:read',
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', minimum: 1 },
      },
      required: ['id'],
      additionalProperties: false,
    },
    handler: (client, args) => client.getSeries(requirePositiveInt(args.id, 'id')),
  },
  {
    name: 'create_series',
    description: 'Create a new article series collection.',
    requiredScope: 'content:write',
    annotations: ADDITIVE_CREATE_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        slug: {
          type: 'string',
          description: 'Lowercase ASCII slug matching ^[a-z0-9]+(-[a-z0-9]+)*$',
        },
        title: { type: 'string' },
        description: { type: 'string', default: '' },
        coverImage: { type: ['string', 'null'] },
        status: { type: 'string', enum: ['draft', 'published', 'archived'], default: 'draft' },
        sortOrder: { type: 'integer', default: 0 },
      },
      required: ['slug', 'title'],
      additionalProperties: false,
    },
    handler: (client, args) =>
      client.createSeries({
        slug: requireSeriesSlug(args.slug, 'slug'),
        title: requireString(args.title, 'title'),
        ...(args.description !== undefined ? { description: args.description } : {}),
        ...(args.coverImage !== undefined
          ? {
              coverImage:
                args.coverImage === null
                  ? null
                  : requireOptionalHttpOrStaticUrl(args.coverImage, 'coverImage'),
            }
          : {}),
        ...(args.status !== undefined ? { status: args.status } : {}),
        ...(args.sortOrder !== undefined ? { sortOrder: args.sortOrder } : {}),
      }),
  },
  {
    name: 'update_series',
    description: 'Update metadata or publish status of an existing series by numeric ID.',
    requiredScope: 'content:write',
    annotations: DESTRUCTIVE_NON_IDEMPOTENT_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', minimum: 1 },
        slug: { type: 'string' },
        title: { type: 'string' },
        description: { type: 'string' },
        coverImage: { type: ['string', 'null'] },
        status: { type: 'string', enum: ['draft', 'published', 'archived'] },
        sortOrder: { type: 'integer' },
      },
      required: ['id'],
      additionalProperties: false,
    },
    handler: (client, args) => {
      const id = requirePositiveInt(args.id, 'id');
      const { id: _ignored, ...payload } = args;
      if (payload.slug !== undefined) {
        payload.slug = requireSeriesSlug(payload.slug, 'slug');
      }
      if (payload.title !== undefined) {
        payload.title = requireString(payload.title, 'title');
      }
      if (payload.coverImage !== undefined && payload.coverImage !== null) {
        payload.coverImage = requireOptionalHttpOrStaticUrl(payload.coverImage, 'coverImage');
      }
      if (Object.keys(payload).length === 0) {
        throw new Error('At least one updatable field is required');
      }
      return client.updateSeries(id, payload);
    },
  },
  {
    name: 'set_series_items',
    description:
      'Atomically replace and reorder the article IDs in a series using optimistic expectedVersion.',
    requiredScope: 'content:write',
    annotations: DESTRUCTIVE_NON_IDEMPOTENT_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', minimum: 1 },
        expectedVersion: { type: 'integer', minimum: 1 },
        articleIds: { type: 'array', items: { type: 'integer', minimum: 1 } },
      },
      required: ['id', 'articleIds'],
      additionalProperties: false,
    },
    handler: (client, args) =>
      client.setSeriesItems(requirePositiveInt(args.id, 'id'), {
        ...(args.expectedVersion !== undefined ? { expectedVersion: args.expectedVersion } : {}),
        articleIds: args.articleIds.map((item, idx) =>
          requirePositiveInt(item, `articleIds[${idx}]`),
        ),
      }),
  },
  {
    name: 'delete_series',
    description: 'Delete a series collection without deleting its member articles.',
    requiredScope: 'content:write',
    annotations: DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', minimum: 1 },
      },
      required: ['id'],
      additionalProperties: false,
    },
    handler: (client, args) => client.deleteSeries(requirePositiveInt(args.id, 'id')),
  },
];
