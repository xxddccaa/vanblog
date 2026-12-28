import {
  ADDITIVE_CREATE_ANNOTATIONS,
  DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
  DESTRUCTIVE_NON_IDEMPOTENT_ANNOTATIONS,
  NON_DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
  READ_ONLY_ANNOTATIONS,
  requireHttpUrl,
  requireOptionalHttpOrStaticUrl,
  requireOptionalMenuHref,
  requireSinglePathSegment,
  requireString,
} from './validation.mjs';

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

export const SITE_META_TOOLS = [
  {
    name: 'list_images',
    description: 'List uploaded media images with pagination or fetch all image metadata records.',
    requiredScope: 'media:upload',
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        all: { type: 'boolean', default: false },
        page: { type: 'integer', minimum: 1, default: 1 },
        pageSize: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
      },
      additionalProperties: false,
    },
    handler: (client, args) => client.listImages(args),
  },
  {
    name: 'upload_image',
    description:
      'Upload a local bitmap image (.png/.jpg/.jpeg/.webp/.gif/.bmp/.ico) to VanBlog media storage.',
    requiredScope: 'media:upload',
    annotations: ADDITIVE_CREATE_ANNOTATIONS,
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
    handler: (client, args) =>
      client.uploadImage({
        filePath: requireString(args.filePath, 'filePath'),
        withWaterMark: args.withWaterMark ?? false,
        waterMarkText: args.waterMarkText,
        skipCompress: args.skipCompress ?? false,
      }),
  },
  {
    name: 'delete_image',
    description: 'Delete a single uploaded image record and file by its sign hash (requires admin:full scope).',
    requiredScope: 'admin:full',
    annotations: DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        sign: { type: 'string', description: 'Unique image sign identifier from list_images' },
      },
      required: ['sign'],
      additionalProperties: false,
    },
    handler: (client, args) => client.deleteImage(requireSinglePathSegment(args.sign, 'sign')),
  },
  {
    name: 'scan_article_images',
    description:
      'Scan published articles for external or unindexed image links and sync media records (requires admin:full scope).',
    requiredScope: 'admin:full',
    annotations: NON_DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    handler: (client) => client.scanArticleImages(),
  },
  {
    name: 'list_categories_and_tags',
    description: 'List all existing categories and tags.',
    requiredScope: 'content:read',
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    handler: (client) => client.listCategoriesAndTags(),
  },
  {
    name: 'get_site_meta',
    description:
      'Fetch admin metadata overview including version, baseUrl, comment flag, and styleConfig.',
    requiredScope: 'content:read',
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    handler: (client) => client.getSiteMeta(),
  },
  {
    name: 'get_site_info',
    description:
      'Fetch read-only site configuration details such as site name, author, description, and baseUrl (requires meta:write scope).',
    requiredScope: 'meta:write',
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    handler: (client) => client.getSiteInfo(),
  },
  {
    name: 'manage_category',
    description: 'Create, update, delete, or reorder categories (requires meta:write scope).',
    requiredScope: 'meta:write',
    annotations: DESTRUCTIVE_NON_IDEMPOTENT_ANNOTATIONS,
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
    handler: (client, args) => {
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
    },
  },
  {
    name: 'manage_tag',
    description:
      'Sync tag aggregates, rename a tag across articles, or delete a tag (requires meta:write scope).',
    requiredScope: 'meta:write',
    annotations: DESTRUCTIVE_NON_IDEMPOTENT_ANNOTATIONS,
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
    handler: (client, args) => {
      const action = requireString(args.action, 'action');
      if (action === 'rename') {
        requireSinglePathSegment(args.name, 'name');
        requireString(args.newName, 'newName');
      } else if (action === 'delete') {
        requireSinglePathSegment(args.name, 'name');
      }
      return client.manageTag(args);
    },
  },
  {
    name: 'get_about',
    description: 'Fetch the About page markdown content (requires meta:write scope).',
    requiredScope: 'meta:write',
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    handler: (client) => client.getAbout(),
  },
  {
    name: 'update_about',
    description: 'Update the About page markdown content (requires meta:write scope).',
    requiredScope: 'meta:write',
    annotations: DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        content: { type: 'string' },
      },
      required: ['content'],
      additionalProperties: false,
    },
    handler: (client, args) => {
      if (typeof args.content !== 'string') {
        throw new Error('content must be a string');
      }
      return client.updateAbout(args.content);
    },
  },
  {
    name: 'manage_links',
    description: 'List, create/update, or delete friend links (requires meta:write scope).',
    requiredScope: 'meta:write',
    annotations: DESTRUCTIVE_NON_IDEMPOTENT_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'upsert', 'delete'] },
        name: { type: 'string' },
        url: { type: 'string', description: 'Target friend link URL (http: or https: only)' },
        desc: { type: 'string' },
        logo: {
          type: 'string',
          description: 'Optional logo URL (http:/https: or /static/... path)',
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
    handler: (client, args) => {
      const action = requireString(args.action, 'action');
      if (action === 'list') {
        return client.listLinks();
      }
      if (action === 'upsert') {
        return client.upsertLink({
          name: requireString(args.name, 'name'),
          url: requireHttpUrl(args.url, 'url'),
          desc: typeof args.desc === 'string' ? args.desc : '',
          logo: args.logo !== undefined ? requireOptionalHttpOrStaticUrl(args.logo, 'logo') : '',
        });
      }
      if (action === 'delete') {
        return client.deleteLink(requireSinglePathSegment(args.name, 'name'));
      }
      throw new Error(`Unsupported manage_links action: ${action}`);
    },
  },
  {
    name: 'manage_menus',
    description:
      'Read, update, or reset the top navigation menu configuration (requires meta:write scope).',
    requiredScope: 'meta:write',
    annotations: DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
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
    handler: (client, args) => {
      const action = requireString(args.action, 'action');
      if (action === 'get') {
        return client.getMenus();
      }
      if (action === 'update') {
        if (!Array.isArray(args.data)) {
          throw new Error('data must be an array for update action');
        }
        const validateMenuItem = (item, pathLabel) => {
          if (!item || typeof item !== 'object' || Array.isArray(item)) {
            throw new Error(`${pathLabel} must be an object`);
          }
          return {
            ...item,
            value: requireOptionalMenuHref(item.value, `${pathLabel}.value`),
            ...(Array.isArray(item.children)
              ? {
                  children: item.children.map((child, cIdx) =>
                    validateMenuItem(child, `${pathLabel}.children[${cIdx}]`),
                  ),
                }
              : {}),
          };
        };
        const validatedData = args.data.map((item, idx) =>
          validateMenuItem(item, `data[${idx}]`),
        );
        return client.updateMenus(validatedData);
      }
      if (action === 'reset') {
        return client.resetMenus();
      }
      throw new Error(`Unsupported manage_menus action: ${action}`);
    },
  },
  {
    name: 'manage_nav_categories',
    description:
      'List, create, update, delete, or reorder /nav toolbox categories (requires nav:write scope).',
    requiredScope: 'nav:write',
    annotations: DESTRUCTIVE_NON_IDEMPOTENT_ANNOTATIONS,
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
    handler: (client, args) => {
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
    },
  },
  {
    name: 'manage_nav_tools',
    description:
      'List, create, update, delete, or reorder /nav toolbox items (requires nav:write scope).',
    requiredScope: 'nav:write',
    annotations: DESTRUCTIVE_NON_IDEMPOTENT_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'create', 'update', 'delete', 'sort'] },
        id: { type: 'string' },
        page: { type: 'integer', minimum: 1 },
        pageSize: { type: 'integer', minimum: 1, maximum: 100 },
        categoryId: { type: 'string' },
        name: { type: 'string' },
        url: { type: 'string', description: 'Target tool URL (http: or https: only)' },
        logo: {
          type: 'string',
          description: 'Optional logo URL (http:/https: or /static/... path)',
        },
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
    handler: (client, args) => {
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
          url: requireHttpUrl(args.url, 'url'),
          categoryId: requireString(args.categoryId, 'categoryId'),
        };
        if (args.logo !== undefined) {
          payload.logo = requireOptionalHttpOrStaticUrl(args.logo, 'logo');
        }
        if (args.description !== undefined) payload.description = args.description;
        if (args.sort !== undefined) payload.sort = args.sort;
        if (args.hide !== undefined) payload.hide = args.hide;
        if (args.useCustomIcon !== undefined) payload.useCustomIcon = args.useCustomIcon;
        if (args.customIcon !== undefined) {
          payload.customIcon = requireOptionalHttpOrStaticUrl(args.customIcon, 'customIcon');
        }
        return client.createNavTool(payload);
      }
      if (action === 'update') {
        const id = requireSinglePathSegment(args.id, 'id');
        const payload = {};
        if (args.name !== undefined) payload.name = requireString(args.name, 'name');
        if (args.url !== undefined) payload.url = requireHttpUrl(args.url, 'url');
        if (args.categoryId !== undefined) {
          payload.categoryId = requireString(args.categoryId, 'categoryId');
        }
        if (args.logo !== undefined) {
          payload.logo = requireOptionalHttpOrStaticUrl(args.logo, 'logo');
        }
        if (args.description !== undefined) payload.description = args.description;
        if (args.sort !== undefined) payload.sort = args.sort;
        if (args.hide !== undefined) payload.hide = args.hide;
        if (args.useCustomIcon !== undefined) payload.useCustomIcon = args.useCustomIcon;
        if (args.customIcon !== undefined) {
          payload.customIcon = requireOptionalHttpOrStaticUrl(args.customIcon, 'customIcon');
        }
        if (Object.keys(payload).length === 0) {
          throw new Error('At least one updatable field is required for update action');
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
    },
  },
];
