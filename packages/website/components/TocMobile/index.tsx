import React from "react";
import MarkdownTocBar from "../MarkdownTocBar";
import type { NavItem } from "../MarkdownTocBar/dom";

export default function (props: { content?: string; items?: NavItem[] }) {
  return (
    <div className="block lg:hidden toc-mobile">
      <MarkdownTocBar
        content={props.content}
        items={props.items}
        headingOffset={56}
        mobile={true}
      />
    </div>
  );
}
