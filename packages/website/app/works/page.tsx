import type { Metadata } from "next";
import WorksPage from "../../page-components/works";
import { getPublicMeta } from "../../api/getAllData";
import { getWorksPageProps } from "../../utils/getPageProps";
import { buildNamedPageMetadata, buildSiteMetadata } from "../../utils/seoMetadata";

export const revalidate = 60;

interface WorksRouteProps {
  searchParams?: Promise<{
    page?: string | string[];
    tag?: string | string[];
    category?: string | string[];
  }>;
}

const pickParam = (value?: string | string[]): string | undefined => {
  const raw = Array.isArray(value) ? value[0] : value;
  const trimmed = String(raw || "").trim();
  return trimmed || undefined;
};

export async function generateMetadata(): Promise<Metadata> {
  const publicMeta = await getPublicMeta();
  if (publicMeta?.meta?.siteInfo?.privateSite === "true") {
    return buildSiteMetadata(publicMeta, { noIndex: true });
  }
  return buildNamedPageMetadata(publicMeta, "作品实验室", "/works");
}

export default async function WorksRoute({ searchParams }: WorksRouteProps) {
  const resolved = (await searchParams) || {};
  const rawPage = Number(pickParam(resolved.page) || 1);
  const page = Number.isFinite(rawPage) && rawPage > 0 ? Math.floor(rawPage) : 1;
  const tag = pickParam(resolved.tag);
  const category = pickParam(resolved.category);
  const props = await getWorksPageProps({ page, tag, category });
  return <WorksPage {...props} />;
}
