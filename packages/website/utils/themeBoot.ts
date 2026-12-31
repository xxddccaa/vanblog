export type ThemePreference = "light" | "dark";
export type DocumentTheme = "light" | "dark";

const LIGHT_BACKGROUND = "#f4f8fb";
const DARK_BACKGROUND = "#0c1928";

export const normalizeThemePreference = (
  theme?: string | null,
): ThemePreference | null => {
  if (theme === "light" || theme === "dark") {
    return theme;
  }

  if (theme === "auto") {
    return "dark";
  }

  return null;
};

export const getThemePreferenceFromCookie = (cookieHeader?: string | null) => {
  if (!cookieHeader) {
    return null;
  }

  for (const rawPart of cookieHeader.split(";")) {
    const part = rawPart.trim();
    if (!part) {
      continue;
    }

    const [name, ...valueParts] = part.split("=");
    if ((name || "").trim() !== "theme") {
      continue;
    }

    return normalizeThemePreference(valueParts.join("="));
  }

  return null;
};

export const resolveDocumentTheme = ({
  defaultTheme = "dark",
  preferredTheme,
}: {
  defaultTheme?: ThemePreference;
  preferredTheme?: string | null;
} = {}): DocumentTheme => {
  const selectedTheme =
    normalizeThemePreference(preferredTheme) ||
    normalizeThemePreference(defaultTheme) ||
    "dark";

  return selectedTheme;
};

export const getThemeSnapshot = ({
  defaultTheme = "dark",
  preferredTheme,
  lightBackground = LIGHT_BACKGROUND,
  darkBackground = DARK_BACKGROUND,
}: {
  defaultTheme?: ThemePreference;
  preferredTheme?: string | null;
  lightBackground?: string;
  darkBackground?: string;
} = {}) => {
  const theme = resolveDocumentTheme({
    defaultTheme,
    preferredTheme,
  });

  return {
    theme,
    className: theme,
    dataTheme: theme,
    backgroundColor: theme === "dark" ? darkBackground : lightBackground,
    colorScheme: theme,
    bodyClassName: theme,
    bodyDataTheme: theme,
  };
};

export interface PresetBootBundle {
  presetId?: string;
  cssText: string;
  attrs: Record<string, string>;
  lightBg: string;
  darkBg: string;
  defaultMode: ThemePreference;
}

export const getThemeBootstrapScript = (
  defaultTheme: ThemePreference = "dark",
  options?: {
    lightBackground?: string;
    darkBackground?: string;
    visitorSwitch?: "light-dark" | "presets" | "locked";
    presetBootBundles?: Record<string, PresetBootBundle>;
  },
) => {
  const lightBackground = options?.lightBackground || LIGHT_BACKGROUND;
  const darkBackground = options?.darkBackground || DARK_BACKGROUND;
  const visitorSwitch = options?.visitorSwitch || "light-dark";
  const serializedBundles = options?.presetBootBundles
    ? JSON.stringify(options.presetBootBundles).replace(/</g, "\\u003c")
    : "null";

  return `(function(){try{var DEFAULT_THEME=${JSON.stringify(defaultTheme)};var VISITOR_SWITCH=${JSON.stringify(visitorSwitch)};var LIGHT_BG=${JSON.stringify(lightBackground)};var DARK_BG=${JSON.stringify(darkBackground)};var PRESET_BUNDLES=${serializedBundles};if(VISITOR_SWITCH==="presets"){var savedPreset=null;try{savedPreset=window.localStorage.getItem("vb_visitor_preset");}catch(error){savedPreset=null;}var bundle=null;if(savedPreset){if(PRESET_BUNDLES&&Object.prototype.hasOwnProperty.call(PRESET_BUNDLES,savedPreset)){bundle=PRESET_BUNDLES[savedPreset];}else{try{var cachedRaw=window.localStorage.getItem("vb_visitor_preset_bundle_v1");if(cachedRaw){var parsed=JSON.parse(cachedRaw);if(parsed&&parsed.presetId===savedPreset&&typeof parsed.cssText==="string"){bundle=parsed;}}}catch(error){bundle=null;}}}if(bundle){try{var styleEl=document.getElementById("vanblog-style-tokens");if(!styleEl){styleEl=document.createElement("style");styleEl.id="vanblog-style-tokens";(document.head||document.documentElement).appendChild(styleEl);}styleEl.textContent=bundle.cssText;var docRoot=document.documentElement;if(docRoot&&bundle.attrs&&typeof bundle.attrs==="object"&&!Array.isArray(bundle.attrs)){var attrKeys=Object.keys(bundle.attrs);for(var i=0;i<attrKeys.length;i++){if(attrKeys[i].indexOf("data-vb-")===0&&typeof bundle.attrs[attrKeys[i]]==="string"){docRoot.setAttribute(attrKeys[i],bundle.attrs[attrKeys[i]]);}}}if(typeof bundle.lightBg==="string"&&bundle.lightBg){LIGHT_BG=bundle.lightBg;}if(typeof bundle.darkBg==="string"&&bundle.darkBg){DARK_BG=bundle.darkBg;}if(bundle.defaultMode==="light"||bundle.defaultMode==="dark"){DEFAULT_THEME=bundle.defaultMode;}}catch(error){}}}var normalizeTheme=function(theme){if(theme==="light"||theme==="dark"){return theme;}if(theme==="auto"){return "dark";}return null;};var readCookieTheme=function(){var match=document.cookie.match(/(?:^|; )theme=([^;]+)/);return match?normalizeTheme(match[1]):null;};var readStoredTheme=function(){try{return normalizeTheme(window.localStorage.getItem("theme"));}catch(error){return null;}};var writeTheme=function(theme){try{window.localStorage.setItem("theme",theme);}catch(error){}document.cookie="theme="+theme+"; path=/; max-age=31536000; samesite=lax";};var applyTheme=function(resolvedTheme){var root=document.documentElement;var isDark=resolvedTheme==="dark";var pageBg=isDark?DARK_BG:LIGHT_BG;var bgImageVar=isDark?"--bg-image-dark":"--bg-image";var bgImage=root.style.getPropertyValue(bgImageVar)||getComputedStyle(root).getPropertyValue(bgImageVar)||"none";var hasBgImage=bgImage&&bgImage!=="none"&&bgImage!=='url("")';root.classList.remove("light","dark");root.classList.add(resolvedTheme);root.dataset.theme=resolvedTheme;root.style.backgroundColor=pageBg;root.style.colorScheme=resolvedTheme;var body=document.body;if(body){body.dataset.theme=resolvedTheme;body.classList.remove("light","dark");body.classList.add(resolvedTheme);body.style.backgroundColor=hasBgImage?"transparent":pageBg;}};var resolvedTheme=VISITOR_SWITCH==="locked"?(normalizeTheme(DEFAULT_THEME)||"dark"):(readStoredTheme()||readCookieTheme()||normalizeTheme(DEFAULT_THEME)||"dark");applyTheme(resolvedTheme);if(VISITOR_SWITCH!=="locked"){writeTheme(resolvedTheme);}if(!document.body){document.addEventListener("DOMContentLoaded",function(){applyTheme(resolvedTheme);},{once:true});}}catch(error){}})();`;
};
