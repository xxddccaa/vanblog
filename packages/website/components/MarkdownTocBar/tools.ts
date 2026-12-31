import gfm from "@bytemd/plugin-gfm";
import math from "@bytemd/plugin-math-ssr";
import { getProcessor } from "bytemd";
import { visit } from "unist-util-visit";
import { bracketMathPlugin } from "../Markdown/bracketMath";
import { customContainer } from "../Markdown/customContainer";
import { extendedSyntaxPlugin } from "../Markdown/extendedSyntax";
import { Heading, extractHeadingText, normalizeHeadingTitle } from "../Markdown/heading";
import rawHTML from "../Markdown/rawHTML";
import { configureMarkdownSanitizeSchema } from "../Markdown/sanitize";

import { getEl, washMarkdownContent, type NavItem } from "./dom";

export { getEl, washMarkdownContent, type NavItem };

const HEADING_TAG_SET = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);

let cachedTocProcessor: ReturnType<typeof getProcessor> | null = null;

const getTocProcessor = () => {
  if (!cachedTocProcessor) {
    cachedTocProcessor = getProcessor({
      plugins: [
        rawHTML(),
        gfm(),
        math({
          katexOptions: {
            strict: false,
            throwOnError: false,
          },
        }),
        bracketMathPlugin(),
        extendedSyntaxPlugin(),
        customContainer(),
        Heading(),
      ],
      remarkRehype: { allowDangerousHtml: true },
      sanitize: configureMarkdownSanitizeSchema,
    });
  }
  return cachedTocProcessor;
};


export const extractNavStructureFromTree = (tree: any): NavItem[] => {
  const matchResult: Array<{ level: number; text: string }> = [];

  visit(tree as any, (node: any) => {
    if (node?.type === "element" && HEADING_TAG_SET.has(node.tagName)) {
      const level = Number(String(node.tagName).slice(1));
      const dataId = node.properties?.["data-id"];
      const text = normalizeHeadingTitle(
        typeof dataId === "string" ? dataId : extractHeadingText(node),
      );
      if (text.length > 0) {
        matchResult.push({ level, text });
      }
    }
  });

  if (!matchResult.length) {
    return [];
  }

  const navData = matchResult.map((match, i) => ({
    index: i,
    level: match.level,
    text: match.text,
    listNo: "",
  }));

  return generateListNumbers(navData);
};

// Derive TOC directly from the same ByteMD AST pipeline as Markdown rendering so entities,
// closing hashes, Unicode scripts, Setext/HTML headings, and single-char titles stay aligned.
export const parseNavStructure = (source: string): NavItem[] => {
  if (!source || typeof source !== "string") {
    return [];
  }

  const processor = getTocProcessor();
  const tree = processor.runSync(
    processor.parse(source),
    { value: source } as any,
  );
  return extractNavStructureFromTree(tree);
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
  
  const matchStack: Array<{ level: number; arr: number[] }> = [];
  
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
