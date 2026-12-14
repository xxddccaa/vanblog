import {
  extractSearchQueryTerms,
  normalizeQueryForTsQuery,
  tokenizeSearchText,
} from './search-tokenizer';

describe('search-tokenizer', () => {
  it('segments Chinese sentences while preserving technical terms and numbers', () => {
    const tokenized = tokenizeSearchText('基于PostgreSQL 16和pgvector实现混合搜索RRF融合！');
    const tokens = tokenized.split(' ');
    expect(tokens).toContain('postgresql');
    expect(tokens).toContain('16');
    expect(tokens).toContain('pgvector');
    expect(tokens).toContain('混合');
    expect(tokens).toContain('搜索');
    expect(tokens).toContain('rrf');
    expect(tokens).toContain('融合');
  });

  it('keeps compound identifiers and adds constituent sub-tokens without punctuation noise', () => {
    const tokenized = tokenizeSearchText('配置 VANBLOG_SHARED_SECRET 与 next.config.js，报错 ECONNRESET');
    const tokens = tokenized.split(' ');
    expect(tokens).toContain('vanblog_shared_secret');
    expect(tokens).toContain('vanblog');
    expect(tokens).toContain('shared');
    expect(tokens).toContain('secret');
    expect(tokens).toContain('next.config.js');
    expect(tokens).toContain('next');
    expect(tokens).toContain('config');
    expect(tokens).toContain('econnreset');
    expect(tokens).not.toContain('，');
  });

  it('extracts deduplicated highlight terms and tsquery tokens symmetrically', () => {
    const terms = extractSearchQueryTerms('Docker 混合 搜索');
    expect(terms).toEqual(['docker', '混合', '搜索']);
    expect(normalizeQueryForTsQuery('Docker 混合 搜索 Docker')).toBe('docker 混合 搜索');
  });
});
