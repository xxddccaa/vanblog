import { SetMetadata } from '@nestjs/common';
import type { Request } from 'express';

export const RATE_LIMIT_METADATA_KEY = 'vanblog:rate-limit:rules';

export interface RateLimitRule {
  scope: string;
  limit: number;
  windowSeconds: number;
  when?: (req: Request) => boolean;
  keyBuilder?: (req: Request) => string;
  message?: string;
}

export function RateLimit(
  ...rules: Array<RateLimitRule | RateLimitRule[]>
): MethodDecorator & ClassDecorator {
  const normalized = rules.flat();
  return SetMetadata(RATE_LIMIT_METADATA_KEY, normalized);
}
