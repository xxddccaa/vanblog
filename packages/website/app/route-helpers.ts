export const configuredRevalidate =
  process.env.VAN_BLOG_REVALIDATE === 'true'
    ? Number.parseInt(process.env.VAN_BLOG_REVALIDATE_TIME || '10', 10) || 10
    : false;

export const toStaticParams = <T extends Record<string, string>>(
  paths: Array<{ params: T }>
): T[] => paths.map(({ params }) => params);

export function getDirectoryPage(value?: string | string[]) {
  const page = typeof value === 'string' ? Number(value) : 1;
  return Number.isInteger(page) && page > 0 && page <= 10_000 ? page : 1;
}

export function directoryPageHref(basePath: string, page: number) {
  return page > 1 ? `${basePath}?page=${page}` : basePath;
}
