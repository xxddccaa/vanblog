import { usePathname } from 'next/navigation';
import { useStyleConfig } from '../../utils/styleContext';

export function useNavPathname() {
  const pathname = usePathname();
  return useStyleConfig()?.previewPathname ?? pathname;
}
