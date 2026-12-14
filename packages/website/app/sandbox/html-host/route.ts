import type { NextRequest } from 'next/server';
import {
  buildHtmlSandboxHostContentSecurityPolicy,
  buildHtmlSandboxHostDocument,
  sanitizeSandboxNonce,
} from '../../../utils/htmlSandbox';

export const dynamic = 'force-dynamic';

export async function GET(request?: NextRequest | Request) {
  const nonce = sanitizeSandboxNonce(request?.headers?.get('x-nonce'));
  return new Response(buildHtmlSandboxHostDocument(nonce), {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': buildHtmlSandboxHostContentSecurityPolicy(nonce),
      'X-Robots-Tag': 'noindex, nofollow',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'no-store',
    },
  });
}
