import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import { compileStyleConfig, DEFAULT_STYLE_CONFIG } from '@vanblog/style-engine';
import Providers from './providers';
import { getPublicMeta } from '../api/getAllData';
import '../styles/globals.css';
import '../styles/markdown-content.css';
import '../styles/side-bar.css';
import '../styles/var.css';
import '../styles/tip-card.css';
import '../styles/loader.css';
import '../styles/scrollbar.css';
import { getLayoutProps } from '../utils/getLayoutProps';
import {
  getThemeBootstrapScript,
  getThemeSnapshot,
  normalizeThemePreference,
} from '../utils/themeBoot';
import { buildPresetBootBundles } from '../utils/presetBootBundles';
import { buildSiteMetadata } from '../utils/seoMetadata';

export async function generateMetadata(): Promise<Metadata> {
  if ((await headers()).get('x-vanblog-preview') === 'theme') return {};
  const publicMeta = await getPublicMeta();
  return buildSiteMetadata(publicMeta);
}

export const dynamic = 'force-dynamic';

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const requestHeaders = await headers();
  const isPreview = requestHeaders.get('x-vanblog-preview') === 'theme';
  const layoutProps = isPreview ? null : getLayoutProps(await getPublicMeta());
  const compiledStyle = compileStyleConfig(layoutProps?.styleConfig ?? DEFAULT_STYLE_CONFIG, {
    defaultTheme: layoutProps?.defaultTheme,
  });
  const defaultTheme = compiledStyle.config.defaultMode;
  const nonce = requestHeaders.get('x-nonce') || '';
  const preferredTheme =
    isPreview || compiledStyle.config.visitorSwitch === 'locked'
      ? defaultTheme
      : normalizeThemePreference(requestHeaders.get('x-vanblog-theme'));
  const initialTheme = getThemeSnapshot({
    defaultTheme,
    lightBackground: compiledStyle.lightTokens.bg,
    darkBackground: compiledStyle.darkTokens.bg,
    preferredTheme,
  });

  return (
    <html
      lang="zh-Hans"
      suppressHydrationWarning
      className={initialTheme.className}
      data-theme={initialTheme.dataTheme}
      {...compiledStyle.rootDataAttributes}
      style={{ colorScheme: initialTheme.colorScheme }}
    >
      <head>
        <style
          id="vanblog-style-tokens"
          nonce={nonce}
          suppressHydrationWarning
          dangerouslySetInnerHTML={{ __html: compiledStyle.cssText }}
        />
        {!isPreview && <script
          nonce={nonce}
          dangerouslySetInnerHTML={{
            __html: getThemeBootstrapScript(defaultTheme, {
              lightBackground: compiledStyle.lightTokens.bg,
              darkBackground: compiledStyle.darkTokens.bg,
              visitorSwitch: compiledStyle.config.visitorSwitch,
              presetBootBundles:
                compiledStyle.config.visitorSwitch === 'presets'
                  ? buildPresetBootBundles()
                  : undefined,
            }),
          }}
        />}
      </head>
      <body
        suppressHydrationWarning
        className={initialTheme.bodyClassName}
        data-theme={initialTheme.bodyDataTheme}
      >
        <Providers nonce={nonce} siteStyleConfig={compiledStyle.config}>
          {children}
        </Providers>
      </body>
    </html>
  );
}
