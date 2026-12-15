const isPlainObject = (value) =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const matchesJsonType = (value, typeSpec) => {
  const allowed = Array.isArray(typeSpec) ? typeSpec : [typeSpec];
  return allowed.some((type) => {
    switch (type) {
      case 'null':
        return value === null;
      case 'string':
        return typeof value === 'string';
      case 'boolean':
        return typeof value === 'boolean';
      case 'integer':
        return typeof value === 'number' && Number.isSafeInteger(value);
      case 'number':
        return typeof value === 'number' && Number.isFinite(value);
      case 'array':
        return Array.isArray(value);
      case 'object':
        return isPlainObject(value);
      default:
        return true;
    }
  });
};

const validateAgainstSchema = (value, schema, pathLabel = 'arguments') => {
  if (!schema || typeof schema !== 'object') {
    return;
  }

  if (schema.type && !matchesJsonType(value, schema.type)) {
    const expected = Array.isArray(schema.type) ? schema.type.join(' | ') : schema.type;
    throw new Error(`${pathLabel} must be of type ${expected}`);
  }

  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) {
    throw new Error(`${pathLabel} must be one of: ${schema.enum.join(', ')}`);
  }

  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) {
      throw new Error(`${pathLabel} must be >= ${schema.minimum}`);
    }
    if (schema.maximum !== undefined && value > schema.maximum) {
      throw new Error(`${pathLabel} must be <= ${schema.maximum}`);
    }
  }

  if (Array.isArray(value) && schema.items) {
    value.forEach((item, index) => {
      validateAgainstSchema(item, schema.items, `${pathLabel}[${index}]`);
    });
  }

  if (isPlainObject(value)) {
    const props = schema.properties || {};
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(value)) {
        if (!Object.prototype.hasOwnProperty.call(props, key)) {
          throw new Error(`Unknown property "${key}" in ${pathLabel}`);
        }
      }
    }
    if (Array.isArray(schema.required)) {
      for (const reqKey of schema.required) {
        if (value[reqKey] === undefined) {
          throw new Error(`${pathLabel}.${reqKey} is required`);
        }
      }
    }
    for (const [key, propSchema] of Object.entries(props)) {
      if (value[key] !== undefined) {
        validateAgainstSchema(value[key], propSchema, `${pathLabel}.${key}`);
      }
    }
  }
};

const menuSubItemSchema = {
  type: 'object',
  properties: {
    id: { type: 'number' },
    name: { type: 'string' },
    value: { type: 'string' },
    level: { type: 'number' },
  },
  required: ['id', 'name', 'value', 'level'],
  additionalProperties: true,
};

const requireString = (value, field) => {
  const str = typeof value === 'string' ? value.trim() : '';
  if (!str) {
    throw new Error(`${field} must be a non-empty string`);
  }
  return str;
};

