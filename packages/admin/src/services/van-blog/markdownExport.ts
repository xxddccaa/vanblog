const EXPORT_FRONTMATTER_KEYS = [
  'title',
  'categories',
  'category',
  'tags',
  'top',
  'updatedAt',
  'createdAt',
  'hidden',
  'password',
] as const;

/** Serialize an article or draft record into a frontmatter-prefixed Markdown string without pulling in the YAML parser. */
export const parseObjToMarkdown = (obj: Record<string, any>): string => {
  const frontmatter: Record<string, any> = {};
  const keys = Object.keys(obj);

  for (const key of EXPORT_FRONTMATTER_KEYS) {
    if (!keys.includes(key)) {
      continue;
    }

    if (key === 'updatedAt' || key === 'createdAt') {
      let date = obj[key];
      try {
        date = new Date(date).toISOString();
      } catch {
        // Keep the original timestamp value if Date serialization fails.
      }
      frontmatter[key] = date;
    } else if (key === 'tags') {
      if (obj[key] && obj[key].length > 0) {
        frontmatter[key] = obj[key];
      }
    } else if (obj[key]) {
      frontmatter[key] = obj[key];
    }
  }

  let result = '---';
  for (const [k, v] of Object.entries(frontmatter)) {
    result += `\n${k}: ${v}`;
  }
  result += '\n---\n\n';
  result += obj.content;
  return result;
};
