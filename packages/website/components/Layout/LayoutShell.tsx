import React from "react";
import type { ArticleWidthMode, LayoutProps } from "../../utils/getLayoutProps";
import FontStyle from "../FontStyle";
import Footer from "../Footer";
import LayoutBody from "../LayoutBody";
import LayoutClientChrome from "./LayoutClientChrome";

const CONTAINER_MAX_WIDTH_MAP: Record<ArticleWidthMode, string> = {
  standard: "var(--vb-container-max, 76rem)",
  wide: "max(var(--vb-container-max, 76rem), 88rem)",
  ultraWide: "max(var(--vb-container-max, 76rem), 100rem)",
  full: "none",
};

export interface LayoutComponentProps {
  option: LayoutProps;
  title: string;
  sideBar: any;
  children: any;
  contentWidthMode?: LayoutProps["articleWidthMode"];
  preview?: boolean;
}

export default function LayoutShell(props: LayoutComponentProps) {
  return (
    <>
      <a
        href="#main-content"
        className="sr-only fixed left-4 top-4 z-[120] rounded-vb-sm border border-vb-border-strong bg-vb-surface px-3 py-2 text-sm text-vb-ink shadow-vb-md focus:not-sr-only"
      >
        跳到正文
      </a>
      <div className="min-h-screen flex flex-col">
        <LayoutClientChrome
          option={props.option}
          title={props.title}
          preview={props.preview}
        >
          <div
            className="mx-auto flex w-full flex-1 flex-col lg:px-6 md:py-4 py-2 px-2 md:px-4 text-vb-ink"
            style={{
              maxWidth:
                CONTAINER_MAX_WIDTH_MAP[props.contentWidthMode || "standard"],
            }}
          >
            <div className="flex-1">
              <LayoutBody
                sideBar={props.sideBar}
                contentWidthMode={props.contentWidthMode}
              >
                {props.children}
              </LayoutBody>
            </div>
            <Footer
              ipcHref={props.option.ipcHref}
              ipcNumber={props.option.ipcNumber}
              since={props.option.since}
              version={props.option.version}
              gaBeianLogoUrl={props.option.gaBeianLogoUrl}
              gaBeianNumber={props.option.gaBeianNumber}
              gaBeianUrl={props.option.gaBeianUrl}
              showRunningTime={props.option.showRunningTime}
            />
          </div>
        </LayoutClientChrome>
      </div>
      <FontStyle font={props.option.font} />
    </>
  );
}
