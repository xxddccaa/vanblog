"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import BackToTopBtn from "../BackToTop";
import NavBar from "../NavBar";
import BaiduAnalysis from "../BaiduAnalysis";
import GaAnalysis from "../gaAnalysis";
import type { LayoutProps } from "../../utils/getLayoutProps";
import { RealThemeType, ThemeContext } from "../../utils/themeContext";
import { getTheme } from "../../utils/theme";
import CustomLayout from "../CustomLayout";
import { Toaster } from "react-hot-toast";
import { checkLoginAsync } from "../../utils/auth";
import { resetBodyScrollLocks } from "../../utils/bodyScrollLock";

const NavBarMobile = dynamic(() => import("../NavBarMobile"), {
  ssr: false,
});
const MusicPlayer = dynamic(() => import("../MusicPlayer"), {
  ssr: false,
});

const MANAGED_ICON_LINK = "link[rel='icon'][data-vanblog-managed='true']";
const SESSION_GREETING_KEY = "saidHello";

const upsertHeadLink = (
  selector: string,
  rel: string,
  href: string,
  extraAttributes: Record<string, string> = {},
) => {
  let element = document.head.querySelector(selector) as HTMLLinkElement | null;
  if (!element) {
    element = document.createElement("link");
    element.setAttribute("rel", rel);
    element.setAttribute("data-vanblog-managed", "true");
    document.head.appendChild(element);
  }
  element.setAttribute("href", href);
  Object.entries(extraAttributes).forEach(([key, value]) => {
    element?.setAttribute(key, value);
  });
};

// Use sessionStorage instead of localStorage + window.onbeforeunload so pages stay bfcache-eligible.
const markSessionGreeting = (): boolean => {
  try {
    if (window.sessionStorage.getItem(SESSION_GREETING_KEY)) {
      return false;
    }
    window.sessionStorage.setItem(SESSION_GREETING_KEY, "true");
    return true;
  } catch (error) {
    void error;
    return false;
  }
};

export interface LayoutClientChromeProps {
  option: LayoutProps;
  title: string;
  preview?: boolean;
  children: React.ReactNode;
}

export default function LayoutClientChrome(props: LayoutClientChromeProps) {
  const [isOpen, setIsOpen] = useState(false);
  const hasInitRef = useRef(false);
  const [theme, setTheme] = useState<RealThemeType>(
    getTheme(props.option.defaultTheme),
  );
  const themeContextValue = useMemo(
    () => ({
      setTheme,
      theme,
    }),
    [theme],
  );

  useEffect(() => {
    if (props.preview) {
      setTheme(props.option.defaultTheme);
    }
  }, [props.option.defaultTheme, props.preview]);

  useEffect(() => {
    if (props.preview) {
      return;
    }

    const checkPrivateSite = async () => {
      if (props.option.privateSite === "true") {
        const isLoggedIn = await checkLoginAsync();
        if (!isLoggedIn) {
          const currentUrl = window.location.href;
          const loginUrl = "/admin/user/login";

          if (!currentUrl.includes("/admin/user/login")) {
            window.location.href = loginUrl;
          }
        }
      }
    };

    void checkPrivateSite();
  }, [props.option.privateSite, props.preview]);

  useEffect(() => {
    if (props.preview || hasInitRef.current) {
      return;
    }
    hasInitRef.current = true;
    if (markSessionGreeting()) {
      console.log("VanBlog", props?.option?.version || "unknown");
    }
  }, [props.preview, props.option?.version]);

  useEffect(() => {
    if (props.preview) {
      return;
    }
    return () => {
      resetBodyScrollLocks("auto");
    };
  }, [props.preview]);

  useEffect(() => {
    // Preserve App Router generateMetadata titles that already carry the site suffix.
    const nextTitle = String(props.title || "").trim();
    const currentTitle = String(document.title || "").trim();
    if (
      nextTitle &&
      (props.preview ||
        !currentTitle ||
        (currentTitle !== nextTitle && !currentTitle.startsWith(`${nextTitle} - `)))
    ) {
      const siteName = String(props.option.siteName || "").trim();
      document.title =
        siteName && nextTitle !== siteName && !nextTitle.endsWith(` - ${siteName}`)
          ? `${nextTitle} - ${siteName}`
          : nextTitle;
    }

    // SEO metadata (robots, description) is owned solely by App Router generateMetadata.
    upsertHeadLink(
      MANAGED_ICON_LINK,
      "icon",
      props.option.favicon || "/logo.svg",
    );

    const root = document.documentElement;
    root.style.setProperty(
      "--bg-image",
      props.option.backgroundImage
        ? `url("${props.option.backgroundImage}")`
        : "none",
    );
    root.style.setProperty(
      "--bg-image-dark",
      props.option.backgroundImageDark || props.option.backgroundImage
        ? `url("${props.option.backgroundImageDark || props.option.backgroundImage}")`
        : "none",
    );
  }, [
    props.option.backgroundImage,
    props.option.backgroundImageDark,
    props.option.favicon,
    props.title,
  ]);

  return (
    <>
      <BackToTopBtn />
      {!props.preview && props.option.musicEnabled === true && <MusicPlayer />}
      {props.option.baiduAnalysisID != "" &&
        process.env.NODE_ENV != "development" && (
          <BaiduAnalysis id={props.option.baiduAnalysisID} />
        )}

      {props.option.gaAnalysisID != "" &&
        process.env.NODE_ENV != "development" && (
          <GaAnalysis id={props.option.gaAnalysisID} />
        )}
      <ThemeContext.Provider value={themeContextValue}>
        <Toaster />
        <NavBar
          preview={props.preview}
          openArticleLinksInNewWindow={
            props.option.openArticleLinksInNewWindow == "true"
          }
          showRSS={props.option.showRSS}
          defaultTheme={props.option.defaultTheme}
          styleConfig={props.option.styleConfig}
          showSubMenu={props.option.showSubMenu}
          headerLeftContent={props.option.headerLeftContent}
          subMenuOffset={props.option.subMenuOffset}
          showAdminButton={props.option.showAdminButton}
          menus={props.option.menus}
          siteName={props.option.siteName}
          logo={props.option.logo}
          categories={props.option.categories}
          isOpen={isOpen}
          setOpen={setIsOpen}
          logoDark={props.option.logoDark}
          showFriends={props.option.showFriends}
        />
        <NavBarMobile
          isOpen={isOpen}
          setIsOpen={setIsOpen}
          showAdminButton={props.option.showAdminButton}
          showFriends={props.option.showFriends}
          menus={props.option.menus}
        />
        {props.children}
      </ThemeContext.Provider>
      {!props.preview && props.option.enableCustomizing == "true" && (
        <CustomLayout
          customCss={props.option.customCss}
          customHtml={props.option.customHtml}
          customScript={props.option.customScript}
          customHead={props.option.customHead}
        />
      )}
    </>
  );
}
