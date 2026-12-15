import { NextRequest } from "next/server";
import { handleOgImageRoute } from "../../../../utils/ogRouteHandler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  return await handleOgImageRoute(request, {
    kind: "post",
    rawParam: id,
  });
}
