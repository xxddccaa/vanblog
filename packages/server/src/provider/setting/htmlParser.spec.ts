import { parseHtmlToHeadTagArr } from './htmlParser';

describe('parseHtmlToHeadTagArr', () => {
  it('parses head tags with their attributes', () => {
    const html =
      '<meta name="verify" content="abc"><link rel="preconnect" href="https://example.com">';

    expect(parseHtmlToHeadTagArr(html)).toEqual([
      {
        name: 'meta',
        props: { name: 'verify', content: 'abc' },
        content: undefined,
      },
      {
        name: 'link',
        props: { rel: 'preconnect', href: 'https://example.com' },
        content: undefined,
      },
    ]);
  });

  it('parses script and style head tags and trims adjacent text content', () => {
    const html = '<script src="/analytics.js" defer></script><style media="all"></style>  hello\nworld  ';

    expect(parseHtmlToHeadTagArr(html)).toEqual([
      {
        name: 'script',
        props: { src: '/analytics.js', defer: '' },
        content: undefined,
      },
      {
        name: 'style',
        props: { media: 'all' },
        content: 'helloworld',
      },
    ]);
  });

  it('returns an empty array for empty html', () => {
    expect(parseHtmlToHeadTagArr('')).toEqual([]);
  });
});
