export const isPlainObject = (value) =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

export const matchesJsonType = (value, typeSpec) => {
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

export const validateAgainstSchema = (value, schema, pathLabel = 'arguments') => {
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

export const requireString = (value, field) => {
  const str = typeof value === 'string' ? value.trim() : '';
  if (!str) {
    throw new Error(`${field} must be a non-empty string`);
  }
  return str;
};

export const requireSinglePathSegment = (value, field) => {
  const str = requireString(value, field);
  if (str === '.' || str === '..' || str.includes('/') || str.includes('\\')) {
    throw new Error(`${field} must be a valid single path segment`);
  }
  return str;
};

export const requirePositiveInt = (value, field) => {
  const num = Number(value);
  if (!Number.isSafeInteger(num) || num <= 0) {
    throw new Error(`${field} must be a positive integer`);
  }
  return num;
};

const ISO_DATETIME_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?(Z|([+-])(\d{2}):(\d{2}))$/i;

export const requireIsoDateTime = (value, field) => {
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

const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;

export const requireHttpUrl = (value, field) => {
  const str = requireString(value, field);
  if (CONTROL_CHAR_RE.test(str)) {
    throw new Error(`${field} must not contain control characters`);
  }
  let parsed;
  try {
    parsed = new URL(str);
  } catch {
    throw new Error(`${field} must be a valid http(s) URL`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(
      `${field} protocol "${parsed.protocol}" is not allowed; only http: and https: are permitted`,
    );
  }
  return str;
};

const SERIES_SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export const requireSeriesSlug = (value, field = 'slug') => {
  const str = requireString(value, field);
  if (!SERIES_SLUG_RE.test(str)) {
    throw new Error(`${field} must match ^[a-z0-9]+(-[a-z0-9]+)*$`);
  }
  return str;
};

export const requireOptionalHttpOrStaticUrl = (value, field) => {
  if (typeof value !== 'string') {
    throw new Error(`${field} must be a string`);
  }
  const str = value.trim();
  if (!str) {
    return '';
  }
  if (str.startsWith('/static/')) {
    let candidate = str;
    // Decode iteratively until stable so double/multi-encoded traversal or control chars cannot slip past.
    for (let i = 0; i < 5; i += 1) {
      if (candidate.includes('\\') || candidate.includes('..') || CONTROL_CHAR_RE.test(candidate)) {
        throw new Error(`${field} contains an invalid static asset path`);
      }
      let next;
      try {
        next = decodeURIComponent(candidate);
      } catch {
        throw new Error(`${field} contains an invalid percent-encoded static asset path`);
      }
      if (next === candidate) {
        return str;
      }
      candidate = next;
    }
    throw new Error(`${field} contains excessively percent-encoded static asset path`);
  }
  return requireHttpUrl(str, field);
};

export const requireOptionalMenuHref = (value, field) => {
  if (typeof value !== 'string') {
    throw new Error(`${field} must be a string`);
  }
  const str = value.trim();
  if (!str) {
    return '';
  }
  if (CONTROL_CHAR_RE.test(str) || str.includes('\\')) {
    throw new Error(`${field} contains invalid characters`);
  }
  if (str.startsWith('#')) {
    return str;
  }
  if (str.startsWith('/')) {
    if (str.startsWith('//')) {
      throw new Error(`${field} must not use a protocol-relative URL`);
    }
    return str;
  }
  return requireHttpUrl(str, field);
};

export const READ_ONLY_ANNOTATIONS = Object.freeze({
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
});

export const ADDITIVE_CREATE_ANNOTATIONS = Object.freeze({
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
});

export const NON_DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS = Object.freeze({
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
});

export const DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS = Object.freeze({
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: true,
  openWorldHint: false,
});

export const DESTRUCTIVE_NON_IDEMPOTENT_ANNOTATIONS = Object.freeze({
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: false,
});
