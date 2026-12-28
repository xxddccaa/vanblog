import React from "react";
import MarkdownTocBar from "../MarkdownTocBar";
import type { NavItem } from "../MarkdownTocBar/dom";

export default function (props: { content?: string; items?: NavItem[] }) {
  return (
    <section aria-label="文章目录" className="toc-mobile block lg:hidden">
      <MarkdownTocBar
        content={props.content}
        items={props.items}
        headingOffset={56}
        mobile={true}
      />
    </section>
  );
}
