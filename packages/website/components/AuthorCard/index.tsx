"use client";

import React from "react";
import Link from "../Link";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import Headroom from "headroom.js";
import { SocialItem } from "../../api/getAllData";
import { getSiteStats, SiteStatsData } from "../../api/getSiteStats";
import SocialCard from "../SocialCard";
import { ThemeContext } from "../../utils/themeContext";
import ImageBox from "../ImageBox";
export interface AuthorCardProps {
  author: string;
  desc: string;
  logo: string;
  logoDark: string;
  postNum?: number;
  catelogNum?: number;
  tagNum?: number;
  enableComment?: "true" | "false";
  socials: SocialItem[];
  showSubMenu: "true" | "false";
  showRSS: "true" | "false";
}

export default function (props: {
  option: AuthorCardProps;
  staticStats?: SiteStatsData;
  onPostCount?: (count: number) => void;
}) {
  const cardRef = useRef<HTMLDivElement>(null);
  const { theme } = useContext(ThemeContext);
  const [siteStats, setSiteStats] = useState<SiteStatsData | null>(
    props.staticStats || null,
  );

  const logoUrl = useMemo(() => {
    if (
      theme.includes("dark") &&
      props.option.logoDark &&
      props.option.logoDark != ""
    ) {
      return props.option.logoDark;
    }
    return props.option.logo;
  }, [theme, props]);
  useEffect(() => {
    const el = cardRef.current;
    if (el) {
      const headroom = new Headroom(el, {
        classes: {
          initial: `side-bar${props.option.showSubMenu == "true" ? "" : " no-submenu"
            }`,
          pinned: "side-bar-pinned",
          unpinned: "side-bar-unpinned",
          top: "side-bar-top",
          notTop: "side-bar-not-top",
        },
      });
      headroom.init();
      return () => headroom.destroy();
    }
  }, [props.option.showSubMenu]);

  useEffect(() => {
    if (props.staticStats) {
      setSiteStats(props.staticStats);
      return;
    }

    let active = true;

    void getSiteStats()
      .then((stats) => {
        if (active) {
          setSiteStats(stats);
          props.onPostCount?.(stats.postNum);
        }
      })
      .catch(() => {
        if (
          active &&
          typeof props.option.postNum === "number" &&
          typeof props.option.catelogNum === "number" &&
          typeof props.option.tagNum === "number"
        ) {
          setSiteStats({
            postNum: props.option.postNum,
            categoryNum: props.option.catelogNum,
            tagNum: props.option.tagNum,
            totalWordCount: 0,
          });
        }
      });

    return () => {
      active = false;
    };
  }, [
    props.option.catelogNum,
    props.option.postNum,
    props.option.tagNum,
    props.staticStats,
    props.onPostCount,
  ]);

  const postNum = siteStats?.postNum ?? "--";
  const categoryNum = siteStats?.categoryNum ?? "--";
  const tagNum = siteStats?.tagNum ?? "--";

  return (
    <div ref={cardRef} id="author-card" className="sticky ">
      <div className="flex w-full flex-col items-center vb-surface-card py-6 card-shadow">
        <div className="flex w-full flex-col items-center px-5 text-center [overflow-wrap:anywhere]">
          <ImageBox
            alt="author logo"
            className="rounded-full dark:filter-dark"
            src={logoUrl}
            width={80}
            height={80}
            lazyLoad={false}
          />

          <div className="mb-1 mt-4 text-base font-semibold font-vb-heading text-vb-ink">
            {props.option.author}
          </div>
          <div className="text-[13px] leading-relaxed text-vb-ink-muted">
            {props.option.desc}
          </div>
          <div className="mt-5 grid w-full grid-cols-3 gap-1 whitespace-nowrap">
            <Link href="/timeline">
              <div className="group flex flex-col justify-center items-center text-vb-ink-secondary text-sm px-2">
                <div className="group-hover:text-vb-accent font-bold">
                  {postNum}
                </div>
                <div className="text-vb-ink-muted group-hover:text-vb-ink">
                  日志
                </div>
              </div>
            </Link>
            <Link href="/category">
              <div className="group flex flex-col justify-center items-center text-vb-ink-secondary text-sm px-2">
                <div className="group-hover:text-vb-accent font-bold">
                  {categoryNum}
                </div>
                <div className="text-vb-ink-muted group-hover:text-vb-ink">
                  分类
                </div>
              </div>
            </Link>
            <Link href="/tag">
              <div className="group flex flex-col justify-center items-center text-vb-ink-secondary text-sm px-2">
                <div className="group-hover:text-vb-accent font-bold">
                  {tagNum}
                </div>
                <div className="text-vb-ink-muted group-hover:text-vb-ink">
                  标签
                </div>
              </div>
            </Link>
          </div>
        </div>

        <div className="mt-4 w-full">
          <SocialCard socials={props.option.socials}></SocialCard>
        </div>
      </div>
    </div>
  );
}
