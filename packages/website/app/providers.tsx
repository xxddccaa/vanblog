'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { GlobalContext, GlobalState } from '../utils/globalContext';
import { getPageview, recordPageview } from '../api/pageview';
import { createReloadViewer } from '../utils/pageviewLifecycle';
import { CspNonceContext } from '../utils/cspNonceContext';
import { registerMarkdownThemeResourceState } from '../components/Layout/MarkdownThemeResources';

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

export default function Providers({
  children,
  nonce,
  markdownTheme,
}: {
  children: React.ReactNode;
  nonce: string;
  markdownTheme?: {
    lightThemeUrl?: string;
    darkThemeUrl?: string;
  };
}) {
  const pathname = usePathname();
  const { current } = useRef({ hasInit: false });
  const [globalState, setGlobalState] = useState<GlobalState>({
    viewer: 0,
    visited: 0,
  });

  useEffect(() => {
    const reloadViewer = createReloadViewer({
      getWindow: () => (typeof window === 'undefined' ? undefined : window),
      getPageview,
      recordPageview,
      setGlobalState,
    });

    if (!current.hasInit) {
      current.hasInit = true;
    }

    void reloadViewer();
  }, [current, pathname]);

  useIsomorphicLayoutEffect(() => {
    return registerMarkdownThemeResourceState(document, {
      enabled: true,
      lightThemeUrl: markdownTheme?.lightThemeUrl,
      darkThemeUrl: markdownTheme?.darkThemeUrl,
    });
  }, [markdownTheme?.darkThemeUrl, markdownTheme?.lightThemeUrl]);

  return (
    <CspNonceContext.Provider value={nonce}>
      <GlobalContext.Provider value={{ state: globalState, setState: setGlobalState }}>
        {children}
      </GlobalContext.Provider>
    </CspNonceContext.Provider>
  );
}
