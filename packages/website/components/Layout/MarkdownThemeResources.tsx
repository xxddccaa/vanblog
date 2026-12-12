import React from "react";
import {
  MARKDOWN_THEME_HOTFIX_URL,
  withMarkdownThemeAssetVersion,
} from "../../utils/markdownTheme";

const THEME_LINK_SELECTOR =
  "link[rel='stylesheet'][data-vanblog-theme-link='true']";
const HOTFIX_LINK_SELECTOR =
  "link[rel='stylesheet'][data-vanblog-theme-hotfix='true']";

export const MARKDOWN_THEME_PRECEDENCE = "vanblog-markdown-theme";
export const MARKDOWN_THEME_HOTFIX_PRECEDENCE = "vanblog-markdown-hotfix";

type MarkdownThemeResourceProps = {
  enabled?: boolean;
  lightThemeUrl?: string;
  darkThemeUrl?: string;
};

const getAbsoluteHref = (document: Document, href?: string) => {
  if (!href) return null;
  return new URL(href, document.baseURI).href;
};

const setStylesheetEnabled = (link: HTMLLinkElement, enabled: boolean) => {
  if (enabled) {
    if (link.disabled !== false) link.disabled = false;
    if (link.hasAttribute("disabled")) link.removeAttribute("disabled");
  } else {
    if (link.disabled !== true) link.disabled = true;
    if (!link.hasAttribute("disabled")) link.setAttribute("disabled", "");
  }
};

const ownerRegistries = new WeakMap<
  Document,
  Map<symbol, MarkdownThemeResourceProps>
>();

// Keep markdown stylesheets enabled across client route transitions whenever at least one active root or page owner requires them.
export const registerMarkdownThemeResourceState = (
  document: Document,
  props: MarkdownThemeResourceProps,
): (() => void) => {
  let registry = ownerRegistries.get(document);
  if (!registry) {
    registry = new Map<symbol, MarkdownThemeResourceProps>();
    ownerRegistries.set(document, registry);
  }
  const token = Symbol("markdown-theme-owner");
  registry.set(token, props);

  const syncEffectiveState = () => {
    const entries = Array.from(registry!.values());
    const activeEntry = [...entries].reverse().find((entry) => entry.enabled);
    syncMarkdownThemeResourceState(
      document,
      activeEntry ?? { enabled: false },
    );
  };

  syncEffectiveState();

  return () => {
    registry!.delete(token);
    if (registry!.size === 0) {
      ownerRegistries.delete(document);
    }
    syncEffectiveState();
  };
};

const enableOnlyMatchingStylesheet = (
  links: HTMLLinkElement[],
  expectedHref: string | null,
) => {
  let hasEnabledMatch = false;

  links.forEach((link) => {
    const isMatch =
      !hasEnabledMatch && expectedHref !== null && link.href === expectedHref;
    setStylesheetEnabled(link, isMatch);
    hasEnabledMatch ||= isMatch;
  });
};

export const syncMarkdownThemeResourceState = (
  document: Document,
  {
    enabled = false,
    lightThemeUrl,
    darkThemeUrl,
  }: MarkdownThemeResourceProps,
) => {
  const lightHref =
    enabled && lightThemeUrl
      ? getAbsoluteHref(
          document,
          withMarkdownThemeAssetVersion(lightThemeUrl),
        )
      : null;
  const darkHref =
    enabled && darkThemeUrl
      ? getAbsoluteHref(
          document,
          withMarkdownThemeAssetVersion(darkThemeUrl),
        )
      : null;
  const usesPlainTheme = [lightThemeUrl, darkThemeUrl].some((href) =>
    href?.includes("/vanblog-plain-")
  );
  const hotfixHref = enabled && !usesPlainTheme
    ? getAbsoluteHref(
        document,
        withMarkdownThemeAssetVersion(MARKDOWN_THEME_HOTFIX_URL),
      )
    : null;

  const themeLinks = Array.from(
    document.head.querySelectorAll<HTMLLinkElement>(THEME_LINK_SELECTOR),
  );
  enableOnlyMatchingStylesheet(
    themeLinks.filter((link) => link.dataset.themeFor === "light"),
    lightHref,
  );
  enableOnlyMatchingStylesheet(
    themeLinks.filter((link) => link.dataset.themeFor === "dark"),
    darkHref,
  );
  enableOnlyMatchingStylesheet(
    Array.from(
      document.head.querySelectorAll<HTMLLinkElement>(HOTFIX_LINK_SELECTOR),
    ),
    hotfixHref,
  );
};

export default function MarkdownThemeResources({
  enabled = false,
  lightThemeUrl,
  darkThemeUrl,
}: MarkdownThemeResourceProps) {
  if (!enabled) return null;

  return (
    <>
      {lightThemeUrl ? (
        <link
          rel="stylesheet"
          href={withMarkdownThemeAssetVersion(lightThemeUrl)}
          precedence={MARKDOWN_THEME_PRECEDENCE}
          data-theme-for="light"
          data-vanblog-theme-link="true"
        />
      ) : null}
      {darkThemeUrl ? (
        <link
          rel="stylesheet"
          href={withMarkdownThemeAssetVersion(darkThemeUrl)}
          precedence={MARKDOWN_THEME_PRECEDENCE}
          data-theme-for="dark"
          data-vanblog-theme-link="true"
        />
      ) : null}
      {[lightThemeUrl, darkThemeUrl].some((href) => href?.includes("/vanblog-plain-")) ? null : (
        <link
          rel="stylesheet"
          href={withMarkdownThemeAssetVersion(MARKDOWN_THEME_HOTFIX_URL)}
          precedence={MARKDOWN_THEME_HOTFIX_PRECEDENCE}
          data-vanblog-theme-hotfix="true"
        />
      )}
    </>
  );
}
