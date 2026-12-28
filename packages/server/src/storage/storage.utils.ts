const IRREGULAR_COLLECTIONS: Record<string, string> = {
  Article: 'articles',
  Category: 'categories',
  Comment: 'comments',
  CommentLike: 'comment_likes',
  CustomPage: 'custompages',
  Document: 'documents',
  Draft: 'drafts',
  Icon: 'icons',
  Meta: 'meta',
  MindMap: 'mindmaps',
  Moment: 'moments',
  NavCategory: 'navcategories',
  NavTool: 'navtools',
  Pipeline: 'pipelines',
  Setting: 'settings',
  Static: 'statics',
  Tag: 'tags',
  Token: 'tokens',
  User: 'users',
  Viewer: 'viewers',
  Visit: 'visits',
};

export const getCollectionName = (modelName: string) => {
  if (IRREGULAR_COLLECTIONS[modelName]) {
    return IRREGULAR_COLLECTIONS[modelName];
  }

  const lower = modelName.toLowerCase();
  if (lower.endsWith('y')) {
    return `${lower.slice(0, -1)}ies`;
  }
  if (lower.endsWith('s')) {
    return `${lower}es`;
  }
  return `${lower}s`;
};

export const isPlainObject = (value: unknown): value is Record<string, any> => {
  if (!value || typeof value !== 'object') {
    return false;
  }
  return Object.getPrototypeOf(value) === Object.prototype;
};

export const deepClone = <T>(value: T): T => {
  if (value instanceof Date) {
    return new Date(value.getTime()) as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => deepClone(item)) as T;
  }
  if (isPlainObject(value)) {
    const result: Record<string, any> = {};
    for (const [key, item] of Object.entries(value)) {
      result[key] = deepClone(item);
    }
    return result as T;
  }
  return value;
};

// Shared POSIX ERE and JS RegExp pattern so SQL string-range pushdown and JS coercion agree.
export const ISO_DATETIME_PATTERN =
  '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T(([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9]([.][0-9]+)?)?|24:00(:00([.]0+)?)?)([Zz]|[+-]([01][0-9]|2[0-3]):?[0-5][0-9])?$';

const ISO_DATETIME_REGEX = new RegExp(ISO_DATETIME_PATTERN);

export const maybeDateValue = (value: any) => {
  if (value instanceof Date) {
    return value.getTime();
  }
  if (typeof value === 'string') {
    const ts = Date.parse(value);
    if (!Number.isNaN(ts) && ISO_DATETIME_REGEX.test(value)) {
      return ts;
    }
  }
  return value;
};
