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
  const lines = content.split('\n');
  const cleanedLines = [];
  let inFencedBlock = false;
  let fenceMarker = '';
  let indentLevel = 0;
  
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
        fenceMarker = '';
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
  
  content = cleanedLines.join('\n');
  
  // Mask inline code spans before normalizing raw HTML tags so inline examples like `<h2>` are ignored.
  const maskedInlineCodes: string[] = [];
  content = content
    // Remove HTML comments
    .replace(/<!--[\s\S]*?-->/g, "")
    // Strip directive container fences while keeping inner headings intact
    .replace(/^\s*:::.*$/gm, "")
    // Mask inline code spans before HTML heading normalization
    .replace(/(`+)(?!`)([^\n]+?)(?<!`)\1(?!`)/g, (_, _ticks, inner) => {
      const token = `\u0000INLINECODE_${maskedInlineCodes.length}\u0000`;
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
    .replace(/\u0000INLINECODE_(\d+)\u0000/g, (_, idx) => maskedInlineCodes[Number(idx)] ?? "")
    // Collapse consecutive blank lines to a single blank line so thematic breaks stay separated
    .replace(/\r?\n(?:[ \t]*\r?\n)+/g, "\n\n")
    .trim();
  
  return content + "\n";
};

const isValidHeadingTitle = (title: string): boolean =>
  title.length > 1 && !title.match(/^[^\w\u4e00-\u9fff]*$/);

const canBeSetextHeadingText = (line: string): boolean => {
  if (!line) return false;
  if (/^(?:#{1,6}\s|>|[-*+]\s|\d+\.\s|([-*_])\1{2,}$|={2,}$|-{2,}$)/.test(line)) {
    return false;
  }
  return isValidHeadingTitle(line);
};

// Always derive the TOC from the article's markdown source rather than global DOM scraping,
// which can read stale `.markdown-body` headings from an unmounting route during transitions.
export const parseNavStructure = (source: string): NavItem[] => {
  const contentWithoutCode = washMarkdownContent(source);
  const lines = contentWithoutCode.split('\n');
  const matchResult: Array<{ fullMatch: string; level: number; title: string }> = [];
  
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    
    if (!line) continue;
    
    // Strict ATX heading pattern matching
    const headingMatch = line.match(/^(#{1,6})\s+(.+)$/);
    
    if (headingMatch) {
      const level = headingMatch[1].length;
      const title = headingMatch[2].trim();
      
      // Additional safety check: the title should not be a single character
      // or common code-like patterns
      if (isValidHeadingTitle(title)) {
        matchResult.push({
          fullMatch: line,
          level,
          title,
        });
      }
      continue;
    }

    // Setext headings require an underline on the immediately following non-blank line
    const nextLine = i + 1 < lines.length ? lines[i + 1].trim() : '';
    const setextMatch = nextLine.match(/^(={2,}|-{2,})$/);
    if (setextMatch && canBeSetextHeadingText(line)) {
      matchResult.push({
        fullMatch: `${line}\n${nextLine}`,
        level: setextMatch[1].startsWith('=') ? 1 : 2,
        title: line,
      });
      i++;
    }
  }

  if (!matchResult.length) {
    return [];
  }

  const navData = matchResult.map((match, i) => {
    const titleText = cleanTitleText(match.title);
    
    return {
      index: i,
      level: match.level,
      text: titleText,
      listNo: '',
    };
  });

  return generateListNumbers(navData);
};

// Helper function to clean title text
const cleanTitleText = (titleText: string): string => {
  return titleText
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")  // links
    .replace(/`([^`]+)`/g, "$1")              // inline code
    .replace(/\*\*([^*]+)\*\*/g, "$1")       // bold
    .replace(/\*([^*]+)\*/g, "$1")           // italic
    .replace(/__([^_]+)__/g, "$1")           // bold
    .replace(/_([^_]+)_/g, "$1")             // italic
    .replace(/~~([^~]+)~~/g, "$1")           // strikethrough
    .replace(/<[^>]+>/g, "")                 // HTML tags
    .replace(/\s+/g, " ")                    // normalize whitespace
    .trim();
};

// Helper function to generate list numbers
const generateListNumbers = (navData: NavItem[]): NavItem[] => {
  if (!navData.length) return navData;

  let maxLevel = 0;
  navData.forEach((t) => {
    if (t.level > maxLevel) {
      maxLevel = t.level;
    }
  });
  
  let matchStack = [];
  
  for (let i = 0; i < navData.length; i++) {
    const t: any = navData[i];
    const { level } = t;
    
    while (
      matchStack.length &&
      matchStack[matchStack.length - 1].level >= level
    ) {
      matchStack.pop();
    }
    
    if (matchStack.length === 0) {
      const arr = new Array(maxLevel).fill(0);
      arr[level - 1] = 1;
      matchStack.push({
        level,
        arr,
      });
      t.listNo = trimArrZero(arr).join(".");
    } else {
      const parentArr = matchStack[matchStack.length - 1].arr;
      const newArr = [...parentArr];
      newArr[level - 1] = (newArr[level - 1] || 0) + 1;
      
      for (let j = level; j < maxLevel; j++) {
        newArr[j] = 0;
      }
      
      matchStack.push({
        level,
        arr: newArr,
      });
      t.listNo = trimArrZero(newArr).join(".");
    }
  }
  
  return navData;
};

const trimArrZero = (arr: any) => {
  let start, end;
  for (start = 0; start < arr.length; start++) {
    if (arr[start]) {
      break;
    }
  }
  for (end = arr.length - 1; end >= 0; end--) {
    if (arr[end]) {
      break;
    }
  }
  return arr.slice(start, end + 1);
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
