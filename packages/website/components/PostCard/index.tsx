"use client";

import React from "react";
import Link from "next/link";
import { useMemo, useState } from "react";
import AlertCard from "../AlertCard";
import CopyRight from "../CopyRight";
import Reward from "../Reward";
import TopPinIcon from "../TopPinIcon";
import UnLockCard from "../UnLockCard";
import Comments from "../Comments";
import { PostBottom } from "./bottom";
import PostFragments from "./fragments";
import { SubTitle, Title } from "./title";
import { getTarget } from "../Link/tools";
import TocMobile from "../TocMobile";
import { hasToc } from "../../utils/hasToc";
import Markdown from "../Markdown";
import { encodeQuerystring } from "../../utils/encode";
import { getOverviewPreview } from "./getOverviewPreview";
import { buildPostCommentTarget } from "../../api/comments";

export default function (props: {
  id: number | string;
  /** Numeric article id; comment threads are always keyed by it. */
  articleId?: number;
  title: string;
  updatedAt: Date;
  createdAt: Date;
  catelog: string;
  categories?: string[];
  content: string;
  setContent?: (content: string) => void;
  type: "overview" | "article" | "about";
  pay?: string[];
  payDark?: string[];
  author?: string;
  tags?: string[];
  enableComment: "true" | "false";
  top: number;
  private: boolean;
  showDonateInAbout?: boolean;
  hideDonate?: boolean;
  hideCopyRight?: boolean;
  openArticleLinksInNewWindow: boolean;
  copyrightAggreement: string;
  customCopyRight: string | null;
  showExpirationReminder: boolean;
  showEditButton: boolean;
  codeMaxLines?: number;
}) {
  const [lock, setLock] = useState(props.type != "overview" && props.private);
  const { content } = props;
  const setContent = props.setContent || (() => {});
  const showDonate = useMemo(() => {
    if (lock) {
      return false;
    }
    if (props.hideDonate) {
      return false;
    }
    if (!props.pay || props.pay.length <= 0) {
      return false;
    }
    if (props.type == "article") {
      return true;
    }
    if (props.type == "about" && props.showDonateInAbout) {
      return true;
    }
    return false;
  }, [props, lock]);

  const calContent = useMemo(() => {
    if (props.type == "overview") {
      if (props.private) {
        return "该文章已加密，点击 `阅读全文` 并输入密码后方可查看。";
      }
      return getOverviewPreview(content);
    } else {
      return content.replace("<!-- more -->", "");
    }
  }, [props, lock, content]);

  const showToc = useMemo(() => {
    if (!hasToc(props.content)) return false;
    if (props.type == "article") return true;
    return false;
  }, [props.type, props.content]);

  return (
    <div className="post-card-wrapper">
      <div
        style={{ position: "relative" }}
        id="post-card"
        className="overflow-hidden post-card vb-surface-card card-shadow py-4 px-1 sm:px-3 md:py-6 md:px-5 dark:nav-shadow-dark"
      >
        {props.top != 0 && <TopPinIcon></TopPinIcon>}
        <Title
          type={props.type}
          id={props.id}
          title={props.title}
          openArticleLinksInNewWindow={props.openArticleLinksInNewWindow}
          showEditButton={props.showEditButton}
        />

        <SubTitle
          openArticleLinksInNewWindow={props.openArticleLinksInNewWindow}
          type={props.type}
          id={props.id}
          updatedAt={props.updatedAt}
          createdAt={props.createdAt}
          catelog={props.catelog}
          categories={props.categories}
          enableComment={props.enableComment}
        />
        
        {props.type === "article" && props.tags && props.tags.length > 0 && (
          <div className="flex justify-center mt-3 mb-2">
            <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-2">
              {props.tags.map((tag) => (
                <Link
                  key={`article-tag-${tag}`}
                  href={`/tag/${encodeQuerystring(tag)}`}
                  target={getTarget(props.openArticleLinksInNewWindow)}
                >
                  <span className="inline-block cursor-pointer rounded-vb-pill bg-vb-accent-soft px-2.5 py-0.5 text-xs font-medium text-vb-accent transition-colors duration-200 hover:bg-vb-accent hover:text-vb-accent-ink">
                    {tag}
                  </span>
                </Link>
              ))}
            </div>
          </div>
        )}

        <div className="text-sm md:text-base text-vb-ink-secondary mt-4 mx-2">
          {props.type == "article" && (
            <AlertCard
              showExpirationReminder={props.showExpirationReminder}
              updatedAt={props.updatedAt}
              createdAt={props.createdAt}
            ></AlertCard>
          )}
          {lock ? (
            <UnLockCard
              setLock={setLock}
              setContent={setContent}
              id={props.id}
            />
          ) : (
            <>
              {showToc && <TocMobile content={calContent} />}
              {props.type === "overview" ? (
                <p className="leading-7 text-vb-ink-secondary whitespace-pre-line break-words">
                  {calContent}
                </p>
              ) : (
                <Markdown content={calContent} codeMaxLines={props.codeMaxLines}></Markdown>
              )}
            </>
          )}
        </div>

        {props.type == "overview" && (
          <div className="w-full flex justify-center mt-4 ">
            <Link
              href={`/post/${props.id}`}
              target={getTarget(props.openArticleLinksInNewWindow)}
            >
              <div className="rounded-vb-sm border border-vb-accent px-3 py-1 text-sm md:text-base font-medium text-vb-accent transition-all hover:bg-vb-accent hover:text-vb-accent-ink">
                阅读全文
              </div>
            </Link>
          </div>
        )}
        {showDonate && props.pay && (
          <Reward
            aliPay={(props?.pay as any)[0]}
            weChatPay={(props?.pay as any)[1]}
            aliPayDark={(props?.payDark || ["", ""])[0]}
            weChatPayDark={(props?.payDark || ["", ""])[1]}
            author={props.author as any}
            id={props.id}
          ></Reward>
        )}
        {props.type == "article" && !lock && !props?.hideCopyRight && (
          <CopyRight
            customCopyRight={props.customCopyRight}
            author={props.author as any}
            id={props.id}
            showDonate={showDonate}
            copyrightAggreement={props.copyrightAggreement}
          ></CopyRight>
        )}

        <PostBottom
          id={props.id}
          type={props.type}
          lock={lock}
          tags={props.tags}
          openArticleLinksInNewWindow={props.openArticleLinksInNewWindow}
        />
        {props.type == "article" && !lock && (
          <PostFragments
            id={props.id}
            openArticleLinksInNewWindow={props.openArticleLinksInNewWindow}
          />
        )}
        <div
          style={{
            height: props.type == "about" && !showDonate ? "16px" : "0",
          }}
        ></div>
      </div>
      {props.type != "overview" && (
        <Comments
          enable={props.type === "article" && props.private ? "false" : props.enableComment}
          target={props.type === "about" ? "page:about" : buildPostCommentTarget(props.articleId ?? props.id)}
        />
      )}
    </div>
  );
}
