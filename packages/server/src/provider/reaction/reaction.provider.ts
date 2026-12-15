import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { createHmac, randomBytes, timingSafeEqual } from 'crypto';
import type { CookieOptions, Request, Response } from 'express';
import { ArticleProvider } from 'src/provider/article/article.provider';
import { CacheProvider } from 'src/provider/cache/cache.provider';
import { CategoryProvider } from 'src/provider/category/category.provider';
import { getRateLimitBucket, getRequestIp } from 'src/provider/log/utils';
import { MetaProvider } from 'src/provider/meta/meta.provider';
import { PrivateSiteProvider } from 'src/provider/private-site/private-site.provider';
import { StructuredDataService } from 'src/storage/structured-data.service';
import {
  REACTION_TYPES,
  type ArticleReactionSummary,
  type ReactionType,
  type SetArticleReactionDto,
  type WelcomeInsightsPayload,
} from 'src/types/reaction.dto';
import { isArticlePublicDiscoverable } from 'src/utils/publicArticlePolicy';
import {
  assertJsonRequest,
  assertSameOriginRequest,
  readRequestHeader,
} from 'src/utils/requestOrigin';
import { getSharedSecret } from 'src/utils/sharedSecret';

export const REACTION_COOKIE_NAME = 'vanblog_reaction_uid';
export const REACTION_COOKIE_PATH = '/api/public/article/';
export const REACTION_COOKIE_MAX_AGE_SECONDS = 15552000;

const REACTION_COOKIE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/u;
const REACTION_COOKIE_SIG_PATTERN = /^[A-Za-z0-9_-]{43}$/u;
const REACTION_COOKIE_VERSION = 'v1';
const COOKIE_SIGNING_LABEL = 'reaction-cookie:v1';
const VOTER_HASH_LABEL = 'reaction-voter:v1';
const RATE_KEY_LABEL = 'reaction-rate:v1';

const RATE_WINDOW_SECONDS = 60;
const RATE_LIMIT_VOTER = 30;
const RATE_LIMIT_VOTER_ARTICLE = 10;
const RATE_LIMIT_NETWORK = 120;
const DEFAULT_RATE_LIMIT_GLOBAL = 1200;
const MAX_LOCAL_RATE_ENTRIES = 10000;
const INSIGHTS_CACHE_TTL_SECONDS = 30;
const SITE_BASE_URL_TTL_MS = 5000;

const REACTION_SET = new Set<string>(REACTION_TYPES);

export type ReactionErrorCode =
  | 'REACTION_CROSS_SITE'
  | 'REACTION_UNSUPPORTED_MEDIA'
  | 'REACTION_RATE_LIMITED';

export function reactionError(
  status: number,
  code: ReactionErrorCode,
  message: string,
  extra: Record<string, unknown> = {},
): HttpException {
  return new HttpException({ statusCode: status, message, code, ...extra }, status);
}

export function buildReactionCookieOptions(secure: boolean): CookieOptions {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure,
    path: REACTION_COOKIE_PATH,
    maxAge: REACTION_COOKIE_MAX_AGE_SECONDS * 1000,
  };
}

export function isReactionCookieSecure(
  req: Pick<Request, 'headers' | 'secure' | 'protocol'>,
  trustedBaseUrl?: string | null,
): boolean {
  const override = String(process.env.VANBLOG_COOKIE_SECURE || '')
    .trim()
    .toLowerCase();
  if (override === 'true') {
    return true;
  }
  if (override === 'false') {
    return false;
  }
  if ((req as any)?.secure === true || req?.protocol === 'https') {
    return true;
  }
  if (
    typeof trustedBaseUrl === 'string' &&
    trustedBaseUrl.trim().toLowerCase().startsWith('https://')
  ) {
    return true;
  }
  const claimed = readRequestHeader(req, 'origin') || readRequestHeader(req, 'referer');
  return /^https:\/\//iu.test(claimed);
}

export function parseSetReactionPayload(body: unknown): SetArticleReactionDto {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new BadRequestException('Reaction payload must be a JSON object');
  }
  const keys = Object.keys(body as Record<string, unknown>);
  if (keys.some((key) => key !== 'reaction' && key !== 'active')) {
    throw new BadRequestException('Reaction payload contains unsupported fields');
  }
  const candidate = body as Record<string, unknown>;
  if (typeof candidate.reaction !== 'string' || !REACTION_SET.has(candidate.reaction)) {
    throw new BadRequestException('Unsupported reaction type');
  }
  if (typeof candidate.active !== 'boolean') {
    throw new BadRequestException('Reaction active flag must be a boolean');
  }
  return {
    reaction: candidate.reaction as ReactionType,
    active: candidate.active,
  };
}

interface LocalRateBucket {
  count: number;
  expiresAtMs: number;
}

