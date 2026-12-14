import React from "react";
import type { ArticleWidthMode } from "../../utils/getLayoutProps";

const MAIN_WIDTH_CLASS_MAP: Record<ArticleWidthMode, string> = {
  standard: "md:max-w-3xl xl:max-w-4xl",
  wide: "md:max-w-4xl xl:max-w-5xl",
  ultraWide: "md:max-w-4xl xl:max-w-6xl",
  full: "max-w-none",
};

export default function (props: {
  children: any;
  sideBar: any;
  contentWidthMode?: ArticleWidthMode;
}) {
  const hasSidebar = Boolean(props.sideBar);
  const mainWidthClass = MAIN_WIDTH_CLASS_MAP[props.contentWidthMode || "standard"];
  const widthModeClass = `vanblog-width-mode-${props.contentWidthMode || "standard"}`;
  const sidebarClass = hasSidebar ? "vanblog-main-has-sidebar" : "vanblog-main-no-sidebar";

  return (
    <>
      <div className="mx-auto flex justify-center gap-[var(--vb-space-section)]">
        <main
          id="main-content"
          className={`min-w-0 flex-shrink flex-grow w-full vanblog-main ${mainWidthClass} ${widthModeClass} ${sidebarClass}`}
        >
          {props.children}
        </main>
        <aside
          className={`hidden shrink-0 vanblog-sider ${hasSidebar ? "lg:block w-60" : ""}`}
        >
          {props.sideBar}
        </aside>
      </div>
    </>
  );
}
