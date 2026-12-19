export interface NavItem {
  index: number;
  level: number;
  listNo: string;
  text: string;
}

const escapeAttributeSelectorValue = (value: string) =>
  value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');

// Enhanced code block removal with better detection
export const washMarkdownContent = (source: string) => {
  if (!source) return "";

  let content = source;

  // Remove frontmatter first
  content = content.replace(/^---[\s\S]*?---\n?/g, "");

  // Enhanced code block removal with state tracking
  const lines = content.split("\n");
  const cleanedLines = [];
  let inFencedBlock = false;
  let fenceMarker = "";

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmedLine = line.trim();

    // Check for fenced code block start/end
    const fenceMatch = trimmedLine.match(/^(```|~~~|`{4,})/);
    if (fenceMatch) {
      if (!inFencedBlock) {
        // Starting a fenced block
        inFencedBlock = true;
        fenceMarker = fenceMatch[1];
        continue; // Skip this line
      } else if (trimmedLine.startsWith(fenceMarker)) {
        // Ending a fenced block
        inFencedBlock = false;
        fenceMarker = "";
        continue; // Skip this line
      }
    }

    // Skip lines inside fenced blocks
    if (inFencedBlock) {
      continue;
    }

    // Check for indented code blocks (4+ spaces or tab at start)
    const indentMatch = line.match(/^(\s{4,}|\t+)/);
    if (indentMatch) {
      continue; // Skip indented code lines
    }

    // Keep the line
    cleanedLines.push(line);
  }

  content = cleanedLines.join("\n");

  // Mask inline code spans before normalizing raw HTML tags so inline examples like `<h2>` are ignored.
  const maskedInlineCodes: string[] = [];
  content = content
    // Remove HTML comments
    .replace(/<!--[\s\S]*?-->/g, "")
    // Strip directive container fences while keeping inner headings intact
    .replace(/^\s*:::.*$/gm, "")
    // Mask inline code spans before HTML heading normalization
    .replace(/(`+)(?!`)([^\n]+?)(?<!`)\1(?!`)/g, (_, _ticks, inner) => {
      const token = `\u0000INLINECODE${maskedInlineCodes.length}\u0000`;
      maskedInlineCodes.push(inner);
      return token;
    })
    // Normalize raw HTML heading tags into ATX headings so TOC keeps them
    .replace(/<h([1-6])(?:\s[^>]*)?>([\s\S]*?)<\/h\1>/gi, (_, level, inner) => {
      const cleanInner = String(inner).replace(/\s+/g, " ").trim();
      return `\n${"#".repeat(Number(level))} ${cleanInner}\n`;
    })
    // Remove bold/italic formatting but keep the content
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/\*([^*\n]+)\*/g, "$1")
    .replace(/__([^_\n]+)__/g, "$1")
    .replace(/_([^_\n]+)_/g, "$1")
    // Remove strikethrough but keep content
    .replace(/~~([^~\n]+)~~/g, "$1")
    // Remove links but keep the text
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    // Remove images
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "")
    // Remove HTML tags but keep content
    .replace(/<[^>]+>/g, "")
    // Restore inline code contents cleanly without backticks
    .replace(/\u0000INLINECODE(\d+)\u0000/g, (_, idx) => maskedInlineCodes[Number(idx)] ?? "")
    // Collapse consecutive blank lines to a single blank line so thematic breaks stay separated
    .replace(/\r?\n(?:[ \t]*\r?\n)+/g, "\n\n")
    .trim();

  return content + "\n";
};

const queryScopedHeadings = (tagName: string, attr?: string, value?: string) => {
  const suffix = attr && value !== undefined ? `[${attr}="${escapeAttributeSelectorValue(value)}"]` : "";
  try {
    const scoped = document.querySelectorAll(
      `#write ${tagName}${suffix}, .markdown-body ${tagName}${suffix}`,
    );
    if (scoped.length > 0) {
      return scoped;
    }
    return document.querySelectorAll(`${tagName}${suffix}`);
  } catch (error) {
    console.warn(
      `Could not query selector for heading: ${tagName}${suffix}`,
      error,
    );
    return [];
  }
};

export const getEl = (item: NavItem, all: NavItem[]) => {
  const tagName = `h${item.level}`;

  let els = queryScopedHeadings(tagName, "data-id", item.text);

  if (els.length === 0) {
    els = queryScopedHeadings(tagName, "id", item.text);
  }

  if (els.length === 0) {
    const allHeadings = queryScopedHeadings(tagName);
    for (let i = 0; i < allHeadings.length; i++) {
      const heading = allHeadings[i];
      const headingText = heading.textContent?.trim() || "";

      if (headingText === item.text) {
        return heading;
      }

      const normalizedHeadingText = headingText.replace(/\s+/g, " ").trim();
      const normalizedItemText = item.text.replace(/\s+/g, " ").trim();

      if (normalizedHeadingText === normalizedItemText) {
        return heading;
      }
    }

    console.warn(`Could not find element for heading: ${tagName} with text "${item.text}"`);
    return null;
  }

  if (els.length > 1) {
    const sameTextItems = all.filter((j) =>
      j.level === item.level && j.text === item.text
    );
    const itemIndex = sameTextItems.findIndex((val) => val.index === item.index);
    return els[Math.min(itemIndex, els.length - 1)];
  }

  return els[0];
};
