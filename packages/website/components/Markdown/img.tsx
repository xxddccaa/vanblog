import type { Root } from 'hast';
import { visit } from 'unist-util-visit';
import { BytemdPlugin } from 'bytemd';
import m from 'medium-zoom';

export const IMAGE_FALLBACK_LABEL = '图片加载失败';

const IMAGE_FALLBACK_ICON =
  '<svg aria-hidden="true" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="8.5" cy="8.5" r="1.5" /><path d="m21 15-5-5L5 21" /></svg>';

function createImageFallbackElement(alt: string): HTMLSpanElement {
  const container = document.createElement('span');
  container.className = 'vb-image-fallback';
  container.setAttribute('data-vb-image-fallback', 'true');
  container.setAttribute('role', 'img');
  container.setAttribute(
    'aria-label',
    alt.trim() ? `${IMAGE_FALLBACK_LABEL}: ${alt.trim()}` : IMAGE_FALLBACK_LABEL,
  );
  container.innerHTML = IMAGE_FALLBACK_ICON;

  const text = document.createElement('span');
  text.textContent = IMAGE_FALLBACK_LABEL;
  container.appendChild(text);
  return container;
}

function isImageBroken(img: HTMLImageElement): boolean {
  return (
    Boolean(img.getAttribute('src')) &&
    img.complete &&
    img.naturalWidth === 0
  );
}

export const enhanceImages = (markdownBody: HTMLElement) => {
  const cleanups: Array<() => void> = [];
  const zoomInstances = new Map<HTMLImageElement, ReturnType<typeof m>>();
  const fallbackRecords = new Map<
    HTMLImageElement,
    { placeholder: HTMLSpanElement; previousDisplay: string }
  >();

  const detachZoom = (img: HTMLImageElement) => {
    const zoom = zoomInstances.get(img);
    if (zoom) {
      zoom.detach();
      zoomInstances.delete(img);
    }
    img.removeAttribute('data-zoomed');
  };

  const applyFallback = (img: HTMLImageElement) => {
    if (img.getAttribute('data-vb-img-failed') === 'true' || fallbackRecords.has(img)) return;
    // Detach zoom if the image fails asynchronously after enhancement.
    detachZoom(img);
    const placeholder = createImageFallbackElement(img.getAttribute('alt') || '');
    const previousDisplay = img.style.display;
    img.setAttribute('data-vb-img-failed', 'true');
    img.style.display = 'none';
    img.parentNode?.insertBefore(placeholder, img.nextSibling);
    fallbackRecords.set(img, { placeholder, previousDisplay });
  };

  const handleErrorEvent = (event: Event) => {
    const target = event.target;
    if (target instanceof HTMLImageElement && markdownBody.contains(target)) {
      applyFallback(target);
    }
  };

  markdownBody.addEventListener('error', handleErrorEvent, true);
  cleanups.push(() => {
    markdownBody.removeEventListener('error', handleErrorEvent, true);
    fallbackRecords.forEach(({ placeholder, previousDisplay }, img) => {
      placeholder.remove();
      img.style.display = previousDisplay;
      img.removeAttribute('data-vb-img-failed');
    });
    fallbackRecords.clear();
  });

  markdownBody.querySelectorAll<HTMLImageElement>('img').forEach((img) => {
    if (isImageBroken(img)) applyFallback(img);
  });

  markdownBody.querySelectorAll<HTMLImageElement>('.img-zoom').forEach((img) => {
    if (
      img.hasAttribute('data-zoomed') ||
      img.getAttribute('data-vb-img-failed') === 'true'
    ) {
      return;
    }
    const zoom = m(img);
    zoomInstances.set(img, zoom);
    img.setAttribute('data-zoomed', 'true');
    cleanups.push(() => {
      detachZoom(img);
    });
  });
  return () => cleanups.forEach((cleanup) => cleanup());
};
const ImgZoomPlugin = () => (tree: Root) => {
  visit(tree, (node) => {
    if (node.type === 'element' && node.tagName === 'img') {
      node.properties = node.properties ?? {};
      node.properties.className = `${node.properties.className ?? ''} img-zoom`;
    }
  });
};

export function Img(): BytemdPlugin {
  return {
    rehype: (processor) => processor.use(ImgZoomPlugin),
    viewerEffect: ({ markdownBody }) => {
      return enhanceImages(markdownBody);
    },
  };
}
