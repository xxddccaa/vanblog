import { ARTICLE_TOOLS } from './tools/articles.mjs';
import { COMMENTS_OPS_TOOLS } from './tools/comments-ops.mjs';
import { DRAFTS_DOCS_TOOLS } from './tools/drafts-docs.mjs';
import { SITE_META_TOOLS } from './tools/site-meta.mjs';
import { validateAgainstSchema } from './tools/validation.mjs';

const ALL_TOOL_ENTRIES = [
  ...COMMENTS_OPS_TOOLS.filter((tool) => tool.name === 'verify_token'),
  ...ARTICLE_TOOLS,
  ...DRAFTS_DOCS_TOOLS,
  ...SITE_META_TOOLS,
  ...COMMENTS_OPS_TOOLS.filter((tool) => tool.name !== 'verify_token'),
];

const TOOL_ENTRY_MAP = new Map();
for (const entry of ALL_TOOL_ENTRIES) {
  if (TOOL_ENTRY_MAP.has(entry.name)) {
    throw new Error(`Duplicate MCP tool registration: ${entry.name}`);
  }
  TOOL_ENTRY_MAP.set(entry.name, entry);
}

export const TOOL_REQUIRED_SCOPES = Object.fromEntries(
  ALL_TOOL_ENTRIES.map((entry) => [entry.name, entry.requiredScope]),
);

export const TOOL_DEFINITIONS = ALL_TOOL_ENTRIES.map((entry) => ({
  name: entry.name,
  description: entry.description,
  inputSchema: entry.inputSchema,
  annotations: entry.annotations,
}));

export function hasTool(name) {
  return TOOL_ENTRY_MAP.has(name);
}

export function isToolAllowedForScopes(name, scopes) {
  const entry = TOOL_ENTRY_MAP.get(name);
  if (!entry) {
    return false;
  }
  if (!Array.isArray(scopes) || scopes.length === 0 || scopes.includes('admin:full')) {
    return true;
  }
  return entry.requiredScope === null || scopes.includes(entry.requiredScope);
}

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

export async function executeTool(client, name, args = {}) {
  const entry = TOOL_ENTRY_MAP.get(name);
  if (!entry) {
    throw new Error(`Unknown tool: ${name}`);
  }
  validateAgainstSchema(args, entry.inputSchema);
  return entry.handler(client, args);
}

export {
  ARTICLE_TOOLS,
  COMMENTS_OPS_TOOLS,
  DRAFTS_DOCS_TOOLS,
  SITE_META_TOOLS,
};
export * from './tools/validation.mjs';
