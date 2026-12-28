import { config, getServerFetchOptions } from "../utils/loadConfig";

export interface PublicWorkItem {
  id: number;
  title: string;
  pathname?: string;
  path: string;
  contentFormat: "html";
  coverImage: string | null;
  summary: string | null;
  category?: string;
  categories: string[];
  tags: string[];
  top: number;
  createdAt: string;
  updatedAt: string;
}

export interface WorkFacetItem {
  name: string;
  count: number;
}

export interface WorkFacets {
  categories: WorkFacetItem[];
  tags: WorkFacetItem[];
}

export interface GetPublicWorksOptions {
  page?: number;
  pageSize?: number;
  tag?: string;
  category?: string;
}

const getRequestBaseUrl = () =>
  typeof window === "undefined" ? config.baseUrl : "/";

export async function getPublicWorks(
  options: GetPublicWorksOptions = {},
): Promise<{
  items: PublicWorkItem[];
  total: number;
  page: number;
  pageSize: number;
  unavailable?: boolean;
}> {
  const page = Math.max(1, Math.floor(Number(options.page || 1) || 1));
  const pageSize = Math.max(1, Math.min(60, Math.floor(Number(options.pageSize || 18) || 18)));
  const params = new URLSearchParams({
    page: String(page),
    pageSize: String(pageSize),
  });
  const tag = String(options.tag || "").trim();
  const category = String(options.category || "").trim();
  if (tag) {
    params.set("tag", tag);
  }
  if (category) {
    params.set("category", category);
  }

  try {
    const res = await fetch(
      `${getRequestBaseUrl()}api/public/works?${params.toString()}`,
      getServerFetchOptions(),
    );
    if (!res.ok) {
      return { items: [], total: 0, page, pageSize, unavailable: true };
    }
    const json = await res.json();
    if (json?.statusCode === 200) {
      return {
        items: Array.isArray(json?.data?.items) ? json.data.items : [],
        total: Number(json?.data?.total || 0),
        page: Number(json?.data?.page || page),
        pageSize: Number(json?.data?.pageSize || pageSize),
      };
    }
    return { items: [], total: 0, page, pageSize, unavailable: true };
  } catch {
    return { items: [], total: 0, page, pageSize, unavailable: true };
  }
}