@Injectable()
export class ReactionProvider {
  private readonly logger = new Logger(ReactionProvider.name);
  private readonly localRateBuckets = new Map<string, LocalRateBucket>();
  private baseUrlCache: { value: string | null; expiresAtMs: number } | null = null;
  private baseUrlInFlight: Promise<string | null> | null = null;
  private ephemeralFallbackSecret: string | null = null;

  constructor(
    private readonly structuredDataService: StructuredDataService,
    private readonly articleProvider: ArticleProvider,
    private readonly categoryProvider: CategoryProvider,
    private readonly cacheProvider: CacheProvider,
    private readonly privateSiteProvider: PrivateSiteProvider,
    @Optional() private readonly metaProvider?: MetaProvider,
  ) {}

  private resolveSecret(): string {
    const shared = getSharedSecret();
    if (shared) {
      return shared;
    }
    const jwtSecret = (global as any).jwtSecret;
    if (typeof jwtSecret === 'string' && jwtSecret.trim()) {
      return jwtSecret.trim();
    }
    if (!this.ephemeralFallbackSecret) {
      this.ephemeralFallbackSecret = randomBytes(32).toString('hex');
    }
    return this.ephemeralFallbackSecret;
  }

  private deriveKey(label: string): Buffer {
    return createHmac('sha256', this.resolveSecret()).update(label).digest();
  }

  private signCookieToken(tokenBase64Url: string): string {
    return createHmac('sha256', this.deriveKey(COOKIE_SIGNING_LABEL))
      .update(`${REACTION_COOKIE_VERSION}.${tokenBase64Url}`)
      .digest('base64url');
  }

  private computeVoterHash(rawToken: Buffer): Buffer {
    return createHmac('sha256', this.deriveKey(VOTER_HASH_LABEL)).update(rawToken).digest();
  }

  private extractRawCookieValue(req: Pick<Request, 'headers'>, name: string): string {
    const rawHeader = req?.headers?.cookie;
    const header = Array.isArray(rawHeader) ? rawHeader.join(';') : String(rawHeader || '');
    for (const part of header.split(';')) {
      const separator = part.indexOf('=');
      if (separator <= 0) {
        continue;
      }
      if (part.slice(0, separator).trim() !== name) {
        continue;
      }
      return part.slice(separator + 1).trim();
    }
    return '';
  }

  parseVerifiedVoterHash(req: Pick<Request, 'headers'>): Buffer | null {
    const rawValue = this.extractRawCookieValue(req, REACTION_COOKIE_NAME);
    if (!rawValue) {
      return null;
    }
    const segments = rawValue.split('.');
    if (segments.length !== 3 || segments[0] !== REACTION_COOKIE_VERSION) {
      return null;
    }
    const [, tokenBase64Url, sigBase64Url] = segments;
    if (
      !REACTION_COOKIE_TOKEN_PATTERN.test(tokenBase64Url) ||
      !REACTION_COOKIE_SIG_PATTERN.test(sigBase64Url)
    ) {
      return null;
    }
    const expectedSig = this.signCookieToken(tokenBase64Url);
    const providedBuf = Buffer.from(sigBase64Url, 'utf8');
    const expectedBuf = Buffer.from(expectedSig, 'utf8');
    if (providedBuf.length !== expectedBuf.length || !timingSafeEqual(providedBuf, expectedBuf)) {
      return null;
    }
    const rawToken = Buffer.from(tokenBase64Url, 'base64url');
    if (rawToken.length !== 32) {
      return null;
    }
    return this.computeVoterHash(rawToken);
  }

  private async resolveTrustedSiteBaseUrl(): Promise<string | null> {
    const now = Date.now();
    if (this.baseUrlCache && this.baseUrlCache.expiresAtMs > now) {
      return this.baseUrlCache.value;
    }
    if (!this.metaProvider || typeof this.metaProvider.getSiteInfo !== 'function') {
      return null;
    }
    if (!this.baseUrlInFlight) {
      this.baseUrlInFlight = (async () => {
        try {
          const siteInfo = await this.metaProvider!.getSiteInfo();
          const baseUrl = typeof siteInfo?.baseUrl === 'string' ? siteInfo.baseUrl : null;
          this.baseUrlCache = { value: baseUrl, expiresAtMs: Date.now() + SITE_BASE_URL_TTL_MS };
          return baseUrl;
        } catch {
          return this.baseUrlCache?.value ?? null;
        } finally {
          this.baseUrlInFlight = null;
        }
      })();
    }
    return await this.baseUrlInFlight;
  }

