import type { NextRequest } from 'next/server';
import {
  HTML_SANDBOX_RUNNER_VERSION,
  buildHtmlSandboxCacheControl,
  buildHtmlSandboxContentSecurityPolicy,
  buildHtmlSandboxRunnerDocument,
} from '../../../utils/htmlSandbox';

export const dynamic = 'force-dynamic';

export async function GET(request?: NextRequest | Request) {
  return new Response(buildHtmlSandboxRunnerDocument(), {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': buildHtmlSandboxContentSecurityPolicy(),
      'X-Robots-Tag': 'noindex, nofollow',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': buildHtmlSandboxCacheControl(request?.url, HTML_SANDBOX_RUNNER_VERSION),
    },
  });
}
