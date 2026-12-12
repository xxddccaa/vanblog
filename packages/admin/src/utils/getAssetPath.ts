export const getAdminAssetPath = (assetPath: string) => {
  const normalized = assetPath.startsWith('/') ? assetPath : `/${assetPath}`;
  return `/admin${normalized}`;
};
