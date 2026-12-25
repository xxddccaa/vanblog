import React from "react";
import { headers } from "next/headers";
import { serializeJsonLd } from "../../utils/seoMetadata";

export async function resolveOptionalRequestNonce(): Promise<
  string | undefined
> {
  try {
    const requestHeaders = await headers();
    return requestHeaders.get("x-nonce") || undefined;
  } catch (error) {
    // Allow direct Server Component route invocation in unit tests outside a Next.js request scope.
    void error;
    return undefined;
  }
}

export default function JsonLdScripts({
  payloads,
  nonce,
}: {
  payloads: Array<Record<string, unknown> | null | undefined>;
  nonce?: string;
}) {
  const activePayloads = payloads.filter(
    (payload): payload is Record<string, unknown> => Boolean(payload),
  );
  if (activePayloads.length === 0) {
    return null;
  }

  return (
    <>
      {activePayloads.map((payload, index) => (
        <script
          key={index}
          type="application/ld+json"
          nonce={nonce || undefined}
          suppressHydrationWarning
          dangerouslySetInnerHTML={{ __html: serializeJsonLd(payload) }}
        />
      ))}
    </>
  );
}
