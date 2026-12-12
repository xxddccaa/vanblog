const requireString = (value, field) => {
  const str = typeof value === 'string' ? value.trim() : '';
  if (!str) {
    throw new Error(`${field} must be a non-empty string`);
  }
  return str;
};

const requirePositiveInt = (value, field) => {
  const num = Number(value);
  if (!Number.isSafeInteger(num) || num <= 0) {
    throw new Error(`${field} must be a positive integer`);
  }
  return num;
};

export const TOOL_DEFINITIONS = [
  {
    name: 'verify_token',
    description: 'Verify the configured VanBlog API token and inspect granted scopes.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'list_articles',
    description: 'List published or hidden articles with pagination and optional filters.',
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
  },
  {
    name: 'get_article',
    description: 'Fetch a single article with full markdown content by numeric ID or pathname.',
    inputSchema: {
      type: 'object',
      properties: {
        idOrPathname: { type: 'string', description: 'Numeric article ID or URL pathname slug' },
      },
      required: ['idOrPathname'],
      additionalProperties: false,
    },
  },
  {
    name: 'create_article',
    description: 'Create and immediately publish (or hide/encrypt) an article.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        category: { type: 'string' },
        content: { type: 'string', default: '' },
        tags: { type: 'array', items: { type: 'string' } },
        pathname: { type: 'string', description: 'Custom URL slug; cannot be digits-only' },
        top: { type: 'number', default: 0 },
        hidden: { type: 'boolean', default: false },
        private: { type: 'boolean', default: false },
        password: { type: 'string' },
        copyright: { type: 'string' },
      },
      required: ['title', 'category'],
      additionalProperties: false,
    },
  },
  {
    name: 'update_article',
    description: 'Update fields or markdown content of an existing article by numeric ID.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', minimum: 1 },
        title: { type: 'string' },
        category: { type: 'string' },
        content: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
        pathname: { type: 'string' },
        top: { type: 'number' },
        hidden: { type: 'boolean' },
        private: { type: 'boolean' },
        password: { type: 'string' },
        copyright: { type: 'string' },
      },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'delete_article',
    description: 'Soft-delete an article by numeric ID.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', minimum: 1 },
      },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_article_revisions',
    description: 'List historical revision snapshots saved for an article by numeric ID.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', minimum: 1 },
        limit: { type: 'integer', minimum: 1, maximum: 100, default: 30 },
      },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_article_revision',
    description: 'Fetch full content and metadata of a specific article revision snapshot.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', minimum: 1 },
        revisionId: { type: 'integer', minimum: 1 },
      },
      required: ['id', 'revisionId'],
      additionalProperties: false,
    },
  },
  {
    name: 'restore_article_revision',
    description: 'Restore an article to a previous revision snapshot (automatically saves pre-restore state first).',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', minimum: 1 },
        revisionId: { type: 'integer', minimum: 1 },
      },
      required: ['id', 'revisionId'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_drafts',
    description: 'List unpublished drafts with pagination and optional filters.',
    inputSchema: {
      type: 'object',
      properties: {
        page: { type: 'integer', minimum: 1, default: 1 },
        pageSize: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
        category: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
        title: { type: 'string' },
        toListView: { type: 'boolean', default: true },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_draft',
    description: 'Fetch a single draft by numeric ID.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', minimum: 1 },
      },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'create_draft',
    description: 'Save a new draft without publishing it to the public site (optionally schedule publish).',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        category: { type: 'string' },
        content: { type: 'string', default: '' },
        tags: { type: 'array', items: { type: 'string' } },
        scheduledAt: {
          type: ['string', 'null'],
          description: 'Optional ISO-8601 timestamp to schedule automatic publication',
        },
        scheduledOptions: {
          type: ['object', 'null'],
          properties: {
            pathname: { type: 'string' },
            hidden: { type: 'boolean' },
            private: { type: 'boolean' },
            password: { type: 'string' },
            copyright: { type: 'string' },
            top: { type: 'number' },
          },
          additionalProperties: false,
        },
      },
      required: ['title', 'category'],
      additionalProperties: false,
    },
  },
  {
    name: 'update_draft',
    description: 'Update an existing draft by numeric ID.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', minimum: 1 },
        title: { type: 'string' },
        category: { type: 'string' },
        content: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
        scheduledAt: {
          type: ['string', 'null'],
          description: 'Optional ISO-8601 timestamp to set or clear (null) scheduled publish',
        },
        scheduledOptions: {
          type: ['object', 'null'],
          properties: {
            pathname: { type: 'string' },
            hidden: { type: 'boolean' },
            private: { type: 'boolean' },
            password: { type: 'string' },
            copyright: { type: 'string' },
            top: { type: 'number' },
          },
          additionalProperties: false,
        },
      },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'publish_draft',
    description: 'Publish an existing draft as a live article.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', minimum: 1 },
        pathname: { type: 'string' },
        hidden: { type: 'boolean', default: false },
        private: { type: 'boolean', default: false },
        password: { type: 'string' },
        copyright: { type: 'string' },
        top: { type: 'number' },
      },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'schedule_draft',
    description: 'Schedule a draft for automatic future publishing (pass scheduledAt: null to cancel).',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', minimum: 1 },
        scheduledAt: {
          type: ['string', 'null'],
          description: 'ISO-8601 publish timestamp, or null to cancel scheduling',
        },
        pathname: { type: 'string' },
        hidden: { type: 'boolean' },
        private: { type: 'boolean' },
        password: { type: 'string' },
        copyright: { type: 'string' },
        top: { type: 'number' },
      },
      required: ['id', 'scheduledAt'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_moments',
    description: 'List short moments with pagination.',
    inputSchema: {
      type: 'object',
      properties: {
        page: { type: 'integer', minimum: 1, default: 1 },
        pageSize: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'create_moment',
    description: 'Publish a short moment entry.',
    inputSchema: {
      type: 'object',
      properties: {
        content: { type: 'string' },
      },
      required: ['content'],
      additionalProperties: false,
    },
  },
  {
    name: 'upload_image',
    description: 'Upload a local image file to VanBlog media storage and return its URL path.',
    inputSchema: {
      type: 'object',
      properties: {
        filePath: { type: 'string', description: 'Absolute or relative local image file path' },
        withWaterMark: { type: 'boolean', default: false },
        waterMarkText: { type: 'string' },
        skipCompress: { type: 'boolean', default: false },
      },
      required: ['filePath'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_categories_and_tags',
    description: 'List all existing categories and tags.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'list_comments',
    description: 'List comments for moderation with status, search, and target filters.',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['approved', 'pending', 'spam', 'deleted', 'all'] },
        search: { type: 'string' },
        target: { type: 'string', description: 'e.g. post:12 or page:about' },
        page: { type: 'integer', minimum: 1, default: 1 },
        pageSize: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'moderate_comment',
    description:
      'Moderate comments either by single id (with status/pinned/content or action) or in batch by ids + action.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', minimum: 1 },
        status: { type: 'string', enum: ['approved', 'pending', 'spam'] },
        pinned: { type: 'boolean' },
        content: { type: 'string' },
        ids: { type: 'array', items: { type: 'integer', minimum: 1 } },
        action: { type: 'string', enum: ['approve', 'spam', 'pending', 'delete', 'purge'] },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'reply_comment',
    description: 'Post an official administrator reply to an existing comment.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', minimum: 1 },
        content: { type: 'string' },
      },
      required: ['id', 'content'],
      additionalProperties: false,
    },
  },
];

