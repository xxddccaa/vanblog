import {
  buildHtmlSandboxContentSecurityPolicy,
  buildHtmlSandboxRunnerDocument,
} from '../../../utils/htmlSandbox';

export const dynamic = 'force-static';

export async function GET() {
  return new Response(buildHtmlSandboxRunnerDocument(), {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': buildHtmlSandboxContentSecurityPolicy(),
      'X-Robots-Tag': 'noindex, nofollow',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'no-store',
    },
  });
}
