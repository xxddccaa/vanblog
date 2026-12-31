'use client';

import { useEffect, useState } from "react";
import Core from "./core";
import type { NavItem } from "./dom";

export default function MarkdownTocBar(props: {
  content?: string;
  items?: NavItem[];
  headingOffset?: number;
  mobile?: boolean;
  flat?: boolean;
  onSelectHeading?: () => void;
}) {
  const hasPrecomputedItems = props.items !== undefined;
  const [parsedItems, setParsedItems] = useState<NavItem[]>([]);

  useEffect(() => {
    if (hasPrecomputedItems) {
      return undefined;
    }
    const source = props.content || "";
    if (!source) {
      setParsedItems((prev) => (prev.length === 0 ? prev : []));
      return undefined;
    }
    let cancelled = false;
    void import("./tools")
      .then(({ parseNavStructure }) => {
        if (!cancelled) {
          setParsedItems(parseNavStructure(source));
        }
      })
      .catch((error) => {
        if (!cancelled) {
          console.error("Failed to parse TOC structure", error);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [hasPrecomputedItems, props.content]);

  const navData = props.items ?? parsedItems;

  return (
    <Core
      items={navData}
      mobile={props.mobile}
      flat={props.flat}
      onSelectHeading={props.onSelectHeading}
      headingOffset={props.headingOffset || 0}
    />
  );
}
