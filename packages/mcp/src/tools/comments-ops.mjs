import {
  ADDITIVE_CREATE_ANNOTATIONS,
  DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
  NON_DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
  READ_ONLY_ANNOTATIONS,
  requirePositiveInt,
  requireString,
} from './validation.mjs';

export const COMMENTS_OPS_TOOLS = [
  {
    name: 'verify_token',
    description: 'Verify the configured VanBlog API token and inspect granted scopes.',
    requiredScope: null,
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    handler: (client) => client.verifyToken(),
  },
  {
    name: 'get_comment_stats',
    description: 'Fetch comment moderation counts by status and recent comments.',
    requiredScope: 'comment:moderate',
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    handler: (client) => client.getCommentStats(),
  },
  {
    name: 'list_comments',
    description: 'List comments for moderation with status, search, and target filters.',
    requiredScope: 'comment:moderate',
    annotations: READ_ONLY_ANNOTATIONS,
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
    handler: (client, args) => client.listComments(args),
  },
  {
    name: 'moderate_comment',
    description:
      'Moderate comments either by single id (with status/pinned/content or action) or in batch by ids + action. Use purge_comment for irreversible permanent deletion.',
    requiredScope: 'comment:moderate',
    annotations: DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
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
    handler: (client, args) => client.moderateComment(args),
  },
  {
    name: 'purge_comment',
    description:
      'Irreversibly purge deleted or spam comments (and replies) by single id or ids array; requires explicit confirm: true.',
    requiredScope: 'comment:moderate',
    annotations: DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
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
    handler: (client, args) => client.purgeComment(args),
  },
  {
    name: 'reply_comment',
    description: 'Post an official administrator reply to an existing comment.',
    requiredScope: 'comment:moderate',
    annotations: ADDITIVE_CREATE_ANNOTATIONS,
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
      client.replyComment(
        requirePositiveInt(args.id, 'id'),
        requireString(args.content, 'content'),
      ),
  },
  {
    name: 'preview_public_mask',
    description:
      'Dry-run the site public-mask rules against draft text before publishing to detect leaked secrets, emails, or public IPs (requires content:write scope).',
    requiredScope: 'content:write',
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string' },
      },
      required: ['text'],
      additionalProperties: false,
    },
    handler: (client, args) => {
      if (typeof args.text !== 'string') {
        throw new Error('text must be a string');
      }
      return client.previewPublicMask(args.text);
    },
  },
  {
    name: 'list_pipelines',
    description:
      'List all configured automation pipelines including disabled drafts (requires pipeline:read scope).',
    requiredScope: 'pipeline:read',
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    handler: (client) => client.listPipelines(),
  },
  {
    name: 'get_pipeline_config',
    description:
      'List supported VanBlog pipeline event names and metadata (requires pipeline:read scope).',
    requiredScope: 'pipeline:read',
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    handler: (client) => client.getPipelineConfig(),
  },
  {
    name: 'get_pipeline',
    description: 'Fetch a single pipeline definition by numeric ID (requires pipeline:read scope).',
    requiredScope: 'pipeline:read',
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', minimum: 1 },
      },
      required: ['id'],
      additionalProperties: false,
    },
    handler: (client, args) => client.getPipeline(requirePositiveInt(args.id, 'id')),
  },
  {
    name: 'list_pipeline_logs',
    description:
      'List recent pipeline execution logs with pagination (requires pipeline:read scope).',
    requiredScope: 'pipeline:read',
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        page: { type: 'integer', minimum: 1, default: 1 },
        pageSize: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
      },
      additionalProperties: false,
    },
    handler: (client, args) => client.listPipelineLogs(args),
  },
  {
    name: 'create_pipeline_draft',
    description:
      'Create a new disabled pipeline draft (always saved with enabled=false for Admin approval; requires pipeline:draft scope).',
    requiredScope: 'pipeline:draft',
    annotations: ADDITIVE_CREATE_ANNOTATIONS,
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
    handler: (client, args) => {
      const payload = {
        name: requireString(args.name, 'name'),
        eventName: requireString(args.eventName, 'eventName'),
        script: requireString(args.script, 'script'),
      };
      if (args.description !== undefined) payload.description = args.description;
      if (args.deps !== undefined) payload.deps = args.deps;
      return client.createPipelineDraft(payload);
    },
  },
  {
    name: 'update_pipeline_draft',
    description:
      'Update an existing pipeline draft without enabling it (requires pipeline:draft scope).',
    requiredScope: 'pipeline:draft',
    annotations: DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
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
    handler: (client, args) => {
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
    },
  },
  {
    name: 'get_blog_analytics',
    description:
      'Read site overview counts, traffic viewer/visited rankings, or article taxonomy analytics (requires analytics:read scope).',
    requiredScope: 'analytics:read',
    annotations: READ_ONLY_ANNOTATIONS,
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
    handler: (client, args) => client.getBlogAnalytics(args),
  },
  {
    name: 'get_welcome_insights',
    description:
      'Read recent popular posts, reaction engagement totals, and series/works counts for topic review (requires analytics:read scope).',
    requiredScope: 'analytics:read',
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        days: { type: 'integer', minimum: 1, maximum: 90, default: 7 },
        limit: { type: 'integer', minimum: 1, maximum: 20, default: 5 },
      },
      additionalProperties: false,
    },
    handler: (client, args) => client.getWelcomeInsights(args),
  },
  {
    name: 'trigger_isr',
    description:
      'Manually trigger a full-site incremental static regeneration (ISR) cache refresh (requires admin:full scope).',
    requiredScope: 'admin:full',
    annotations: NON_DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    handler: (client) => client.triggerIsr(),
  },
  {
    name: 'get_isr_setting',
    description:
      'Read the current incremental static regeneration (ISR) mode and delay configuration (requires admin:full scope).',
    requiredScope: 'admin:full',
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    handler: (client) => client.getIsrSetting(),
  },
  {
    name: 'get_search_index_status',
    description:
      'Read hybrid search and pgvector embedding index health statistics (requires admin:full scope).',
    requiredScope: 'admin:full',
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    handler: (client) => client.getSearchIndexStatus(),
  },
];
