import {
  ADDITIVE_CREATE_ANNOTATIONS,
  DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
  DESTRUCTIVE_NON_IDEMPOTENT_ANNOTATIONS,
  READ_ONLY_ANNOTATIONS,
  requireIsoDateTime,
  requireOptionalHttpOrStaticUrl,
  requirePositiveInt,
  requireString,
} from './validation.mjs';

export const DRAFTS_DOCS_TOOLS = [
  {
    name: 'list_drafts',
    description: 'List unpublished drafts with pagination and optional filters.',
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
      },
      additionalProperties: false,
    },
    handler: (client, args) => client.listDrafts(args),
  },
  {
    name: 'get_draft',
    description: 'Fetch a single draft by numeric ID.',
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
    handler: (client, args) => client.getDraft(requirePositiveInt(args.id, 'id')),
  },
  {
    name: 'create_draft',
    description:
      'Save a new draft without publishing it to the public site (optionally schedule publish).',
    requiredScope: 'content:write',
    annotations: ADDITIVE_CREATE_ANNOTATIONS,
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
    handler: (client, args) => {
      const payload = {
        ...args,
        title: requireString(args.title, 'title'),
        category: requireString(args.category, 'category'),
        content: typeof args.content === 'string' ? args.content : '',
      };
      if (payload.coverImage !== undefined && payload.coverImage !== null) {
        payload.coverImage = requireOptionalHttpOrStaticUrl(payload.coverImage, 'coverImage');
      }
      if (payload.scheduledAt !== undefined && payload.scheduledAt !== null) {
        payload.scheduledAt = requireIsoDateTime(payload.scheduledAt, 'scheduledAt');
      }
      if (
        payload.scheduledOptions?.coverImage !== undefined &&
        payload.scheduledOptions.coverImage !== null
      ) {
        payload.scheduledOptions = {
          ...payload.scheduledOptions,
          coverImage: requireOptionalHttpOrStaticUrl(
            payload.scheduledOptions.coverImage,
            'scheduledOptions.coverImage',
          ),
        };
      }
      return client.createDraft(payload);
    },
  },
  {
    name: 'update_draft',
    description:
      'Update an existing draft by numeric ID. Omitting contentFormat preserves the draft existing format.',
    requiredScope: 'content:write',
    annotations: DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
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
      if (payload.scheduledAt !== undefined && payload.scheduledAt !== null) {
        payload.scheduledAt = requireIsoDateTime(payload.scheduledAt, 'scheduledAt');
      }
      if (
        payload.scheduledOptions?.coverImage !== undefined &&
        payload.scheduledOptions.coverImage !== null
      ) {
        payload.scheduledOptions = {
          ...payload.scheduledOptions,
          coverImage: requireOptionalHttpOrStaticUrl(
            payload.scheduledOptions.coverImage,
            'scheduledOptions.coverImage',
          ),
        };
      }
      return client.updateDraft(id, payload);
    },
  },
  {
    name: 'publish_draft',
    description: 'Publish an existing draft as a live article.',
    requiredScope: 'content:write',
    annotations: DESTRUCTIVE_NON_IDEMPOTENT_ANNOTATIONS,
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
    handler: (client, args) => {
      const id = requirePositiveInt(args.id, 'id');
      const { id: _ignored, ...payload } = args;
      if (payload.coverImage !== undefined && payload.coverImage !== null) {
        payload.coverImage = requireOptionalHttpOrStaticUrl(payload.coverImage, 'coverImage');
      }
      return client.publishDraft(id, payload);
    },
  },
  {
    name: 'schedule_draft',
    description:
      'Schedule a draft for automatic future publishing (pass scheduledAt: null to cancel).',
    requiredScope: 'content:write',
    annotations: DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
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
    handler: (client, args) => {
      const id = requirePositiveInt(args.id, 'id');
      const { id: _ignored, ...payload } = args;
      if (payload.scheduledAt !== null) {
        payload.scheduledAt = requireIsoDateTime(payload.scheduledAt, 'scheduledAt');
      }
      if (payload.coverImage !== undefined && payload.coverImage !== null) {
        payload.coverImage = requireOptionalHttpOrStaticUrl(payload.coverImage, 'coverImage');
      }
      return client.scheduleDraft(id, payload);
    },
  },
  {
    name: 'delete_draft',
    description: 'Delete an unpublished draft by numeric ID.',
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
    handler: (client, args) => client.deleteDraft(requirePositiveInt(args.id, 'id')),
  },
  {
    name: 'convert_draft_to_document',
    description: 'Convert an unpublished draft into a private document inside a document library.',
    requiredScope: 'content:write',
    annotations: DESTRUCTIVE_NON_IDEMPOTENT_ANNOTATIONS,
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
    handler: (client, args) => {
      const id = requirePositiveInt(args.id, 'id');
      const payload = {
        libraryId: requirePositiveInt(args.libraryId, 'libraryId'),
      };
      if (args.parentId !== undefined) {
        payload.parentId = requirePositiveInt(args.parentId, 'parentId');
      }
      return client.convertDraftToDocument(id, payload);
    },
  },
  {
    name: 'list_moments',
    description: 'List short moments with pagination.',
    requiredScope: 'content:read',
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        page: { type: 'integer', minimum: 1, default: 1 },
        pageSize: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
      },
      additionalProperties: false,
    },
    handler: (client, args) => client.listMoments(args),
  },
  {
    name: 'create_moment',
    description: 'Publish a short moment entry.',
    requiredScope: 'content:write',
    annotations: ADDITIVE_CREATE_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        content: { type: 'string' },
      },
      required: ['content'],
      additionalProperties: false,
    },
    handler: (client, args) =>
      client.createMoment({
        content: requireString(args.content, 'content'),
      }),
  },
  {
    name: 'update_moment',
    description: 'Update an existing short moment by numeric ID.',
    requiredScope: 'content:write',
    annotations: DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', minimum: 1 },
        content: { type: 'string' },
      },
      required: ['id', 'content'],
      additionalProperties: false,
    },
    handler: (client, args) =>
      client.updateMoment(requirePositiveInt(args.id, 'id'), {
        content: requireString(args.content, 'content'),
      }),
  },
  {
    name: 'delete_moment',
    description: 'Delete a short moment by numeric ID.',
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
    handler: (client, args) => client.deleteMoment(requirePositiveInt(args.id, 'id')),
  },
  {
    name: 'list_documents',
    description:
      'List private document libraries and documents with pagination and optional filters.',
    requiredScope: 'content:read',
    annotations: READ_ONLY_ANNOTATIONS,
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
    handler: (client, args) => client.listDocuments(args),
  },
  {
    name: 'list_document_libraries',
    description: 'List all private document libraries.',
    requiredScope: 'content:read',
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    handler: (client) => client.listDocumentLibraries(),
  },
  {
    name: 'get_document_tree',
    description: 'Fetch the nested private document tree (optionally filtered to one library_id).',
    requiredScope: 'content:read',
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        library_id: { type: 'integer', minimum: 1 },
      },
      additionalProperties: false,
    },
    handler: (client, args) =>
      client.getDocumentTree(
        args.library_id !== undefined
          ? requirePositiveInt(args.library_id, 'library_id')
          : undefined,
      ),
  },
  {
    name: 'search_documents',
    description: 'Search private documents by title or content keyword.',
    requiredScope: 'content:read',
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        value: { type: 'string' },
      },
      required: ['value'],
      additionalProperties: false,
    },
    handler: (client, args) => client.searchDocuments(requireString(args.value, 'value')),
  },
  {
    name: 'get_document',
    description: 'Fetch a single private document or library by numeric ID.',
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
    handler: (client, args) => client.getDocument(requirePositiveInt(args.id, 'id')),
  },
  {
    name: 'create_document',
    description: 'Create a new private document library or child document.',
    requiredScope: 'content:write',
    annotations: ADDITIVE_CREATE_ANNOTATIONS,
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
    handler: (client, args) => {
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
    },
  },
  {
    name: 'update_document',
    description: 'Update the title, content, or sort order of an existing private document.',
    requiredScope: 'content:write',
    annotations: DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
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
    handler: (client, args) => {
      const id = requirePositiveInt(args.id, 'id');
      const { id: _ignored, ...payload } = args;
      return client.updateDocument(id, payload);
    },
  },
  {
    name: 'move_document',
    description: 'Move a private document to another parent document or library.',
    requiredScope: 'content:write',
    annotations: DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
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
    handler: (client, args) => {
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
    },
  },
  {
    name: 'delete_document',
    description: 'Soft-delete a private document (and its subtree) by numeric ID.',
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
    handler: (client, args) => client.deleteDocument(requirePositiveInt(args.id, 'id')),
  },
  {
    name: 'convert_document_to_draft',
    description: 'Convert a leaf private document into an unpublished blog draft under a category.',
    requiredScope: 'content:write',
    annotations: DESTRUCTIVE_NON_IDEMPOTENT_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', minimum: 1 },
        category: { type: 'string' },
      },
      required: ['id', 'category'],
      additionalProperties: false,
    },
    handler: (client, args) =>
      client.convertDocumentToDraft(
        requirePositiveInt(args.id, 'id'),
        requireString(args.category, 'category'),
      ),
  },
];
