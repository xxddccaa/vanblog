// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { enhanceImages, IMAGE_FALLBACK_LABEL, Img } from '../components/Markdown/img';

describe('image enhancement lifecycle', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('releases its marker so the same image can be rebound after a theme change', () => {
    document.body.innerHTML = '<img class="img-zoom" src="/logo.svg">';
    const img = document.querySelector('img')!;
    const cleanup = enhanceImages(document.body);
    const duplicateCleanup = enhanceImages(document.body);
    expect(img.classList.contains('medium-zoom-image')).toBe(true);
    duplicateCleanup();
    expect(img.hasAttribute('data-zoomed')).toBe(true);
    cleanup();
    expect(img.classList.contains('medium-zoom-image')).toBe(false);
    expect(img.hasAttribute('data-zoomed')).toBe(false);
    const reboundCleanup = enhanceImages(document.body);
    expect(img.classList.contains('medium-zoom-image')).toBe(true);
    reboundCleanup();
  });

  it('returns cleanup to the client markdown viewer', () => {
    document.body.innerHTML = '<img class="img-zoom" src="/logo.svg">';
    const cleanup = Img().viewerEffect!({ markdownBody: document.body } as any);
    expect(typeof cleanup).toBe('function');
    (cleanup as () => void)();
    expect(document.querySelector('img')!.classList.contains('medium-zoom-image')).toBe(false);
    expect(document.querySelector('img')!.hasAttribute('data-zoomed')).toBe(false);
  });

  it('replaces a broken image with a clean theme placeholder on error and restores it on cleanup', () => {
    document.body.innerHTML =
      '<div class="markdown-body"><p><img class="img-zoom" src="/missing-photo.png" alt="raw-file-name-2026.png"></p></div>';
    const markdownBody = document.querySelector('.markdown-body') as HTMLElement;
    const img = markdownBody.querySelector('img')!;
    const cleanup = enhanceImages(markdownBody);

    img.dispatchEvent(new Event('error'));

    expect(img.style.display).toBe('none');
    expect(img.getAttribute('src')).toBe('/missing-photo.png');
    expect(img.hasAttribute('data-zoomed')).toBe(false);
    expect(img.classList.contains('medium-zoom-image')).toBe(false);
    const fallback = markdownBody.querySelector('[data-vb-image-fallback="true"]');
    expect(fallback).not.toBeNull();
    expect(fallback?.getAttribute('role')).toBe('img');
    expect(fallback?.textContent).toBe(IMAGE_FALLBACK_LABEL);
    expect(markdownBody.textContent).not.toContain('raw-file-name-2026.png');

    img.dispatchEvent(new Event('error'));
    expect(markdownBody.querySelectorAll('[data-vb-image-fallback="true"]')).toHaveLength(1);

    cleanup();
    expect(markdownBody.querySelector('[data-vb-image-fallback="true"]')).toBeNull();
    expect(img.style.display).toBe('');
    expect(img.hasAttribute('data-vb-img-failed')).toBe(false);
    expect(img.hasAttribute('data-zoomed')).toBe(false);

    const rebind = enhanceImages(markdownBody);
    img.dispatchEvent(new Event('error'));
    expect(markdownBody.querySelector('[data-vb-image-fallback="true"]')).not.toBeNull();
    rebind();
    expect(markdownBody.querySelector('[data-vb-image-fallback="true"]')).toBeNull();
  });

  it('applies fallback immediately for already-failed images without attaching zoom', () => {
    document.body.innerHTML = '<div class="markdown-body"><img class="img-zoom" src="/gone.png" alt="gone-file.jpg"></div>';
    const markdownBody = document.querySelector('.markdown-body') as HTMLElement;
    const img = markdownBody.querySelector('img')!;
    Object.defineProperty(img, 'complete', { configurable: true, value: true });
    Object.defineProperty(img, 'naturalWidth', { configurable: true, value: 0 });

    const cleanup = enhanceImages(markdownBody);
    expect(img.style.display).toBe('none');
    expect(markdownBody.querySelector('[data-vb-image-fallback="true"]')).not.toBeNull();
    expect(img.hasAttribute('data-zoomed')).toBe(false);
    expect(img.classList.contains('medium-zoom-image')).toBe(false);

    cleanup();
    expect(img.style.display).toBe('');
    expect(markdownBody.querySelector('[data-vb-image-fallback="true"]')).toBeNull();
  });

  it('applies the same error fallback in the client viewerEffect path', () => {
    document.body.innerHTML = '<div class="markdown-body"><img class="img-zoom" src="/missing-client.png" alt="client-file.png"></div>';
    const markdownBody = document.querySelector('.markdown-body') as HTMLElement;
    const img = markdownBody.querySelector('img')!;
    const cleanup = Img().viewerEffect!({ markdownBody } as any) as () => void;

    img.dispatchEvent(new Event('error'));
    expect(markdownBody.querySelector('[data-vb-image-fallback="true"]')).not.toBeNull();
    expect(markdownBody.textContent).not.toContain('client-file.png');

    cleanup();
    expect(markdownBody.querySelector('[data-vb-image-fallback="true"]')).toBeNull();
    expect(img.style.display).toBe('');
  });
});
