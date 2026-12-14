'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { DEFAULT_STYLE_CONFIG, type StyleConfigV1 } from '@vanblog/style-engine';
import { GlobalContext, GlobalState } from '../utils/globalContext';
import { getPageview, recordPageview } from '../api/pageview';
import { createReloadViewer } from '../utils/pageviewLifecycle';
import { CspNonceContext } from '../utils/cspNonceContext';
import { StyleConfigProvider } from '../utils/styleContext';

export default function Providers({
  children,
  nonce,
  siteStyleConfig = DEFAULT_STYLE_CONFIG,
}: {
  children: React.ReactNode;
  nonce: string;
  siteStyleConfig?: StyleConfigV1;
}) {
  const pathname = usePathname();
  const { current } = useRef({ hasInit: false });
  const [globalState, setGlobalState] = useState<GlobalState>({
    viewer: 0,
    visited: 0,
  });

  useEffect(() => {
    if (pathname === '/preview/theme') {
      return;
    }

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

  return (
    <CspNonceContext.Provider value={nonce}>
      <GlobalContext.Provider value={{ state: globalState, setState: setGlobalState }}>
        {pathname === '/preview/theme' ? children : (
          <StyleConfigProvider siteStyleConfig={siteStyleConfig}>{children}</StyleConfigProvider>
        )}
      </GlobalContext.Provider>
    </CspNonceContext.Provider>
  );
}