  async resolveOrIssueVoterHash(req: Request, res?: Response): Promise<Buffer> {
    const existing = this.parseVerifiedVoterHash(req);
    if (existing) {
      return existing;
    }
    const rawToken = randomBytes(32);
    const tokenBase64Url = rawToken.toString('base64url');
    const sigBase64Url = this.signCookieToken(tokenBase64Url);
    const cookieValue = `${REACTION_COOKIE_VERSION}.${tokenBase64Url}.${sigBase64Url}`;

    if (res && typeof res.cookie === 'function') {
      const trustedBaseUrl = await this.resolveTrustedSiteBaseUrl();
      const secure = isReactionCookieSecure(req, trustedBaseUrl);
      res.cookie(REACTION_COOKIE_NAME, cookieValue, buildReactionCookieOptions(secure));
    }

    return this.computeVoterHash(rawToken);
  }

  private async assertSiteAccess(req?: Request): Promise<void> {
    let privateSite = false;
    try {
      privateSite = Boolean(await this.privateSiteProvider.isPrivateSite());
    } catch {
      throw new ServiceUnavailableException('Site privacy state could not be verified');
    }
    if (!privateSite) {
      return;
    }
    if (!req) {
      throw new UnauthorizedException('Private site requires authentication');
    }
    if (this.privateSiteProvider.isInternalRequest(req)) {
      return;
    }
    const token = this.privateSiteProvider.extractToken(req);
    const authorized = await this.privateSiteProvider.isAuthorizedToken(token);
    if (!authorized) {
      throw new UnauthorizedException('Private site requires authentication');
    }
  }

  private async resolvePublicArticleId(idOrPathname: string): Promise<number> {
    const trimmed = String(idOrPathname || '').trim();
    if (!trimmed) {
      throw new NotFoundException('Article not found');
    }

    let rawCategories: any;
    try {
      rawCategories = await this.categoryProvider.getAllCategories(true);
    } catch {
      throw new ServiceUnavailableException('Category privacy state unavailable');
    }
    if (!Array.isArray(rawCategories)) {
      throw new ServiceUnavailableException('Category privacy state unavailable');
    }
    const privateCategoryNames = new Set<string>(
      rawCategories
        .filter((cat: any) => Boolean(cat?.private))
        .map((cat: any) => String(cat?.name || '').trim())
        .filter(Boolean),
    );

    const article: any = await this.articleProvider.getByIdOrPathname(trimmed, 'admin');
    if (!article || !isArticlePublicDiscoverable(article, privateCategoryNames)) {
      throw new NotFoundException('Article not found');
    }
    const numericId = Number(article.id);
    if (!Number.isSafeInteger(numericId) || numericId <= 0) {
      throw new NotFoundException('Article not found');
    }
    return numericId;
  }

  private readGlobalWriteLimit(): number {
    const raw = Number(process.env.VANBLOG_REACTION_GLOBAL_RPM || DEFAULT_RATE_LIMIT_GLOBAL);
    if (!Number.isFinite(raw) || raw < 10) {
      return DEFAULT_RATE_LIMIT_GLOBAL;
    }
    return Math.min(Math.trunc(raw), 100000);
  }

  private consumeLocalBoundedLimit(key: string, max: number, windowSeconds: number): number {
    const now = Date.now();
    const existing = this.localRateBuckets.get(key);
    if (existing && existing.expiresAtMs > now) {
      existing.count += 1;
      if (existing.count > max) {
        return existing.count;
      }
      return existing.count;
    }

    if (this.localRateBuckets.size >= MAX_LOCAL_RATE_ENTRIES) {
      for (const [entryKey, entryValue] of this.localRateBuckets.entries()) {
        if (entryValue.expiresAtMs <= now) {
          this.localRateBuckets.delete(entryKey);
        }
      }
      if (this.localRateBuckets.size >= MAX_LOCAL_RATE_ENTRIES) {
        const oldestKey = this.localRateBuckets.keys().next().value;
        if (oldestKey !== undefined) {
          this.localRateBuckets.delete(oldestKey);
        }
      }
    }

    this.localRateBuckets.set(key, {
      count: 1,
      expiresAtMs: now + windowSeconds * 1000,
    });
    return 1;
  }

  private async incrementRateCounter(key: string, max: number, windowSeconds: number): Promise<void> {
    let count: number | null = null;
    try {
      const stats =
        typeof (this.cacheProvider as any).getStats === 'function'
          ? await (this.cacheProvider as any).getStats()
          : null;
      if (stats?.backend !== 'memory' && typeof this.cacheProvider?.incrementWithTtl === 'function') {
        const redisCount = await this.cacheProvider.incrementWithTtl(key, windowSeconds);
        if (Number.isFinite(redisCount)) {
          count = Number(redisCount);
        }
      }
    } catch (error) {
      this.logger.warn(`Reaction Redis rate limit fallback active: ${error?.message || error}`);
    }

    if (count === null) {
      count = this.consumeLocalBoundedLimit(key, max, windowSeconds);
    }

    if (count > max) {
      throw reactionError(
        HttpStatus.TOO_MANY_REQUESTS,
        'REACTION_RATE_LIMITED',
        'Too many reaction requests, please try again later',
        { retryAfterSeconds: windowSeconds },
      );
    }
  }

