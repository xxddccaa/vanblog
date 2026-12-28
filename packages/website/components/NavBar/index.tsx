"use client";

import Link from "../Link";
import dynamic from "next/dynamic";
import Headroom from "headroom.js";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import type { StyleConfigV1 } from "@vanblog/style-engine";
import ThemeButton from "../ThemeButton";
import StylePresetSwitcher from "../StylePresetSwitcher";
import { MenuItem } from "../../api/getAllData";
import AdminButton from "../AdminButton";
import { ThemeContext } from "../../utils/themeContext";
import RssButton from "../RssButton";
import Item from "./item";
import { encodeQuerystring } from "../../utils/encode";
import { useNavPathname } from './useNavPathname';
import { useEffectiveStyleConfig } from "../../utils/styleContext";
import { isCategoryActive, normalizeDisplayMenus } from "./navState";
import {
  acquireKeyboardLayer,
  hasKeyboardLayer,
  isTopKeyboardLayer,
  KEYBOARD_LAYER_SEARCH,
  KEYBOARD_LAYER_WORK_PLAYGROUND,
} from "../../utils/keyboardLayers";

const SearchCard = dynamic(() => import("../SearchCard"), {
  ssr: false,
});

export default function (props: {
  preview?: boolean;
  logo: string;
  logoDark: string;
  categories: string[];
  setOpen: (open: boolean) => void;
  isOpen: boolean;
  siteName: string;
  menus: MenuItem[];
  showSubMenu: "true" | "false";
  showAdminButton: "true" | "false";
  showFriends: "true" | "false";
  showRSS: "true" | "false";
  headerLeftContent: "siteName" | "siteLogo";
  defaultTheme: "dark" | "light";
  subMenuOffset: number;
  openArticleLinksInNewWindow: boolean;
  styleConfig?: StyleConfigV1;
}) {
  const [showSearch, setShowSearch] = useState(false);
  const headroomRef = useRef<Headroom | null>(null);
  const navRef = useRef<HTMLDivElement>(null);
  const { theme } = useContext(ThemeContext);
  const pathname = useNavPathname();
  const effectiveStyle = useEffectiveStyleConfig(props.styleConfig);

  const displayMenus = useMemo(
    () => normalizeDisplayMenus(props.menus, pathname),
    [props.menus, pathname],
  );

  const picUrl = useMemo(() => {
    if (theme.includes("dark") && props.logoDark && props.logoDark != "") {
      return props.logoDark;
    }
    return props.logo;
  }, [theme, props]);
  useEffect(() => {
    const el = navRef.current;
    if (!el) {
      return;
    }

    const headroom = new Headroom(el);
    headroom.init();
    headroomRef.current = headroom;

    return () => {
      headroom.destroy();
      if (headroomRef.current === headroom) {
        headroomRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!showSearch) {
      return;
    }
    return acquireKeyboardLayer(KEYBOARD_LAYER_SEARCH);
  }, [showSearch]);

  useEffect(() => {
    if (props.preview) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "k") {
        ev.preventDefault();
        if (hasKeyboardLayer(KEYBOARD_LAYER_WORK_PLAYGROUND)) {
          return;
        }
        setShowSearch(true);
      }
      if (
        ev.key === "Escape" &&
        !ev.defaultPrevented &&
        isTopKeyboardLayer(KEYBOARD_LAYER_SEARCH)
      ) {
        ev.preventDefault();
        setShowSearch(false);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [props.preview]);

  const navbarStyle = effectiveStyle.layout.navbar;
  const visitorSwitch =
    props.styleConfig?.visitorSwitch || effectiveStyle.visitorSwitch || "light-dark";

  return (
    <>
      {showSearch ? (
        <SearchCard
          openArticleLinksInNewWindow={props.openArticleLinksInNewWindow}
          visible={showSearch}
          setVisible={setShowSearch}
        ></SearchCard>
      ) : null}
      <div
        id="nav"
        ref={navRef}
        data-vb-navbar-style={navbarStyle}
        className="vb-surface-nav sticky top-0 nav-shadow dark:nav-shadow-dark"
        style={{ zIndex: 90 }}
      >
        {/* Top bar */}
        <div
          className="mx-auto flex w-full items-center px-3 md:px-6"
          style={{ height: 56, maxWidth: "var(--vb-container-max, 76rem)" }}
        >
          <div className="mr-3 flex shrink-0 items-center md:mr-4">
            <button
              type="button"
              aria-label={props.isOpen ? '收起导航' : '展开导航'}
              aria-expanded={props.isOpen}
              className="-ml-2 grid size-10 place-items-center rounded-vb-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-vb-accent lg:hidden"
              onClick={() => {
                if (!props.isOpen) {
                  headroomRef.current?.pin();
                }
                props.setOpen(!props.isOpen);
              }}
            >
              <span>
                <svg
                  viewBox="0 0 1024 1024"
                  version="1.1"
                  xmlns="http://www.w3.org/2000/svg"
                  p-id="1340"
                  width="24"
                  height="24"
                  className="text-vb-ink-secondary hover:text-vb-ink fill-current"
                >
                  <path
                    d="M904 160H120c-4.4 0-8 3.6-8 8v64c0 4.4 3.6 8 8 8h784c4.4 0 8-3.6 8-8v-64c0-4.4-3.6-8-8-8zM904 784H120c-4.4 0-8 3.6-8 8v64c0 4.4 3.6 8 8 8h784c4.4 0 8-3.6 8-8v-64c0-4.4-3.6-8-8-8zM904 472H120c-4.4 0-8 3.6-8 8v64c0 4.4 3.6 8 8 8h784c4.4 0 8-3.6 8-8v-64c0-4.4-3.6-8-8-8z"
                    p-id="1341"
                  ></path>
                </svg>
              </span>
            </button>
            {props.headerLeftContent == "siteLogo" && (
              <div className="hidden lg:block transform translate-x-2">
                <img
                  alt="site logo"
                  src={picUrl}
                  width={52}
                  height={52}
                  className=""
                />
              </div>
            )}
          </div>
          {props.headerLeftContent == "siteName" && (
            <Link href="/" className="hidden lg:block">
              <div className="text-vb-ink font-vb-heading cursor-pointer select-none whitespace-nowrap tracking-tight text-xl font-semibold mr-6">
                {props.siteName}
              </div>
            </Link>
          )}
          {/* Nav content & actions */}
          <div className="flex justify-between items-center h-full flex-grow min-w-0 nav-content">
            <div className="cursor-pointer lg:hidden flex-1 min-w-0 text-center flex items-center justify-center select-none font-medium text-vb-ink px-2">
              <Link href="/" className="truncate max-w-full">
                <div className="truncate">{props.siteName}</div>
              </Link>
            </div>
            <ul className="list-none m-0 p-0 lg:flex whitespace-nowrap h-full items-center text-[16px] text-vb-ink-secondary hidden">
              {displayMenus.map((m) => {
                return <Item key={m.id} item={m} />;
              })}
            </ul>
            <div className="flex shrink-0 items-center gap-0.5 nav-action md:gap-1">
              <button
                type="button"
                onClick={() => {
                  setShowSearch(true);
                }}
                title="搜索"
                aria-label="搜索"
                className="group flex cursor-pointer select-none items-center justify-center rounded-vb-sm border-0 bg-transparent px-1.5 py-1 transition-colors hover:bg-vb-surface-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-vb-accent"
              >
                <span className="flex items-center text-vb-ink-secondary transition-colors group-hover:text-vb-ink">
                  <svg
                    viewBox="0 0 1024 1024"
                    version="1.1"
                    xmlns="http://www.w3.org/2000/svg"
                    p-id="2305"
                    width="20"
                    height="20"
                    fill="currentColor"
                  >
                    <path
                      d="M789.804097 737.772047 742.865042 784.699846 898.765741 940.600545 945.704796 893.672746Z"
                      p-id="2306"
                    ></path>
                    <path
                      d="M456.92259 82.893942c-209.311143 0-379.582131 170.282245-379.582131 379.582131s170.270988 379.570875 379.582131 379.570875c209.287607 0 379.558595-170.270988 379.558595-379.570875S666.210197 82.893942 456.92259 82.893942zM770.128989 462.477097c0 172.721807-140.508127 313.229934-313.206398 313.229934-172.720783 0-313.229934-140.508127-313.229934-313.229934s140.508127-313.229934 313.229934-313.229934C629.620861 149.247162 770.128989 289.75529 770.128989 462.477097z"
                      p-id="2307"
                    ></path>
                  </svg>
                </span>
              </button>
              <StylePresetSwitcher
                siteStyleConfig={props.styleConfig}
                defaultTheme={props.defaultTheme}
              />
              <ThemeButton
                defaultTheme={props.defaultTheme}
                visitorSwitch={visitorSwitch}
              />
              {props.showRSS == "true" && (
                <RssButton showAdminButton={props.showAdminButton == "true"} />
              )}
              {props.showAdminButton == "true" && <AdminButton />}
            </div>
          </div>
        </div>
        {Boolean(props.categories.length) && props.showSubMenu == "true" && (
          <div
            className="mx-auto min-h-9 w-full items-center hidden lg:flex py-1.5 px-3 md:px-6"
            style={{ maxWidth: "var(--vb-container-max, 76rem)" }}
          >
            <div
              className="shrink-0"
              style={{ width: Math.max(0, 36 + props.subMenuOffset) }}
            ></div>
            <ul className="list-none m-0 p-0 flex flex-wrap items-center gap-1.5 text-xs text-vb-ink-secondary">
              {props.categories.map((catelog) => {
                const activeCategory = isCategoryActive(catelog, pathname);
                return (
                  <li key={catelog}>
                    <Link
                      href={`/category/${encodeQuerystring(catelog)}`}
                      aria-current={activeCategory ? "page" : undefined}
                      className={`inline-flex items-center rounded-vb-pill px-3 py-1 font-medium transition-colors duration-150 ${
                        activeCategory
                          ? "bg-vb-accent-soft text-vb-accent font-semibold"
                          : "text-vb-ink-secondary hover:text-vb-ink hover:bg-vb-surface-muted"
                      }`}
                    >
                      {catelog}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
    </>
  );
}