const requireSinglePathSegment = (value, field) => {
  const str = requireString(value, field);
  if (str === '.' || str === '..' || str.includes('/') || str.includes('\\')) {
    throw new Error(`${field} must be a valid single path segment`);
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

const ISO_DATETIME_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?(Z|([+-])(\d{2}):(\d{2}))$/i;

const requireIsoDateTime = (value, field) => {
  const str = requireString(value, field);
  const match = ISO_DATETIME_RE.exec(str);
  if (!match) {
    throw new Error(
      `${field} must be a valid ISO-8601 datetime with timezone (e.g. 2025-05-01T10:00:00.000Z)`,
    );
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const tzHour = match[9] ? Number(match[10]) : 0;
  const tzMinute = match[9] ? Number(match[11]) : 0;

  if (tzHour > 23 || tzMinute > 59) {
    throw new Error(`${field} has an invalid timezone offset`);
  }
  // Use setUTCFullYear instead of Date.UTC so years 0000-0099 are not shifted to 1900-1999.
  const utcCheck = new Date(0);
  utcCheck.setUTCFullYear(year, month - 1, day);
  utcCheck.setUTCHours(hour, minute, second, 0);
  if (
    utcCheck.getUTCFullYear() !== year ||
    utcCheck.getUTCMonth() + 1 !== month ||
    utcCheck.getUTCDate() !== day ||
    utcCheck.getUTCHours() !== hour ||
    utcCheck.getUTCMinutes() !== minute ||
    utcCheck.getUTCSeconds() !== second
  ) {
    throw new Error(`${field} must be a valid calendar date and time`);
  }
  const parsedMs = Date.parse(str);
  if (!Number.isFinite(parsedMs)) {
    throw new Error(`${field} could not be parsed as a valid timestamp`);
  }
  return new Date(parsedMs).toISOString();
};

const READ_ONLY_ANNOTATIONS = Object.freeze({
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
});

const ADDITIVE_CREATE_ANNOTATIONS = Object.freeze({
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
});

const DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS = Object.freeze({
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: true,
  openWorldHint: false,
});

const DESTRUCTIVE_NON_IDEMPOTENT_ANNOTATIONS = Object.freeze({
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: false,
});

const RAW_TOOL_DEFINITIONS = [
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
    description:
      'Fetch a single article with full Markdown or single-file HTML content and contentFormat by numeric ID or pathname.',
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
  },
  {
    name: 'update_article',
    description:
      'Update fields or Markdown/HTML content of an existing article by numeric ID. Omitting contentFormat preserves the article existing format.',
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
        contentFormat: {
          type: 'string',
          enum: ['markdown', 'html'],
          description: 'Content format: "markdown" (default) or "html" (single-file sandboxed HTML)',
        },
        tags: { type: 'array', items: { type: 'string' } },
        coverImage: {
          type: ['string', 'null'],
          description: 'Optional cover image path (/static/...) or http(s):// URL',
        },
        summary: {
          type: ['string', 'null'],
          description: 'Optional manual summary (plain text, up to 500 characters)',
        },
        scheduledAt: {
          type: ['string', 'null'],
          description: 'Optional ISO-8601 timestamp to schedule automatic publication',
        },
        scheduledOptions: {
          type: ['object', 'null'],
          properties: {
            pathname: { type: 'string' },
            coverImage: { type: ['string', 'null'] },
            summary: { type: ['string', 'null'] },
            hidden: { type: 'boolean' },
            private: { type: 'boolean' },
            password: { type: 'string' },
            copyright: { type: 'string' },
            top: { type: ['number', 'null'] },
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
    description: 'Update an existing draft by numeric ID. Omitting contentFormat preserves the draft existing format.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', minimum: 1 },
        title: { type: 'string' },
        category: { type: 'string' },
        content: { type: 'string' },
        contentFormat: {
          type: 'string',
          enum: ['markdown', 'html'],
          description:
            'Optional content format ("markdown" or "html"). Omitting contentFormat preserves the existing format.',
        },
        tags: { type: 'array', items: { type: 'string' } },
        coverImage: {
          type: ['string', 'null'],
          description: 'Optional cover image path (/static/...) or http(s):// URL (null to clear)',
        },
        summary: {
          type: ['string', 'null'],
          description: 'Optional manual summary up to 500 characters (null to clear)',
        },
        scheduledAt: {
          type: ['string', 'null'],
          description: 'Optional ISO-8601 timestamp to set or clear (null) scheduled publish',
        },
        scheduledOptions: {
          type: ['object', 'null'],
          properties: {
            pathname: { type: 'string' },
            coverImage: { type: ['string', 'null'] },
            summary: { type: ['string', 'null'] },
            hidden: { type: 'boolean' },
            private: { type: 'boolean' },
            password: { type: 'string' },
            copyright: { type: 'string' },
            top: { type: ['number', 'null'] },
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
        coverImage: { type: ['string', 'null'] },
        summary: { type: ['string', 'null'] },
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
        coverImage: { type: ['string', 'null'] },
        summary: { type: ['string', 'null'] },
        hidden: { type: 'boolean' },
        private: { type: 'boolean' },
        password: { type: 'string' },
        copyright: { type: 'string' },
        top: { type: ['number', 'null'] },
      },
      required: ['id', 'scheduledAt'],
      additionalProperties: false,
    },
  },
  {
    name: 'delete_draft',
    description: 'Delete an unpublished draft by numeric ID.',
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
    name: 'convert_draft_to_document',
    description: 'Convert an unpublished draft into a private document inside a document library.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', minimum: 1 },
        libraryId: { type: 'integer', minimum: 1 },
        parentId: { type: 'integer', minimum: 1 },
      },
      required: ['id', 'libraryId'],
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
    name: 'update_moment',
    description: 'Update an existing short moment by numeric ID.',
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
  {
    name: 'delete_moment',
    description: 'Delete a short moment by numeric ID.',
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
    name: 'list_documents',
    description: 'List private document libraries and documents with pagination and optional filters.',
    inputSchema: {
      type: 'object',
      properties: {
        page: { type: 'integer', minimum: 1, default: 1 },
        pageSize: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
        title: { type: 'string' },
        library_id: { type: 'integer', minimum: 1 },
        parent_id: { type: 'integer', minimum: 1 },
        type: { type: 'string', enum: ['library', 'document'] },
        author: { type: 'string' },
        toListView: { type: 'boolean', default: true },
        sortCreatedAt: { type: 'string', enum: ['asc', 'desc'] },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'list_document_libraries',
    description: 'List all private document libraries.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'get_document_tree',
    description: 'Fetch the nested private document tree (optionally filtered to one library_id).',
    inputSchema: {
      type: 'object',
      properties: {
        library_id: { type: 'integer', minimum: 1 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'search_documents',
    description: 'Search private documents by title or content keyword.',
    inputSchema: {
      type: 'object',
      properties: {
        value: { type: 'string' },
      },
      required: ['value'],
      additionalProperties: false,
    },
  },
  {
    name: 'hybrid_search_blog',
    description:
      'Run keyword + pgvector semantic hybrid search across historical articles, drafts, moments, and private documents (plus mindmaps with admin:full) to recall prior posts, avoid duplicate topics, and insert internal links (/post/<pathname || id> or /post/<pathname || id>#<headingAnchor>). Requires content:read scope.',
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
  },
  {
    name: 'get_document',
    description: 'Fetch a single private document or library by numeric ID.',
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
    name: 'create_document',
    description: 'Create a new private document library or child document.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        type: { type: 'string', enum: ['library', 'document'], default: 'document' },
        content: { type: 'string', default: '' },
        library_id: { type: 'integer', minimum: 1 },
        parent_id: { type: 'integer', minimum: 1 },
        author: { type: 'string' },
        sort_order: { type: 'number' },
      },
      required: ['title', 'type'],
      additionalProperties: false,
    },
  },
  {
    name: 'update_document',
    description: 'Update the title, content, or sort order of an existing private document.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', minimum: 1 },
        title: { type: 'string' },
        content: { type: 'string' },
        author: { type: 'string' },
        sort_order: { type: 'number' },
      },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'move_document',
    description: 'Move a private document to another parent document or library.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', minimum: 1 },
        target_library_id: { type: 'integer', minimum: 1 },
        target_parent_id: { type: 'integer', minimum: 1 },
        sort_order: { type: 'number' },
      },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'delete_document',
    description: 'Soft-delete a private document (and its subtree) by numeric ID.',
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
    name: 'convert_document_to_draft',
    description: 'Convert a leaf private document into an unpublished blog draft under a category.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', minimum: 1 },
        category: { type: 'string' },
      },
      required: ['id', 'category'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_images',
    description: 'List uploaded media images with pagination or fetch all image metadata records.',
    inputSchema: {
      type: 'object',
      properties: {
        all: { type: 'boolean', default: false },
        page: { type: 'integer', minimum: 1, default: 1 },
        pageSize: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'upload_image',
    description: 'Upload a local bitmap image (.png/.jpg/.jpeg/.webp/.gif/.bmp/.ico) to VanBlog media storage.',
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
    name: 'get_site_meta',
    description: 'Fetch admin metadata overview including version, baseUrl, comment flag, and styleConfig.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'manage_category',
    description: 'Create, update, delete, or reorder categories (requires meta:write scope).',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['create', 'update', 'delete', 'sort', 'init_sort'] },
        name: { type: 'string' },
        newName: { type: 'string' },
        private: { type: 'boolean' },
        password: { type: 'string' },
        sort: { type: 'number' },
        categories: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              sort: { type: 'number' },
            },
            required: ['name', 'sort'],
            additionalProperties: false,
          },
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'manage_tag',
    description: 'Sync tag aggregates, rename a tag across articles, or delete a tag (requires meta:write scope).',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['sync', 'rename', 'delete'] },
        name: { type: 'string' },
        newName: { type: 'string' },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_about',
    description: 'Fetch the About page markdown content (requires meta:write scope).',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'update_about',
    description: 'Update the About page markdown content (requires meta:write scope).',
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
    name: 'manage_links',
    description: 'List, create/update, or delete friend links (requires meta:write scope).',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'upsert', 'delete'] },
        name: { type: 'string' },
        url: { type: 'string' },
        desc: { type: 'string' },
        logo: { type: 'string' },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'manage_menus',
    description: 'Read, update, or reset the top navigation menu configuration (requires meta:write scope).',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['get', 'update', 'reset'] },
        data: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'number' },
              name: { type: 'string' },
              value: { type: 'string' },
              level: { type: 'number' },
              children: {
                type: 'array',
                items: menuSubItemSchema,
              },
            },
            required: ['id', 'name', 'value', 'level'],
            additionalProperties: true,
          },
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_comment_stats',
    description: 'Fetch comment moderation counts by status and recent comments.',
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
      'Moderate comments either by single id (with status/pinned/content or action) or in batch by ids + action. Use purge_comment for irreversible permanent deletion.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', minimum: 1 },
        status: { type: 'string', enum: ['approved', 'pending', 'spam'] },
        pinned: { type: 'boolean' },
        content: { type: 'string' },
        ids: { type: 'array', items: { type: 'integer', minimum: 1 } },
        action: { type: 'string', enum: ['approve', 'spam', 'pending', 'delete'] },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'purge_comment',
    description:
      'Irreversibly purge deleted or spam comments (and replies) by single id or ids array; requires explicit confirm: true.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', minimum: 1 },
        ids: { type: 'array', items: { type: 'integer', minimum: 1 } },
        confirm: {
          type: 'boolean',
          enum: [true],
          description: 'Must be true to confirm irreversible permanent deletion',
        },
      },
      required: ['confirm'],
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
  {
    name: 'preview_public_mask',
    description:
      'Dry-run the site public-mask rules against draft text before publishing to detect leaked secrets, emails, or public IPs (requires content:write scope).',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string' },
      },
      required: ['text'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_pipelines',
    description: 'List all configured automation pipelines including disabled drafts (requires pipeline:read scope).',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'get_pipeline_config',
    description: 'List supported VanBlog pipeline event names and metadata (requires pipeline:read scope).',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'get_pipeline',
    description: 'Fetch a single pipeline definition by numeric ID (requires pipeline:read scope).',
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
    name: 'list_pipeline_logs',
    description: 'List recent pipeline execution logs with pagination (requires pipeline:read scope).',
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
    name: 'create_pipeline_draft',
    description:
      'Create a new disabled pipeline draft (always saved with enabled=false for Admin approval; requires pipeline:draft scope).',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        eventName: { type: 'string' },
        script: { type: 'string' },
        description: { type: 'string' },
        deps: { type: 'array', items: { type: 'string' } },
      },
      required: ['name', 'eventName', 'script'],
      additionalProperties: false,
    },
  },
  {
    name: 'update_pipeline_draft',
    description:
      'Update an existing pipeline draft without enabling it (requires pipeline:draft scope).',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', minimum: 1 },
        name: { type: 'string' },
        eventName: { type: 'string' },
        script: { type: 'string' },
        description: { type: 'string' },
        deps: { type: 'array', items: { type: 'string' } },
      },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'manage_nav_categories',
    description: 'List, create, update, delete, or reorder /nav toolbox categories (requires nav:write scope).',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'create', 'update', 'delete', 'sort'] },
        id: { type: 'string' },
        page: { type: 'integer', minimum: 1 },
        pageSize: { type: 'integer', minimum: 1, maximum: 100 },
        name: { type: 'string' },
        description: { type: 'string' },
        sort: { type: 'number' },
        hide: { type: 'boolean' },
        categories: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              sort: { type: 'number' },
            },
            required: ['id', 'sort'],
            additionalProperties: false,
          },
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'manage_nav_tools',
    description: 'List, create, update, delete, or reorder /nav toolbox items (requires nav:write scope).',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'create', 'update', 'delete', 'sort'] },
        id: { type: 'string' },
        page: { type: 'integer', minimum: 1 },
        pageSize: { type: 'integer', minimum: 1, maximum: 100 },
        categoryId: { type: 'string' },
        name: { type: 'string' },
        url: { type: 'string' },
        logo: { type: 'string' },
        description: { type: 'string' },
        sort: { type: 'number' },
        hide: { type: 'boolean' },
        useCustomIcon: { type: 'boolean' },
        customIcon: { type: 'string' },
        tools: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              sort: { type: 'number' },
            },
            required: ['id', 'sort'],
            additionalProperties: false,
          },
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_series',
    description: 'List article series collections with pagination and status/keyword filters.',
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
  },
  {
    name: 'get_series',
    description: 'Fetch a series collection and its ordered chapter items by numeric ID.',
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
    name: 'create_series',
    description: 'Create a new article series collection.',
    inputSchema: {
      type: 'object',
      properties: {
        slug: { type: 'string', description: 'Lowercase ASCII slug matching ^[a-z0-9]+(-[a-z0-9]+)*$' },
        title: { type: 'string' },
        description: { type: 'string', default: '' },
        coverImage: { type: ['string', 'null'] },
        status: { type: 'string', enum: ['draft', 'published', 'archived'], default: 'draft' },
        sortOrder: { type: 'integer', default: 0 },
      },
      required: ['slug', 'title'],
      additionalProperties: false,
    },
  },
  {
    name: 'update_series',
    description: 'Update metadata or publish status of an existing series by numeric ID.',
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
  },
  {
    name: 'set_series_items',
    description:
      'Atomically replace and reorder the article IDs in a series using optimistic expectedVersion.',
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
  },
  {
    name: 'delete_series',
    description: 'Delete a series collection without deleting its member articles.',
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
    name: 'get_blog_analytics',
    description:
      'Read site overview counts, traffic viewer/visited rankings, or article taxonomy analytics (requires analytics:read scope).',
    inputSchema: {
      type: 'object',
      properties: {
        tab: {
          type: 'string',
          enum: ['overview', 'viewer', 'article'],
          default: 'overview',
          description: 'Analytics view tab: overview, viewer, or article',
        },
        overviewDataNum: { type: 'integer', minimum: 1, maximum: 100 },
        viewerDataNum: { type: 'integer', minimum: 1, maximum: 100 },
        articleTabDataNum: { type: 'integer', minimum: 1, maximum: 100 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_welcome_insights',
    description:
      'Read recent popular posts, reaction engagement totals, and series/works counts for topic review (requires analytics:read scope).',
    inputSchema: {
      type: 'object',
      properties: {
        days: { type: 'integer', minimum: 1, maximum: 90, default: 7 },
        limit: { type: 'integer', minimum: 1, maximum: 20, default: 5 },
      },
      additionalProperties: false,
    },
  },
];

export const TOOL_REQUIRED_SCOPES = {
  verify_token: null,
  list_articles: 'content:read',
  get_article: 'content:read',
  create_article: 'content:write',
  update_article: 'content:write',
  delete_article: 'content:write',
  list_article_revisions: 'content:read',
  get_article_revision: 'content:read',
  restore_article_revision: 'content:write',
  list_drafts: 'content:read',
  get_draft: 'content:read',
  create_draft: 'content:write',
  update_draft: 'content:write',
  publish_draft: 'content:write',
  schedule_draft: 'content:write',
  delete_draft: 'content:write',
  convert_draft_to_document: 'content:write',
  list_moments: 'content:read',
  create_moment: 'content:write',
  update_moment: 'content:write',
  delete_moment: 'content:write',
  list_documents: 'content:read',
  list_document_libraries: 'content:read',
  get_document_tree: 'content:read',
  search_documents: 'content:read',
  hybrid_search_blog: 'content:read',
  get_document: 'content:read',
  create_document: 'content:write',
  update_document: 'content:write',
  move_document: 'content:write',
  delete_document: 'content:write',
  convert_document_to_draft: 'content:write',
  list_images: 'media:upload',
  upload_image: 'media:upload',
  list_categories_and_tags: 'content:read',
  get_site_meta: 'content:read',
  manage_category: 'meta:write',
  manage_tag: 'meta:write',
  get_about: 'meta:write',
  update_about: 'meta:write',
  manage_links: 'meta:write',
  manage_menus: 'meta:write',
  get_comment_stats: 'comment:moderate',
  list_comments: 'comment:moderate',
  moderate_comment: 'comment:moderate',
  purge_comment: 'comment:moderate',
  reply_comment: 'comment:moderate',
  preview_public_mask: 'content:write',
  list_pipelines: 'pipeline:read',
  get_pipeline_config: 'pipeline:read',
  get_pipeline: 'pipeline:read',
  list_pipeline_logs: 'pipeline:read',
  create_pipeline_draft: 'pipeline:draft',
  update_pipeline_draft: 'pipeline:draft',
  manage_nav_categories: 'nav:write',
  manage_nav_tools: 'nav:write',
  list_series: 'content:read',
  get_series: 'content:read',
  create_series: 'content:write',
  update_series: 'content:write',
  set_series_items: 'content:write',
  delete_series: 'content:write',
  get_blog_analytics: 'analytics:read',
  get_welcome_insights: 'analytics:read',
};

const TOOL_ANNOTATIONS = {
  verify_token: READ_ONLY_ANNOTATIONS,
  list_articles: READ_ONLY_ANNOTATIONS,
  get_article: READ_ONLY_ANNOTATIONS,
  create_article: ADDITIVE_CREATE_ANNOTATIONS,
  update_article: DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
  delete_article: DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
  list_article_revisions: READ_ONLY_ANNOTATIONS,
  get_article_revision: READ_ONLY_ANNOTATIONS,
  restore_article_revision: DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
  list_drafts: READ_ONLY_ANNOTATIONS,
  get_draft: READ_ONLY_ANNOTATIONS,
  create_draft: ADDITIVE_CREATE_ANNOTATIONS,
  update_draft: DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
  publish_draft: DESTRUCTIVE_NON_IDEMPOTENT_ANNOTATIONS,
  schedule_draft: DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
  delete_draft: DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
  convert_draft_to_document: DESTRUCTIVE_NON_IDEMPOTENT_ANNOTATIONS,
  list_moments: READ_ONLY_ANNOTATIONS,
  create_moment: ADDITIVE_CREATE_ANNOTATIONS,
  update_moment: DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
  delete_moment: DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
  list_documents: READ_ONLY_ANNOTATIONS,
  list_document_libraries: READ_ONLY_ANNOTATIONS,
  get_document_tree: READ_ONLY_ANNOTATIONS,
  search_documents: READ_ONLY_ANNOTATIONS,
  hybrid_search_blog: READ_ONLY_ANNOTATIONS,
  get_document: READ_ONLY_ANNOTATIONS,
  create_document: ADDITIVE_CREATE_ANNOTATIONS,
  update_document: DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
  move_document: DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
  delete_document: DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
  convert_document_to_draft: DESTRUCTIVE_NON_IDEMPOTENT_ANNOTATIONS,
  list_images: READ_ONLY_ANNOTATIONS,
  upload_image: ADDITIVE_CREATE_ANNOTATIONS,
  list_categories_and_tags: READ_ONLY_ANNOTATIONS,
  get_site_meta: READ_ONLY_ANNOTATIONS,
  manage_category: DESTRUCTIVE_NON_IDEMPOTENT_ANNOTATIONS,
  manage_tag: DESTRUCTIVE_NON_IDEMPOTENT_ANNOTATIONS,
  get_about: READ_ONLY_ANNOTATIONS,
  update_about: DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
  manage_links: DESTRUCTIVE_NON_IDEMPOTENT_ANNOTATIONS,
  manage_menus: DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
  get_comment_stats: READ_ONLY_ANNOTATIONS,
  list_comments: READ_ONLY_ANNOTATIONS,
  moderate_comment: DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
  purge_comment: DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
  reply_comment: ADDITIVE_CREATE_ANNOTATIONS,
  preview_public_mask: READ_ONLY_ANNOTATIONS,
  list_pipelines: READ_ONLY_ANNOTATIONS,
  get_pipeline_config: READ_ONLY_ANNOTATIONS,
  get_pipeline: READ_ONLY_ANNOTATIONS,
  list_pipeline_logs: READ_ONLY_ANNOTATIONS,
  create_pipeline_draft: ADDITIVE_CREATE_ANNOTATIONS,
  update_pipeline_draft: DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
  manage_nav_categories: DESTRUCTIVE_NON_IDEMPOTENT_ANNOTATIONS,
  manage_nav_tools: DESTRUCTIVE_NON_IDEMPOTENT_ANNOTATIONS,
  list_series: READ_ONLY_ANNOTATIONS,
  get_series: READ_ONLY_ANNOTATIONS,
  create_series: ADDITIVE_CREATE_ANNOTATIONS,
  update_series: DESTRUCTIVE_NON_IDEMPOTENT_ANNOTATIONS,
  set_series_items: DESTRUCTIVE_NON_IDEMPOTENT_ANNOTATIONS,
  delete_series: DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
  get_blog_analytics: READ_ONLY_ANNOTATIONS,
  get_welcome_insights: READ_ONLY_ANNOTATIONS,
};

export const TOOL_DEFINITIONS = RAW_TOOL_DEFINITIONS.map((tool) => ({
  ...tool,
  annotations: TOOL_ANNOTATIONS[tool.name],
}));

export function filterToolsByScopes(scopes) {
  if (!Array.isArray(scopes) || scopes.length === 0 || scopes.includes('admin:full')) {
    return TOOL_DEFINITIONS;
  }
  const granted = new Set(scopes);
  return TOOL_DEFINITIONS.filter((tool) => {
    const requiredScope = TOOL_REQUIRED_SCOPES[tool.name];
    return requiredScope === null || granted.has(requiredScope);
  });
}

const TOOL_MAP = new Map(TOOL_DEFINITIONS.map((tool) => [tool.name, tool]));

export async function executeTool(client, name, args = {}) {
  const toolDef = TOOL_MAP.get(name);
  if (!toolDef) {
    throw new Error(`Unknown tool: ${name}`);
  }
  validateAgainstSchema(args, toolDef.inputSchema);

  switch (name) {
    case 'verify_token':
      return client.verifyToken();
    case 'list_articles':
      return client.listArticles(args);
    case 'get_article':
      return client.getArticle(requireSinglePathSegment(args.idOrPathname, 'idOrPathname'));
    case 'create_article': {
      const payload = {
        ...args,
        title: requireString(args.title, 'title'),
        category: requireString(args.category, 'category'),
        content: typeof args.content === 'string' ? args.content : '',
      };
      if (args.createdAt !== undefined) {
        payload.createdAt = requireIsoDateTime(args.createdAt, 'createdAt');
      }
      return client.createArticle(payload);
    }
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
    case 'delete_draft':
      return client.deleteDraft(requirePositiveInt(args.id, 'id'));
    case 'convert_draft_to_document': {
      const id = requirePositiveInt(args.id, 'id');
      const payload = {
        libraryId: requirePositiveInt(args.libraryId, 'libraryId'),
      };
      if (args.parentId !== undefined) {
        payload.parentId = requirePositiveInt(args.parentId, 'parentId');
      }
      return client.convertDraftToDocument(id, payload);
    }
    case 'list_moments':
      return client.listMoments(args);
    case 'create_moment':
      return client.createMoment({
        content: requireString(args.content, 'content'),
      });
    case 'update_moment':
      return client.updateMoment(requirePositiveInt(args.id, 'id'), {
        content: requireString(args.content, 'content'),
      });
    case 'delete_moment':
      return client.deleteMoment(requirePositiveInt(args.id, 'id'));
    case 'list_documents':
      return client.listDocuments(args);
    case 'list_document_libraries':
      return client.listDocumentLibraries();
    case 'get_document_tree':
      return client.getDocumentTree(
        args.library_id !== undefined
          ? requirePositiveInt(args.library_id, 'library_id')
          : undefined,
      );
    case 'search_documents':
      return client.searchDocuments(requireString(args.value, 'value'));
    case 'hybrid_search_blog': {
      const payload = {
        query: requireString(args.query, 'query'),
      };
      if (args.limit !== undefined) payload.limit = args.limit;
      if (args.mode !== undefined) payload.mode = args.mode;
      if (args.type !== undefined) payload.type = args.type;
      return client.hybridSearchBlog(payload);
    }
    case 'get_document':
      return client.getDocument(requirePositiveInt(args.id, 'id'));
    case 'create_document': {
      const type = requireString(args.type, 'type');
      if (type !== 'library' && type !== 'document') {
        throw new Error('type must be "library" or "document"');
      }
      const payload = {
        title: requireString(args.title, 'title'),
        type,
        content: typeof args.content === 'string' ? args.content : '',
      };
      if (args.library_id !== undefined) {
        payload.library_id = requirePositiveInt(args.library_id, 'library_id');
      }
      if (args.parent_id !== undefined) {
        payload.parent_id = requirePositiveInt(args.parent_id, 'parent_id');
      }
      if (args.author !== undefined) {
        payload.author = args.author;
      }
      if (args.sort_order !== undefined) {
        payload.sort_order = args.sort_order;
      }
      return client.createDocument(payload);
    }
    case 'update_document': {
      const id = requirePositiveInt(args.id, 'id');
      const { id: _ignored, ...payload } = args;
      return client.updateDocument(id, payload);
    }
    case 'move_document': {
      const id = requirePositiveInt(args.id, 'id');
      const payload = {};
      if (args.target_library_id !== undefined) {
        payload.target_library_id = requirePositiveInt(args.target_library_id, 'target_library_id');
      }
      if (args.target_parent_id !== undefined) {
        payload.target_parent_id = requirePositiveInt(args.target_parent_id, 'target_parent_id');
      }
      if (args.sort_order !== undefined) {
        payload.sort_order = args.sort_order;
      }
      return client.moveDocument(id, payload);
    }
    case 'delete_document':
      return client.deleteDocument(requirePositiveInt(args.id, 'id'));
    case 'convert_document_to_draft':
      return client.convertDocumentToDraft(
        requirePositiveInt(args.id, 'id'),
        requireString(args.category, 'category'),
      );
    case 'list_images':
      return client.listImages(args);
    case 'upload_image':
      return client.uploadImage({
        filePath: requireString(args.filePath, 'filePath'),
        withWaterMark: args.withWaterMark ?? false,
        waterMarkText: args.waterMarkText,
        skipCompress: args.skipCompress ?? false,
      });
    case 'list_categories_and_tags':
      return client.listCategoriesAndTags();
    case 'get_site_meta':
      return client.getSiteMeta();
    case 'manage_category': {
      const action = requireString(args.action, 'action');
      if (action === 'create') {
        requireString(args.name, 'name');
      } else if (action === 'update' || action === 'delete') {
        requireSinglePathSegment(args.name, 'name');
      }
      if (action === 'sort' && (!Array.isArray(args.categories) || args.categories.length === 0)) {
        throw new Error('categories must be a non-empty array for sort action');
      }
      return client.manageCategory(args);
    }
    case 'manage_tag': {
      const action = requireString(args.action, 'action');
      if (action === 'rename') {
        requireSinglePathSegment(args.name, 'name');
        requireString(args.newName, 'newName');
      } else if (action === 'delete') {
        requireSinglePathSegment(args.name, 'name');
      }
      return client.manageTag(args);
    }
    case 'get_about':
      return client.getAbout();
    case 'update_about':
      if (typeof args.content !== 'string') {
        throw new Error('content must be a string');
      }
      return client.updateAbout(args.content);
    case 'manage_links': {
      const action = requireString(args.action, 'action');
      if (action === 'list') {
        return client.listLinks();
      }
      if (action === 'upsert') {
        return client.upsertLink({
          name: requireString(args.name, 'name'),
          url: requireString(args.url, 'url'),
          desc: typeof args.desc === 'string' ? args.desc : '',
          logo: typeof args.logo === 'string' ? args.logo : '',
        });
      }
      if (action === 'delete') {
        return client.deleteLink(requireSinglePathSegment(args.name, 'name'));
      }
      throw new Error(`Unsupported manage_links action: ${action}`);
    }
    case 'manage_menus': {
      const action = requireString(args.action, 'action');
      if (action === 'get') {
        return client.getMenus();
      }
      if (action === 'update') {
        if (!Array.isArray(args.data)) {
          throw new Error('data must be an array for update action');
        }
        return client.updateMenus(args.data);
      }
      if (action === 'reset') {
        return client.resetMenus();
      }
      throw new Error(`Unsupported manage_menus action: ${action}`);
    }
    case 'get_comment_stats':
      return client.getCommentStats();
    case 'list_comments':
      return client.listComments(args);
    case 'moderate_comment':
      return client.moderateComment(args);
    case 'purge_comment':
      return client.purgeComment(args);
    case 'reply_comment':
      return client.replyComment(
        requirePositiveInt(args.id, 'id'),
        requireString(args.content, 'content'),
      );
    case 'preview_public_mask':
      if (typeof args.text !== 'string') {
        throw new Error('text must be a string');
      }
      return client.previewPublicMask(args.text);
    case 'list_pipelines':
      return client.listPipelines();
    case 'get_pipeline_config':
      return client.getPipelineConfig();
    case 'get_pipeline':
      return client.getPipeline(requirePositiveInt(args.id, 'id'));
    case 'list_pipeline_logs':
      return client.listPipelineLogs(args);
    case 'create_pipeline_draft': {
      const payload = {
        name: requireString(args.name, 'name'),
        eventName: requireString(args.eventName, 'eventName'),
        script: requireString(args.script, 'script'),
      };
      if (args.description !== undefined) payload.description = args.description;
      if (args.deps !== undefined) payload.deps = args.deps;
      return client.createPipelineDraft(payload);
    }
    case 'update_pipeline_draft': {
      const id = requirePositiveInt(args.id, 'id');
      const { id: _ignored, enabled: _ignoredEnabled, ...payload } = args;
      if (payload.name !== undefined) payload.name = requireString(payload.name, 'name');
      if (payload.eventName !== undefined) {
        payload.eventName = requireString(payload.eventName, 'eventName');
      }
      if (payload.script !== undefined) payload.script = requireString(payload.script, 'script');
      if (Object.keys(payload).length === 0) {
        throw new Error('At least one of name, eventName, script, description, or deps is required');
      }
      return client.updatePipelineDraft(id, payload);
    }
    case 'manage_nav_categories': {
      const action = requireString(args.action, 'action');
      if (action === 'list') {
        return client.listNavCategories({
          page: args.page,
          pageSize: args.pageSize,
        });
      }
      if (action === 'create') {
        const payload = {
          name: requireString(args.name, 'name'),
        };
        if (args.description !== undefined) payload.description = args.description;
        if (args.sort !== undefined) payload.sort = args.sort;
        if (args.hide !== undefined) payload.hide = args.hide;
        return client.createNavCategory(payload);
      }
      if (action === 'update') {
        const id = requireSinglePathSegment(args.id, 'id');
        const payload = {};
        if (args.name !== undefined) payload.name = requireString(args.name, 'name');
        if (args.description !== undefined) payload.description = args.description;
        if (args.sort !== undefined) payload.sort = args.sort;
        if (args.hide !== undefined) payload.hide = args.hide;
        if (Object.keys(payload).length === 0) {
          throw new Error(
            'At least one of name, description, sort, or hide is required for update action',
          );
        }
        return client.updateNavCategory(id, payload);
      }
      if (action === 'delete') {
        return client.deleteNavCategory(requireSinglePathSegment(args.id, 'id'));
      }
      if (action === 'sort') {
        if (!Array.isArray(args.categories) || args.categories.length === 0) {
          throw new Error('categories must be a non-empty array for sort action');
        }
        return client.sortNavCategories(
          args.categories.map((item, idx) => ({
            id: requireString(item.id, `categories[${idx}].id`),
            sort: item.sort,
          })),
        );
      }
      throw new Error(`Unsupported manage_nav_categories action: ${action}`);
    }
    case 'manage_nav_tools': {
      const action = requireString(args.action, 'action');
      if (action === 'list') {
        return client.listNavTools({
          page: args.page,
          pageSize: args.pageSize,
          categoryId:
            args.categoryId !== undefined
              ? requireString(args.categoryId, 'categoryId')
              : undefined,
        });
      }
      if (action === 'create') {
        const payload = {
          name: requireString(args.name, 'name'),
          url: requireString(args.url, 'url'),
          categoryId: requireString(args.categoryId, 'categoryId'),
        };
        if (args.logo !== undefined) payload.logo = args.logo;
        if (args.description !== undefined) payload.description = args.description;
        if (args.sort !== undefined) payload.sort = args.sort;
        if (args.hide !== undefined) payload.hide = args.hide;
        if (args.useCustomIcon !== undefined) payload.useCustomIcon = args.useCustomIcon;
        if (args.customIcon !== undefined) payload.customIcon = args.customIcon;
        return client.createNavTool(payload);
      }
      if (action === 'update') {
        const id = requireSinglePathSegment(args.id, 'id');
        const payload = {};
        if (args.name !== undefined) payload.name = requireString(args.name, 'name');
        if (args.url !== undefined) payload.url = requireString(args.url, 'url');
        if (args.categoryId !== undefined) {
          payload.categoryId = requireString(args.categoryId, 'categoryId');
        }
        if (args.logo !== undefined) payload.logo = args.logo;
        if (args.description !== undefined) payload.description = args.description;
        if (args.sort !== undefined) payload.sort = args.sort;
        if (args.hide !== undefined) payload.hide = args.hide;
        if (args.useCustomIcon !== undefined) payload.useCustomIcon = args.useCustomIcon;
        if (args.customIcon !== undefined) payload.customIcon = args.customIcon;
        if (Object.keys(payload).length === 0) {
          throw new Error(
            'At least one updatable field is required for update action',
          );
        }
        return client.updateNavTool(id, payload);
      }
      if (action === 'delete') {
        return client.deleteNavTool(requireSinglePathSegment(args.id, 'id'));
      }
      if (action === 'sort') {
        if (!Array.isArray(args.tools) || args.tools.length === 0) {
          throw new Error('tools must be a non-empty array for sort action');
        }
        return client.sortNavTools(
          args.tools.map((item, idx) => ({
            id: requireString(item.id, `tools[${idx}].id`),
            sort: item.sort,
          })),
        );
      }
      throw new Error(`Unsupported manage_nav_tools action: ${action}`);
    }
    case 'list_series':
      return client.listSeries(args);
    case 'get_series':
      return client.getSeries(requirePositiveInt(args.id, 'id'));
    case 'create_series':
      return client.createSeries({
        slug: requireString(args.slug, 'slug'),
        title: requireString(args.title, 'title'),
        ...(args.description !== undefined ? { description: args.description } : {}),
        ...(args.coverImage !== undefined ? { coverImage: args.coverImage } : {}),
        ...(args.status !== undefined ? { status: args.status } : {}),
        ...(args.sortOrder !== undefined ? { sortOrder: args.sortOrder } : {}),
      });
    case 'update_series': {
      const id = requirePositiveInt(args.id, 'id');
      const { id: _ignored, ...payload } = args;
      if (Object.keys(payload).length === 0) {
        throw new Error('At least one updatable field is required');
      }
      return client.updateSeries(id, payload);
    }
    case 'set_series_items':
      return client.setSeriesItems(requirePositiveInt(args.id, 'id'), {
        ...(args.expectedVersion !== undefined ? { expectedVersion: args.expectedVersion } : {}),
        articleIds: args.articleIds.map((item, idx) =>
          requirePositiveInt(item, `articleIds[${idx}]`),
        ),
      });
    case 'delete_series':
      return client.deleteSeries(requirePositiveInt(args.id, 'id'));
    case 'get_blog_analytics':
      return client.getBlogAnalytics(args);
    case 'get_welcome_insights':
      return client.getWelcomeInsights(args);
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}