  private async consumeWriteRateLimits(
    req: Request,
    articleId: number,
    voterHash: Buffer,
  ): Promise<void> {
    const epoch = Math.floor(Date.now() / (RATE_WINDOW_SECONDS * 1000));
    const voterHex = voterHash.toString('hex');
    const netBucket = getRateLimitBucket(getRequestIp(req) || '');
    const netDigest = createHmac('sha256', this.deriveKey(RATE_KEY_LABEL))
      .update(`${epoch}:${netBucket}`)
      .digest('hex')
      .slice(0, 32);

    await Promise.all([
      this.incrementRateCounter(
        `reaction:rate:voter:${epoch}:${voterHex}`,
        RATE_LIMIT_VOTER,
        RATE_WINDOW_SECONDS,
      ),
      this.incrementRateCounter(
        `reaction:rate:va:${epoch}:${articleId}:${voterHex}`,
        RATE_LIMIT_VOTER_ARTICLE,
        RATE_WINDOW_SECONDS,
      ),
      this.incrementRateCounter(
        `reaction:rate:net:${epoch}:${netDigest}`,
        RATE_LIMIT_NETWORK,
        RATE_WINDOW_SECONDS,
      ),
      this.incrementRateCounter(
        `reaction:rate:global:${epoch}`,
        this.readGlobalWriteLimit(),
        RATE_WINDOW_SECONDS,
      ),
    ]);
  }

  assertWriteOriginAndJson(req: Request, trustedBaseUrl?: string | null): void {
    assertJsonRequest(req, (msg) =>
      reactionError(HttpStatus.UNSUPPORTED_MEDIA_TYPE, 'REACTION_UNSUPPORTED_MEDIA', msg),
    );
    assertSameOriginRequest(
      req,
      (msg) => reactionError(HttpStatus.FORBIDDEN, 'REACTION_CROSS_SITE', msg),
      { trustedBaseUrl },
    );
  }

  async getPublicReactions(
    idOrPathname: string,
    req: Request,
    res?: Response,
  ): Promise<ArticleReactionSummary> {
    await this.assertSiteAccess(req);
    const articleId = await this.resolvePublicArticleId(idOrPathname);
    const voterHash = await this.resolveOrIssueVoterHash(req, res);
    return await this.structuredDataService.getArticleReactionSummary(articleId, voterHash);
  }

  async setPublicReaction(
    idOrPathname: string,
    body: unknown,
    req: Request,
    res?: Response,
  ): Promise<ArticleReactionSummary> {
    // Validate cheap headers, host origin, and body shape before touching DB or caches.
    this.assertWriteOriginAndJson(req);
    const dto = parseSetReactionPayload(body);
    const trustedBaseUrl = await this.resolveTrustedSiteBaseUrl();
    if (trustedBaseUrl) {
      this.assertWriteOriginAndJson(req, trustedBaseUrl);
    }
    await this.assertSiteAccess(req);
    const articleId = await this.resolvePublicArticleId(idOrPathname);
    const voterHash = await this.resolveOrIssueVoterHash(req, res);
    await this.consumeWriteRateLimits(req, articleId, voterHash);

    const summary = await this.structuredDataService.setArticleReaction(
      articleId,
      dto.reaction,
      voterHash,
      dto.active,
    );
    await this.invalidateWelcomeInsightsCache();
    return summary;
  }

  private async invalidateWelcomeInsightsCache(): Promise<void> {
    try {
      if (typeof this.cacheProvider?.delPattern === 'function') {
        await this.cacheProvider.delPattern('welcome:insights:*');
      }
    } catch {
      // Cache invalidation errors must not break reaction writes.
    }
  }

  async getWelcomeInsights(days = 7, limit = 5): Promise<WelcomeInsightsPayload> {
    const normalizedDays = Math.min(Math.max(Math.trunc(Number(days || 7)), 1), 90);
    const normalizedLimit = Math.min(Math.max(Math.trunc(Number(limit || 5)), 1), 20);
    const cacheKey = `welcome:insights:${normalizedDays}:${normalizedLimit}`;

    try {
      const cached = await this.cacheProvider.get(cacheKey);
      if (cached) {
        return cached as WelcomeInsightsPayload;
      }
    } catch {
      // Proceed to direct PG aggregation if cache read fails.
    }

    const payload = await this.structuredDataService.getWelcomeInsights({
      days: normalizedDays,
      limit: normalizedLimit,
    });

    try {
      await this.cacheProvider.set(cacheKey, payload, INSIGHTS_CACHE_TTL_SECONDS);
    } catch {
      // Cache write errors must not block dashboard reads.
    }

    return payload;
  }
}
