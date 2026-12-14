import fs from 'node:fs/promises';
import path from 'node:path';

const DOCS_ROOT = path.resolve(import.meta.dirname, '../../../docs');
const RESOURCE_URI_PREFIX = 'vanblog://docs/';

const DOC_RESOURCE_GROUPS = [
  { type: 'file', relativePath: 'README.md' },
  { type: 'dir', relativePath: 'architecture' },
  { type: 'dir', relativePath: 'knowledge' },
  { type: 'dir', relativePath: 'ai' },
];

const extractTitle = (markdown, fallbackName) => {
  const match = markdown.match(/^#\s+(.+)$/m);
  return match ? match[1].trim() : fallbackName;
};

const collectDocsEntries = async () => {
  const entries = [];

  for (const group of DOC_RESOURCE_GROUPS) {
    const absTarget = path.join(DOCS_ROOT, group.relativePath);
    if (group.type === 'file') {
      entries.push({
        relativePath: group.relativePath,
        absPath: absTarget,
      });
      continue;
    }

    let dirEntries = [];
    try {
      dirEntries = await fs.readdir(absTarget, { withFileTypes: true, recursive: true });
    } catch {
      continue;
    }

    const markdownFiles = dirEntries
      .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
      .map((entry) => {
        const parentDir = entry.parentPath || absTarget;
        const absPath = path.join(parentDir, entry.name);
        const relPath = path.relative(DOCS_ROOT, absPath).split(path.sep).join('/');
        return { relativePath: relPath, absPath };
      })
      .sort((a, b) => a.relativePath.localeCompare(b.relativePath));

    entries.push(...markdownFiles);
  }

  return entries;
};

export async function listDocResources() {
  const entries = await collectDocsEntries();
  const resources = [];

  for (const entry of entries) {
    const content = await fs.readFile(entry.absPath, 'utf8');
    const title = extractTitle(content, entry.relativePath);
    resources.push({
      uri: `${RESOURCE_URI_PREFIX}${entry.relativePath}`,
      name: entry.relativePath,
      description: title,
      mimeType: 'text/markdown',
    });
  }

  return resources;
}

export async function readDocResource(uri) {
  if (typeof uri !== 'string' || !uri.startsWith(RESOURCE_URI_PREFIX)) {
    throw new Error(`Unsupported resource URI: ${String(uri)}`);
  }

  const relativePath = uri.slice(RESOURCE_URI_PREFIX.length);
  if (!relativePath || relativePath.includes('..') || !relativePath.endsWith('.md')) {
    throw new Error(`Invalid docs resource URI: ${uri}`);
  }

  const entries = await collectDocsEntries();
  const match = entries.find((entry) => entry.relativePath === relativePath);
  if (!match) {
    throw new Error(`Resource not found: ${uri}`);
  }

  const text = await fs.readFile(match.absPath, 'utf8');
  return {
    contents: [
      {
        uri,
        mimeType: 'text/markdown',
        text,
      },
    ],
  };
}
