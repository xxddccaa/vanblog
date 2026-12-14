import { getTagPageProps } from '../utils/getPageProps';
import { revalidate } from '../utils/loadConfig';

export { default } from '../page-components/tag';
export type { TagPageProps } from '../page-components/tag';

export async function getStaticProps() {
  return { props: await getTagPageProps(), ...revalidate };
}
