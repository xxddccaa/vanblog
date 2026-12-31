import { z } from 'zod';

const optionalCoercedNumber = (schema: z.ZodNumber) =>
  z.preprocess(
    (value) => (value === '' || value === null || value === undefined ? undefined : value),
    z.coerce.number().pipe(schema).optional(),
  );

export const aiTaggingConfigSchema = z
  .object({
    enabled: z.boolean().optional(),
    baseUrl: z.string().max(500).optional(),
    apiKey: z.string().max(500).nullable().optional(),
    model: z.string().max(200).optional(),
    maxTags: optionalCoercedNumber(z.number().int().min(1).max(20)),
    concurrency: optionalCoercedNumber(z.number().int().min(1).max(10)),
    prompt: z.string().max(4000).optional(),
    clearApiKey: z.boolean().optional(),
  })
  .passthrough();

export const aiGenerateTagsSchema = z
  .object({
    baseUrl: z.string().min(1, 'baseUrl is required').max(500),
    apiKey: z.string().max(500).nullable().optional(),
    model: z.string().max(200).optional(),
    temperature: optionalCoercedNumber(z.number().min(0).max(2)),
    topP: optionalCoercedNumber(z.number().min(0).max(1)),
    maxTokens: optionalCoercedNumber(z.number().int().min(1).max(128_000)),
    conversations: z.array(z.any()).min(1, 'conversations must not be empty').max(200),
  })
  .passthrough();

export const aiAssistWritingSchema = z.object({
  action: z.enum(['summary', 'title_slug', 'tags', 'rewrite', 'proofread']),
  title: z.string().max(500).optional(),
  content: z.string().max(200_000).optional(),
  selection: z.string().max(50_000).optional(),
  existingTags: z.array(z.string().max(100)).max(2000).optional(),
  instruction: z.string().max(2000).optional(),
});

export const aiUpdateArticleTagsSchema = z.object({
  tags: z.array(z.string().max(100)).max(100),
  skipISR: z.boolean().optional(),
});

export const backupImportBodySchema = z
  .object({
    includeAnalytics: z.union([z.boolean(), z.string().max(16)]).optional(),
  })
  .passthrough()
  .optional()
  .default({});

export const batchUpdateArticleSchema = z.object({
  ids: z.array(z.coerce.number().int().positive()).min(1).max(500),
  category: z.string().max(200).optional(),
  categories: z.array(z.string().max(200)).max(50).optional(),
  tags: z.array(z.string().max(100)).max(100).optional(),
  tagsMode: z.enum(['replace', 'add', 'remove']).optional(),
  hidden: z.boolean().optional(),
  private: z.boolean().optional(),
  password: z.string().max(256).optional(),
  top: z.number().int().min(0).max(99999).optional(),
});

export const batchUpdateDraftSchema = z.object({
  ids: z.array(z.coerce.number().int().positive()).min(1).max(500),
  category: z.string().max(200).optional(),
  tags: z.array(z.string().max(100)).max(100).optional(),
  tagsMode: z.enum(['replace', 'add', 'remove']).optional(),
});

export const deleteOrphanImagesSchema = z.object({
  signs: z.array(z.string().min(1).max(200)).max(1000).default([]),
});

export const authRestoreBodySchema = z.object({
  key: z.string().min(1, 'key is required').max(500),
  name: z.string().min(1, 'name is required').max(120),
  password: z.string().min(1, 'password is required').max(256),
});

export const updateAuthUserSchema = z
  .object({
    name: z.string().min(1).max(120).optional(),
    password: z.string().min(1).max(256).optional(),
    nickname: z.string().max(120).optional(),
  })
  .passthrough();

export const publicCommentModerateSchema = z.object({
  action: z.enum(['pin', 'unpin', 'delete']),
});

export interface AITaggingConfigInput {
  enabled?: boolean;
  baseUrl?: string;
  apiKey?: string | null;
  model?: string;
  maxTags?: number;
  concurrency?: number;
  prompt?: string;
  clearApiKey?: boolean;
  [key: string]: unknown;
}

export interface AIGenerateTagsInput {
  baseUrl: string;
  apiKey?: string | null;
  model?: string;
  temperature?: number;
  topP?: number;
  maxTokens?: number;
  conversations: unknown[];
  [key: string]: unknown;
}

export interface AIAssistWritingInput {
  action: 'summary' | 'title_slug' | 'tags' | 'rewrite' | 'proofread';
  title?: string;
  content?: string;
  selection?: string;
  existingTags?: string[];
  instruction?: string;
}

export interface AIUpdateArticleTagsInput {
  tags: string[];
  skipISR?: boolean;
}

export interface BackupImportBodyInput {
  includeAnalytics?: boolean | string;
  [key: string]: unknown;
}

export interface DeleteOrphanImagesInput {
  signs?: string[];
}

export interface AuthRestoreBodyInput {
  key: string;
  name: string;
  password: string;
}