export async function executeTool(client, name, args = {}) {
  switch (name) {
    case 'verify_token':
      return client.verifyToken();
    case 'list_articles':
      return client.listArticles(args);
    case 'get_article':
      return client.getArticle(requireString(args.idOrPathname, 'idOrPathname'));
    case 'create_article':
      return client.createArticle({
        ...args,
        title: requireString(args.title, 'title'),
        category: requireString(args.category, 'category'),
        content: typeof args.content === 'string' ? args.content : '',
      });
    case 'update_article': {
      const id = requirePositiveInt(args.id, 'id');
      const { id: _ignored, ...payload } = args;
      return client.updateArticle(id, payload);
    }
    case 'delete_article':
      return client.deleteArticle(requirePositiveInt(args.id, 'id'));
    case 'list_article_revisions':
      return client.listArticleRevisions(
        requirePositiveInt(args.id, 'id'),
        args.limit ?? 30,
      );
    case 'get_article_revision':
      return client.getArticleRevision(
        requirePositiveInt(args.id, 'id'),
        requirePositiveInt(args.revisionId, 'revisionId'),
      );
    case 'restore_article_revision':
      return client.restoreArticleRevision(
        requirePositiveInt(args.id, 'id'),
        requirePositiveInt(args.revisionId, 'revisionId'),
      );
    case 'list_drafts':
      return client.listDrafts(args);
    case 'get_draft':
      return client.getDraft(requirePositiveInt(args.id, 'id'));
    case 'create_draft':
      return client.createDraft({
        ...args,
        title: requireString(args.title, 'title'),
        category: requireString(args.category, 'category'),
        content: typeof args.content === 'string' ? args.content : '',
      });
    case 'update_draft': {
      const id = requirePositiveInt(args.id, 'id');
      const { id: _ignored, ...payload } = args;
      return client.updateDraft(id, payload);
    }
    case 'publish_draft': {
      const id = requirePositiveInt(args.id, 'id');
      const { id: _ignored, ...payload } = args;
      return client.publishDraft(id, payload);
    }
    case 'schedule_draft': {
      const id = requirePositiveInt(args.id, 'id');
      const { id: _ignored, ...payload } = args;
      return client.scheduleDraft(id, payload);
    }
    case 'list_moments':
      return client.listMoments(args);
    case 'create_moment':
      return client.createMoment({
        content: requireString(args.content, 'content'),
      });
    case 'upload_image':
      return client.uploadImage({
        filePath: requireString(args.filePath, 'filePath'),
        withWaterMark: Boolean(args.withWaterMark),
        waterMarkText: args.waterMarkText,
        skipCompress: Boolean(args.skipCompress),
      });
    case 'list_categories_and_tags':
      return client.listCategoriesAndTags();
    case 'list_comments':
      return client.listComments(args);
    case 'moderate_comment':
      return client.moderateComment(args);
    case 'reply_comment':
      return client.replyComment(
        requirePositiveInt(args.id, 'id'),
        requireString(args.content, 'content'),
      );
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}
