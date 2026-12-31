import { PostgresStoreService } from './postgres-store.service';
import { getArticleSearchVectorValueSql } from './structured-data.sql';
import { extractSearchableMarkdownContent } from 'src/utils/htmlPreviewMarkdown';
import { SEARCH_DEFAULT_DIMENSIONS, SEARCH_DIMENSION_MAX, SEARCH_DIMENSION_MIN } from 'src/types/search.dto';

export type QueryExecutor = <R = any>(
  sql: string,
  params?: any[],
) => Promise<{ rows: R[]; rowCount?: number | null }>;

export const STRUCTURED_DATA_BATCH_SIZE = 500;
export const STRUCTURED_DATA_PAIR_BATCH_SIZE = 2000;
export const STRUCTURED_DATA_SCHEMA_LOCK_KEY: readonly [number, number] = [12686, 4];

const toStoreQueryExecutor = (store: PostgresStoreService): QueryExecutor => (sql, params) =>
  params === undefined ? store.query(sql) : store.query(sql, params);

export async function withSchemaAdvisoryLock<T>(
  store: PostgresStoreService,
  callback: (query: QueryExecutor, hasDedicatedLockQuery: boolean) => Promise<T>,
): Promise<T> {
  const fallbackQuery = toStoreQueryExecutor(store);
  if (typeof (store as any).withAdvisoryLock === 'function') {
    return await (store as any).withAdvisoryLock(
      STRUCTURED_DATA_SCHEMA_LOCK_KEY[0],
      STRUCTURED_DATA_SCHEMA_LOCK_KEY[1],
      async (lockQuery?: QueryExecutor) =>
        await callback(lockQuery ?? fallbackQuery, typeof lockQuery === 'function'),
    );
  }
  return await callback(fallbackQuery, false);
}

async function runInLockTransaction<T>(
  store: PostgresStoreService,
  lockQuery: QueryExecutor,
  hasDedicatedLockQuery: boolean,
  callback: (query: QueryExecutor) => Promise<T>,
): Promise<T> {
  if (hasDedicatedLockQuery) {
    // Reuse the advisory-lock client so DDL never borrows a second pooled connection at poolMax=1.
    await lockQuery('BEGIN');
    try {
      const result = await callback(lockQuery);
      await lockQuery('COMMIT');
      return result;
    } catch (error) {
      try {
        await lockQuery('ROLLBACK');
      } catch {
        // Keep the original error; the lock holder tears down broken clients on unlock failure.
      }
      throw error;
    }
  }
  return await runInStoreTransaction(store, callback);
}

const ARTICLE_ID_FOREIGN_KEYS = [
  {
    table: 'vanblog_series_items',
    alias: 'si',
    constraint: 'vanblog_series_items_article_id_fkey',
  },
  {
    table: 'vanblog_article_revisions',
    alias: 'r',
    constraint: 'vanblog_article_revisions_article_id_fkey',
  },
] as const;

export async function ensureStructuredDataForeignKeys(
  store: PostgresStoreService,
  log?: (message: string) => void,
): Promise<void> {
  await withSchemaAdvisoryLock(store, async (lockQuery, hasDedicatedLockQuery) => {
    for (const fk of ARTICLE_ID_FOREIGN_KEYS) {
      await runInLockTransaction(store, lockQuery, hasDedicatedLockQuery, async (query) => {
        const existing = await query(
          `
            SELECT 1
            FROM pg_constraint
            WHERE conname = $1
              AND conrelid = $2::regclass
            LIMIT 1
          `,
          [fk.constraint, fk.table],
        );
        if (Array.isArray(existing?.rows) && existing.rows.length > 0) {
          return;
        }
        const deleted = await query(
          `
            DELETE FROM ${fk.table} ${fk.alias}
            WHERE NOT EXISTS (
              SELECT 1 FROM vanblog_articles a WHERE a.id = ${fk.alias}.article_id
            )
          `,
        );
        const deletedCount = Number(deleted?.rowCount ?? 0);
        log?.(
          `Deleted ${deletedCount} orphan row(s) from ${fk.table} before adding ${fk.constraint}`,
        );
        // Deferrable FK keeps single-statement writes strictly checked while allowing atomic article ID remaps inside a transaction.
        await query(
          `
            ALTER TABLE ${fk.table}
              ADD CONSTRAINT ${fk.constraint}
              FOREIGN KEY (article_id)
              REFERENCES vanblog_articles(id)
              ON DELETE CASCADE
              DEFERRABLE INITIALLY DEFERRED
          `,
        );
      });
    }
  });
}

export function chunkArray<T>(items: T[], size: number): T[][] {
  if (!items.length) {
    return [];
  }
  const chunkSize = Math.max(1, Math.trunc(size));
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += chunkSize) {
    chunks.push(items.slice(index, index + chunkSize));
  }
  return chunks;
}

export async function runInStoreTransaction<T>(
  store: PostgresStoreService,
  callback: (query: QueryExecutor) => Promise<T>,
): Promise<T> {
  if (typeof store.withTransaction === 'function') {
    return await store.withTransaction(callback);
  }
  return await callback((sql, params = []) => store.query(sql, params));
}

export const SCHEMA_BACKFILL_MIGRATIONS = [
  '20260401_backfill_article_categories',
  '20260402_backfill_article_search_content',
  '20260403_backfill_draft_search_content',
  '20260404_backfill_article_search_vector',
] as const;

type SchemaBackfillMigrationName = (typeof SCHEMA_BACKFILL_MIGRATIONS)[number];

async function runOneTimeMigration(
  store: PostgresStoreService,
  lockQuery: QueryExecutor,
  hasDedicatedLockQuery: boolean,
  appliedMigrations: Set<string>,
  name: SchemaBackfillMigrationName,
  migrate: (query: QueryExecutor) => Promise<void>,
) {
  if (appliedMigrations.has(name)) {
    return;
  }

  const execute = async (query: QueryExecutor, checkLock: boolean) => {
    if (checkLock) {
      // Serialize concurrent container startups so the backfill executes once per migration.
      await query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `vanblog_schema_migration:${name}`,
      ]);
      const existing = await query<{ name: string }>(
        'SELECT name FROM vanblog_schema_migrations WHERE name = $1 LIMIT 1',
        [name],
      );
      if (existing.rows?.length) {
        return;
      }
    }
    await migrate(query);
    await query(
      'INSERT INTO vanblog_schema_migrations (name) VALUES ($1) ON CONFLICT (name) DO NOTHING',
      [name],
    );
  };

  if (hasDedicatedLockQuery || typeof store.withTransaction === 'function') {
    await runInLockTransaction(store, lockQuery, hasDedicatedLockQuery, async (txQuery) => {
      await execute(txQuery, true);
    });
  } else {
    await execute(lockQuery, false);
  }
  appliedMigrations.add(name);
}

export const NUMERIC_ID_SEQUENCES = [
  { name: 'vanblog_users_id_seq', table: 'vanblog_users', column: 'id' },
  { name: 'vanblog_articles_id_seq', table: 'vanblog_articles', column: 'id' },
  { name: 'vanblog_drafts_id_seq', table: 'vanblog_drafts', column: 'id' },
  { name: 'vanblog_pipelines_id_seq', table: 'vanblog_pipelines', column: 'id' },
  { name: 'vanblog_categories_id_seq', table: 'vanblog_categories', column: 'id' },
  { name: 'vanblog_documents_id_seq', table: 'vanblog_documents', column: 'id' },
  { name: 'vanblog_moments_id_seq', table: 'vanblog_moments', column: 'id' },
  { name: 'vanblog_comments_id_seq', table: 'vanblog_comments', column: 'id' },
  { name: 'vanblog_article_revisions_id_seq', table: 'vanblog_article_revisions', column: 'id' },
  { name: 'vanblog_content_revisions_id_seq', table: 'vanblog_content_revisions', column: 'id' },
  { name: 'vanblog_series_id_seq', table: 'vanblog_series', column: 'id' },
] as const;

async function ensureSeriesSchema(query: QueryExecutor) {
  await query(`
      CREATE TABLE IF NOT EXISTS vanblog_series (
        id BIGINT PRIMARY KEY,
        slug TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        cover_image TEXT,
        status TEXT NOT NULL DEFAULT 'draft',
        sort_order INTEGER NOT NULL DEFAULT 0,
        version BIGINT NOT NULL DEFAULT 1,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CHECK (char_length(slug) BETWEEN 1 AND 80),
        CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
        CHECK (char_length(btrim(title)) BETWEEN 1 AND 160),
        CHECK (status IN ('draft', 'published', 'archived')),
        CHECK (version > 0)
      )
    `);
  await query(`
      CREATE TABLE IF NOT EXISTS vanblog_series_items (
        series_id BIGINT NOT NULL REFERENCES vanblog_series(id) ON DELETE CASCADE,
        article_id BIGINT NOT NULL,
        position INTEGER NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (series_id, article_id),
        UNIQUE (series_id, position) DEFERRABLE INITIALLY DEFERRED,
        CHECK (article_id > 0),
        CHECK (position > 0)
      )
    `);
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_series_items_article ON vanblog_series_items (article_id, series_id)',
  );
  await query(
    `CREATE INDEX IF NOT EXISTS idx_vanblog_series_published_order ON vanblog_series (sort_order ASC, id ASC) WHERE status = 'published'`,
  );
}

async function ensureReactionSchema(query: QueryExecutor) {
  // article_id intentionally omits a hard FK because article refresh truncates vanblog_articles CASCADE.
  await query(`
      CREATE TABLE IF NOT EXISTS vanblog_article_reactions (
        article_id BIGINT NOT NULL,
        reaction TEXT NOT NULL,
        voter_hash BYTEA NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (article_id, reaction, voter_hash),
        CHECK (article_id > 0),
        CHECK (reaction IN ('like', 'fire', 'idea', 'celebrate')),
        CHECK (octet_length(voter_hash) = 32)
      )
    `);
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_article_reactions_created_article ON vanblog_article_reactions (created_at DESC, article_id)',
  );
}

async function ensureCommentSchema(query: QueryExecutor) {
  await query(`
      CREATE TABLE IF NOT EXISTS vanblog_comments (
        id BIGINT PRIMARY KEY,
        target_type TEXT NOT NULL,
        target_id TEXT NOT NULL,
        parent_id BIGINT,
        root_id BIGINT,
        reply_to_nick TEXT,
        nick TEXT NOT NULL DEFAULT '',
        mail TEXT NOT NULL DEFAULT '',
        link TEXT NOT NULL DEFAULT '',
        content TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'pending',
        is_admin BOOLEAN NOT NULL DEFAULT FALSE,
        pinned BOOLEAN NOT NULL DEFAULT FALSE,
        likes INTEGER NOT NULL DEFAULT 0,
        ip TEXT NOT NULL DEFAULT '',
        ua TEXT NOT NULL DEFAULT '',
        location TEXT NOT NULL DEFAULT '',
        browser TEXT NOT NULL DEFAULT '',
        os TEXT NOT NULL DEFAULT '',
        images TEXT[] NOT NULL DEFAULT ARRAY[]::text[],
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        source_record_id TEXT
      )
    `);
  await query(`
      CREATE TABLE IF NOT EXISTS vanblog_comment_likes (
        comment_id BIGINT NOT NULL,
        actor_hash TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        source_record_id TEXT,
        PRIMARY KEY (comment_id, actor_hash)
      )
    `);
  const indexes = [
    'CREATE INDEX IF NOT EXISTS idx_vanblog_comments_thread ON vanblog_comments (target_type, target_id, status, root_id, created_at)',
    'CREATE INDEX IF NOT EXISTS idx_vanblog_comments_status_created ON vanblog_comments (status, created_at DESC)',
    'CREATE INDEX IF NOT EXISTS idx_vanblog_comments_root ON vanblog_comments (root_id)',
    'CREATE INDEX IF NOT EXISTS idx_vanblog_comments_parent ON vanblog_comments (parent_id)',
    'CREATE INDEX IF NOT EXISTS idx_vanblog_comments_created ON vanblog_comments (created_at DESC, id DESC)',
    'CREATE INDEX IF NOT EXISTS idx_vanblog_comments_content_trgm ON vanblog_comments USING GIN (content gin_trgm_ops)',
    'CREATE INDEX IF NOT EXISTS idx_vanblog_comments_nick_trgm ON vanblog_comments USING GIN (nick gin_trgm_ops)',
    'CREATE INDEX IF NOT EXISTS idx_vanblog_comment_likes_actor_comment ON vanblog_comment_likes (actor_hash, comment_id)',
  ];
  for (const sql of indexes) {
    await query(sql);
  }
}

async function ensureSearchChunksSchema(query: QueryExecutor): Promise<boolean> {
  let pgvectorAvailable = false;
  try {
    await query('CREATE EXTENSION IF NOT EXISTS vector');
    const extCheck = await query(
      `SELECT 1 FROM pg_type WHERE typname = 'halfvec' LIMIT 1`,
    );
    pgvectorAvailable = Array.isArray(extCheck?.rows) && extCheck.rows.length > 0;
  } catch {
    pgvectorAvailable = false;
  }

  await query(`
      CREATE TABLE IF NOT EXISTS vanblog_search_chunks (
        id BIGSERIAL PRIMARY KEY,
        visibility TEXT NOT NULL,
        source_type TEXT NOT NULL,
        source_id TEXT NOT NULL,
        chunk_index INTEGER NOT NULL,
        pathname TEXT,
        title TEXT NOT NULL DEFAULT '',
        heading TEXT,
        heading_anchor TEXT,
        category TEXT,
        categories TEXT[] NOT NULL DEFAULT ARRAY[]::text[],
        tags TEXT[] NOT NULL DEFAULT ARRAY[]::text[],
        content_plain TEXT NOT NULL DEFAULT '',
        search_vector TSVECTOR NOT NULL DEFAULT ''::tsvector,
        content_hash TEXT NOT NULL DEFAULT '',
        embedding_profile TEXT,
        source_created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        source_updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
  await query(
    'ALTER TABLE vanblog_search_chunks ADD COLUMN IF NOT EXISTS embedding_profile TEXT',
  );

  const chunkIndexes = [
    'CREATE UNIQUE INDEX IF NOT EXISTS uq_vanblog_search_chunks_source ON vanblog_search_chunks (visibility, source_type, source_id, chunk_index)',
    'CREATE INDEX IF NOT EXISTS idx_vanblog_search_chunks_vis_type ON vanblog_search_chunks (visibility, source_type, source_updated_at DESC)',
    'CREATE INDEX IF NOT EXISTS idx_vanblog_search_chunks_content_hash ON vanblog_search_chunks (content_hash)',
    'CREATE INDEX IF NOT EXISTS idx_vanblog_search_chunks_vector ON vanblog_search_chunks USING GIN (search_vector)',
    'CREATE INDEX IF NOT EXISTS idx_vanblog_search_chunks_title_trgm ON vanblog_search_chunks USING GIN (title gin_trgm_ops)',
    'CREATE INDEX IF NOT EXISTS idx_vanblog_search_chunks_heading_trgm ON vanblog_search_chunks USING GIN (heading gin_trgm_ops)',
    'CREATE INDEX IF NOT EXISTS idx_vanblog_search_chunks_content_trgm ON vanblog_search_chunks USING GIN (content_plain gin_trgm_ops)',
  ];
  for (const sql of chunkIndexes) {
    await query(sql);
  }

  if (pgvectorAvailable) {
    let targetDimensions = SEARCH_DEFAULT_DIMENSIONS;
    try {
      const settingRes = await query(
        `SELECT (setting_value->>'dimensions')::int AS dimensions FROM vanblog_settings WHERE setting_type = 'search' LIMIT 1`,
      );
      const parsed = Number(settingRes?.rows?.[0]?.dimensions);
      if (
        Number.isInteger(parsed) &&
        parsed >= SEARCH_DIMENSION_MIN &&
        parsed <= SEARCH_DIMENSION_MAX
      ) {
        targetDimensions = parsed;
      }
    } catch {
      // Keep default vector dimensions when search setting is absent or malformed.
    }
    await ensureSearchChunkVectorColumnWithQuery(query, targetDimensions);
  }

  return pgvectorAvailable;
}

async function ensureSearchChunkVectorColumnWithQuery(
  query: QueryExecutor,
  rawDimensions: number,
): Promise<{ pgvectorAvailable: boolean; dimensionsChanged: boolean; dimensions: number }> {
  const dimensions = Math.min(
    SEARCH_DIMENSION_MAX,
    Math.max(SEARCH_DIMENSION_MIN, Math.trunc(rawDimensions || SEARCH_DEFAULT_DIMENSIONS)),
  );

  let pgvectorAvailable = false;
  try {
    const extCheck = await query(
      `SELECT 1 FROM pg_type WHERE typname = 'halfvec' LIMIT 1`,
    );
    pgvectorAvailable = Array.isArray(extCheck?.rows) && extCheck.rows.length > 0;
    if (!pgvectorAvailable) {
      await query('CREATE EXTENSION IF NOT EXISTS vector');
      const retryCheck = await query(
        `SELECT 1 FROM pg_type WHERE typname = 'halfvec' LIMIT 1`,
      );
      pgvectorAvailable = Array.isArray(retryCheck?.rows) && retryCheck.rows.length > 0;
    }
  } catch {
    pgvectorAvailable = false;
  }

  if (!pgvectorAvailable) {
    return { pgvectorAvailable: false, dimensionsChanged: false, dimensions };
  }

  const colCheck = await query(
    `
      SELECT format_type(a.atttypid, a.atttypmod) AS column_type
      FROM pg_attribute a
      JOIN pg_class c ON c.oid = a.attrelid
      WHERE c.relname = 'vanblog_search_chunks'
        AND a.attname = 'embedding'
        AND a.attnum > 0
        AND NOT a.attisdropped
      LIMIT 1
    `,
  );

  const currentType = String(colCheck?.rows?.[0]?.column_type || '').trim();
  const expectedType = `halfvec(${dimensions})`;
  let dimensionsChanged = false;

  if (!currentType) {
    await query(
      `ALTER TABLE vanblog_search_chunks ADD COLUMN IF NOT EXISTS embedding halfvec(${dimensions})`,
    );
  } else if (currentType !== expectedType) {
    await query('DROP INDEX IF EXISTS idx_vanblog_search_chunks_hnsw');
    await query('DROP INDEX IF EXISTS idx_vanblog_search_chunks_hnsw_public');
    await query('DROP INDEX IF EXISTS idx_vanblog_search_chunks_hnsw_admin');
    await query('DROP INDEX IF EXISTS idx_vanblog_search_chunks_pending_embedding');
    await query('ALTER TABLE vanblog_search_chunks DROP COLUMN IF EXISTS embedding');
    await query(`ALTER TABLE vanblog_search_chunks ADD COLUMN embedding halfvec(${dimensions})`);
    await query('UPDATE vanblog_search_chunks SET embedding_profile = NULL');
    dimensionsChanged = true;
  }

  await query('DROP INDEX IF EXISTS idx_vanblog_search_chunks_hnsw');
  await query(
    `CREATE INDEX IF NOT EXISTS idx_vanblog_search_chunks_hnsw_public ON vanblog_search_chunks USING hnsw (embedding halfvec_cosine_ops) WHERE visibility = 'public'`,
  );
  await query(
    `CREATE INDEX IF NOT EXISTS idx_vanblog_search_chunks_hnsw_admin ON vanblog_search_chunks USING hnsw (embedding halfvec_cosine_ops) WHERE visibility = 'admin'`,
  );
  // Created only after the embedding column is ensured because pgvector-less deployments omit that column.
  await query(
    `CREATE INDEX IF NOT EXISTS idx_vanblog_search_chunks_pending_embedding ON vanblog_search_chunks (visibility, source_updated_at DESC, id ASC) WHERE embedding IS NULL`,
  );

  return { pgvectorAvailable: true, dimensionsChanged, dimensions };
}

export async function ensureSearchChunkVectorColumn(
  store: PostgresStoreService,
  rawDimensions: number,
): Promise<{ pgvectorAvailable: boolean; dimensionsChanged: boolean; dimensions: number }> {
  return await ensureSearchChunkVectorColumnWithQuery(
    toStoreQueryExecutor(store),
    rawDimensions,
  );
}

export async function ensureStructuredDataSchema(store: PostgresStoreService) {
  await withSchemaAdvisoryLock(store, async (lockQuery, hasDedicatedLockQuery) => {
    await ensureStructuredDataSchemaUnlocked(store, lockQuery, hasDedicatedLockQuery);
  });
}

async function ensureStructuredDataSchemaUnlocked(
  store: PostgresStoreService,
  query: QueryExecutor,
  hasDedicatedLockQuery: boolean,
) {
  await query('CREATE EXTENSION IF NOT EXISTS pg_trgm');
  for (const sequence of NUMERIC_ID_SEQUENCES) {
    await query(`CREATE SEQUENCE IF NOT EXISTS ${sequence.name} START WITH 1 INCREMENT BY 1`);
  }

  await query(`
      CREATE TABLE IF NOT EXISTS vanblog_users (
        id BIGINT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        password TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        user_type TEXT NOT NULL,
        nickname TEXT,
        permissions JSONB,
        salt TEXT NOT NULL,
        source_record_id TEXT UNIQUE
      )
    `);

  await query(`
      CREATE TABLE IF NOT EXISTS vanblog_settings (
        setting_type TEXT PRIMARY KEY,
        setting_value JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        source_record_id TEXT UNIQUE
      )
    `);

  await query(`
      CREATE TABLE IF NOT EXISTS vanblog_meta (
        singleton_key TEXT PRIMARY KEY,
        links JSONB NOT NULL DEFAULT '[]'::jsonb,
        socials JSONB NOT NULL DEFAULT '[]'::jsonb,
        menus JSONB NOT NULL DEFAULT '[]'::jsonb,
        rewards JSONB NOT NULL DEFAULT '[]'::jsonb,
        about JSONB NOT NULL DEFAULT '{}'::jsonb,
        site_info JSONB NOT NULL DEFAULT '{}'::jsonb,
        viewer INTEGER NOT NULL DEFAULT 0,
        visited INTEGER NOT NULL DEFAULT 0,
        categories JSONB NOT NULL DEFAULT '[]'::jsonb,
        total_word_count INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        source_record_id TEXT UNIQUE
      )
    `);

  await query(`
      CREATE TABLE IF NOT EXISTS vanblog_viewers (
        date TEXT PRIMARY KEY,
        viewer INTEGER NOT NULL DEFAULT 0,
        visited INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        source_record_id TEXT UNIQUE
      )
    `);

  await query(`
      CREATE TABLE IF NOT EXISTS vanblog_visits (
        date TEXT NOT NULL,
        pathname TEXT NOT NULL,
        viewer INTEGER NOT NULL DEFAULT 0,
        visited INTEGER NOT NULL DEFAULT 0,
        last_visited_time TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        source_record_id TEXT UNIQUE,
        PRIMARY KEY (date, pathname)
      )
    `);

  await query(`
      CREATE TABLE IF NOT EXISTS vanblog_articles (
        id BIGINT PRIMARY KEY,
        title TEXT NOT NULL,
        content TEXT NOT NULL DEFAULT '',
        content_format TEXT NOT NULL DEFAULT 'markdown',
        search_content TEXT NOT NULL DEFAULT '',
        category TEXT,
        categories TEXT[] NOT NULL DEFAULT ARRAY[]::text[],
        categories_text TEXT NOT NULL DEFAULT '',
        search_vector TSVECTOR NOT NULL DEFAULT ''::tsvector,
        top_value INTEGER NOT NULL DEFAULT 0,
        hidden BOOLEAN NOT NULL DEFAULT FALSE,
        private_flag BOOLEAN NOT NULL DEFAULT FALSE,
        deleted BOOLEAN NOT NULL DEFAULT FALSE,
        viewer INTEGER NOT NULL DEFAULT 0,
        visited INTEGER NOT NULL DEFAULT 0,
        author TEXT,
        password TEXT,
        pathname TEXT,
        copyright TEXT,
        cover_image TEXT,
        summary TEXT,
        last_visited_time TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        source_record_id TEXT UNIQUE
      )
    `);

  await query(`
      CREATE TABLE IF NOT EXISTS vanblog_article_tags (
        article_id BIGINT NOT NULL REFERENCES vanblog_articles(id) ON DELETE CASCADE,
        tag_name TEXT NOT NULL,
        PRIMARY KEY (article_id, tag_name)
      )
    `);

  await query(`
      CREATE TABLE IF NOT EXISTS vanblog_article_revisions (
        id BIGINT PRIMARY KEY,
        article_id BIGINT NOT NULL,
        title TEXT NOT NULL,
        content TEXT NOT NULL DEFAULT '',
        content_format TEXT NOT NULL DEFAULT 'markdown',
        category TEXT,
        categories TEXT[] NOT NULL DEFAULT ARRAY[]::text[],
        tags TEXT[] NOT NULL DEFAULT ARRAY[]::text[],
        pathname TEXT,
        author TEXT,
        copyright TEXT,
        top_value INTEGER NOT NULL DEFAULT 0,
        hidden BOOLEAN NOT NULL DEFAULT FALSE,
        private_flag BOOLEAN NOT NULL DEFAULT FALSE,
        source TEXT NOT NULL DEFAULT 'update',
        word_count INTEGER NOT NULL DEFAULT 0,
        cover_image TEXT,
        summary TEXT,
        metadata_version INTEGER NOT NULL DEFAULT 1,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

  await query(`
      CREATE TABLE IF NOT EXISTS vanblog_content_revisions (
        id BIGINT PRIMARY KEY,
        entity_type TEXT NOT NULL CHECK (entity_type IN ('draft', 'document')),
        entity_id BIGINT NOT NULL,
        title TEXT NOT NULL,
        content TEXT NOT NULL DEFAULT '',
        content_format TEXT NOT NULL DEFAULT 'markdown',
        category TEXT,
        tags TEXT[] NOT NULL DEFAULT ARRAY[]::text[],
        author TEXT,
        cover_image TEXT,
        summary TEXT,
        source TEXT NOT NULL DEFAULT 'update',
        word_count INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

  await query(`
      CREATE TABLE IF NOT EXISTS vanblog_tags (
        name TEXT PRIMARY KEY,
        article_count INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
  await query(`
      ALTER TABLE vanblog_tags
      ADD COLUMN IF NOT EXISTS public_article_count INTEGER NOT NULL DEFAULT 0
    `);

  await query(`
      CREATE TABLE IF NOT EXISTS vanblog_drafts (
        id BIGINT PRIMARY KEY,
        title TEXT NOT NULL,
        content TEXT NOT NULL DEFAULT '',
        content_format TEXT NOT NULL DEFAULT 'markdown',
        search_content TEXT NOT NULL DEFAULT '',
        tags TEXT[] NOT NULL DEFAULT ARRAY[]::text[],
        author TEXT,
        category TEXT,
        deleted BOOLEAN NOT NULL DEFAULT FALSE,
        scheduled_at TIMESTAMPTZ,
        scheduled_options JSONB,
        schedule_error TEXT,
        cover_image TEXT,
        summary TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        source_record_id TEXT UNIQUE
      )
    `);

  await query(`
      CREATE TABLE IF NOT EXISTS vanblog_custom_pages (
        path TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        page_type TEXT NOT NULL DEFAULT 'file',
        html TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        source_record_id TEXT UNIQUE
      )
    `);

  await query(`
      CREATE TABLE IF NOT EXISTS vanblog_nav_categories (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        description TEXT,
        sort_order INTEGER NOT NULL DEFAULT 0,
        hide BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        source_record_id TEXT UNIQUE
      )
    `);

  await query(`
      CREATE TABLE IF NOT EXISTS vanblog_nav_tools (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        url TEXT NOT NULL,
        logo TEXT,
        category_id TEXT NOT NULL,
        description TEXT,
        sort_order INTEGER NOT NULL DEFAULT 0,
        hide BOOLEAN NOT NULL DEFAULT FALSE,
        use_custom_icon BOOLEAN NOT NULL DEFAULT FALSE,
        custom_icon TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        source_record_id TEXT UNIQUE
      )
    `);

  await query(`
      CREATE TABLE IF NOT EXISTS vanblog_icons (
        name TEXT PRIMARY KEY,
        icon_type TEXT NOT NULL,
        usage TEXT NOT NULL DEFAULT 'social',
        icon_url TEXT NOT NULL,
        icon_url_dark TEXT,
        preset_icon_type TEXT,
        description TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        source_record_id TEXT UNIQUE
      )
    `);

  await query(`
      CREATE TABLE IF NOT EXISTS vanblog_pipelines (
        id BIGINT PRIMARY KEY,
        name TEXT NOT NULL,
        event_type TEXT,
        description TEXT,
        enabled BOOLEAN NOT NULL DEFAULT FALSE,
        deps TEXT[] NOT NULL DEFAULT ARRAY[]::text[],
        event_name TEXT NOT NULL,
        script TEXT NOT NULL DEFAULT '',
        deleted BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        source_record_id TEXT UNIQUE
      )
    `);

  await query(`
      CREATE TABLE IF NOT EXISTS vanblog_tokens (
        token TEXT PRIMARY KEY,
        user_id BIGINT NOT NULL,
        name TEXT,
        expires_in BIGINT NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        disabled BOOLEAN NOT NULL DEFAULT FALSE,
        scopes JSONB,
        last_used_at TIMESTAMPTZ,
        source_record_id TEXT UNIQUE
      )
    `);

  await query(`
      CREATE TABLE IF NOT EXISTS vanblog_statics (
        sign TEXT PRIMARY KEY,
        static_type TEXT NOT NULL,
        storage_type TEXT NOT NULL,
        file_type TEXT,
        real_path TEXT NOT NULL,
        meta JSONB,
        name TEXT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        source_record_id TEXT UNIQUE
      )
    `);

  await query(`
      CREATE TABLE IF NOT EXISTS vanblog_categories (
        id BIGINT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        category_type TEXT NOT NULL DEFAULT 'category',
        private_flag BOOLEAN NOT NULL DEFAULT FALSE,
        password TEXT,
        sort_order INTEGER NOT NULL DEFAULT 0,
        meta JSONB,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        source_record_id TEXT UNIQUE
      )
    `);

  await query(`
      CREATE TABLE IF NOT EXISTS vanblog_documents (
        id BIGINT PRIMARY KEY,
        title TEXT NOT NULL,
        content TEXT NOT NULL DEFAULT '',
        author TEXT,
        parent_id BIGINT,
        library_id BIGINT,
        document_type TEXT NOT NULL DEFAULT 'document',
        path JSONB NOT NULL DEFAULT '[]'::jsonb,
        sort_order INTEGER NOT NULL DEFAULT 0,
        deleted BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        source_record_id TEXT UNIQUE
      )
    `);

  await query(`
      CREATE TABLE IF NOT EXISTS vanblog_moments (
        id BIGINT PRIMARY KEY,
        content TEXT NOT NULL,
        deleted BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        source_record_id TEXT UNIQUE
      )
    `);

  await query(`
      CREATE TABLE IF NOT EXISTS vanblog_mindmaps (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        content TEXT NOT NULL DEFAULT '',
        author TEXT,
        description TEXT NOT NULL DEFAULT '',
        viewer INTEGER NOT NULL DEFAULT 0,
        deleted BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        source_record_id TEXT UNIQUE
      )
    `);

  await ensureCommentSchema(query);
  await ensureSearchChunksSchema(query);
  await ensureSeriesSchema(query);
  await ensureReactionSchema(query);

  await query(
    `ALTER TABLE vanblog_articles ADD COLUMN IF NOT EXISTS categories TEXT[] NOT NULL DEFAULT ARRAY[]::text[]`,
  );
  await query(
    `ALTER TABLE vanblog_articles ADD COLUMN IF NOT EXISTS categories_text TEXT NOT NULL DEFAULT ''`,
  );
  await query(
    `ALTER TABLE vanblog_articles ADD COLUMN IF NOT EXISTS search_vector TSVECTOR NOT NULL DEFAULT ''::tsvector`,
  );
  await query(
    `ALTER TABLE vanblog_articles ADD COLUMN IF NOT EXISTS content_format TEXT NOT NULL DEFAULT 'markdown'`,
  );
  await query(
    `ALTER TABLE vanblog_articles ADD COLUMN IF NOT EXISTS search_content TEXT NOT NULL DEFAULT ''`,
  );
  await query(
    `ALTER TABLE vanblog_article_revisions ADD COLUMN IF NOT EXISTS content_format TEXT NOT NULL DEFAULT 'markdown'`,
  );
  await query(
    `ALTER TABLE vanblog_drafts ADD COLUMN IF NOT EXISTS content_format TEXT NOT NULL DEFAULT 'markdown'`,
  );
  await query(
    `ALTER TABLE vanblog_drafts ADD COLUMN IF NOT EXISTS search_content TEXT NOT NULL DEFAULT ''`,
  );
  await query(
    `ALTER TABLE vanblog_tokens ADD COLUMN IF NOT EXISTS scopes JSONB`,
  );
  await query(
    `ALTER TABLE vanblog_tokens ADD COLUMN IF NOT EXISTS last_used_at TIMESTAMPTZ`,
  );
  await query(
    `ALTER TABLE vanblog_drafts ADD COLUMN IF NOT EXISTS scheduled_at TIMESTAMPTZ`,
  );
  await query(
    `ALTER TABLE vanblog_drafts ADD COLUMN IF NOT EXISTS scheduled_options JSONB`,
  );
  await query(
    `ALTER TABLE vanblog_drafts ADD COLUMN IF NOT EXISTS schedule_error TEXT`,
  );
  await query(`ALTER TABLE vanblog_articles ADD COLUMN IF NOT EXISTS cover_image TEXT`);
  await query(`ALTER TABLE vanblog_articles ADD COLUMN IF NOT EXISTS summary TEXT`);
  await query(`ALTER TABLE vanblog_drafts ADD COLUMN IF NOT EXISTS cover_image TEXT`);
  await query(`ALTER TABLE vanblog_drafts ADD COLUMN IF NOT EXISTS summary TEXT`);
  await query(
    `ALTER TABLE vanblog_article_revisions ADD COLUMN IF NOT EXISTS cover_image TEXT`,
  );
  await query(`ALTER TABLE vanblog_article_revisions ADD COLUMN IF NOT EXISTS summary TEXT`);
  await query(
    `ALTER TABLE vanblog_article_revisions ADD COLUMN IF NOT EXISTS metadata_version INTEGER NOT NULL DEFAULT 1`,
  );
  await query(`
      CREATE TABLE IF NOT EXISTS vanblog_schema_migrations (
        name TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
  const appliedMigrationsResult = await query<{ name: string }>(
    'SELECT name FROM vanblog_schema_migrations',
  );
  const appliedMigrations = new Set<string>(
    (appliedMigrationsResult?.rows || [])
      .map((row) => String(row?.name || '').trim())
      .filter(Boolean),
  );

  await runOneTimeMigration(
    store,
    query,
    hasDedicatedLockQuery,
    appliedMigrations,
    '20260401_backfill_article_categories',
    async (txQuery) => {
      await txQuery(
        `UPDATE vanblog_articles SET categories = ARRAY[category]::text[] WHERE category IS NOT NULL AND category <> '' AND cardinality(categories) = 0`,
      );
    },
  );

  await runOneTimeMigration(
    store,
    query,
    hasDedicatedLockQuery,
    appliedMigrations,
    '20260402_backfill_article_search_content',
    async (txQuery) => {
      await txQuery(
        `UPDATE vanblog_articles SET search_content = content WHERE content_format <> 'html' AND content NOT ILIKE '%html-preview%' AND search_content IS DISTINCT FROM content`,
      );
      await txQuery(
        `UPDATE vanblog_articles SET search_content = '' WHERE content_format = 'html' AND search_content <> ''`,
      );
      const previewArticles = await txQuery<{
        id: number | string;
        content: string;
        content_format: string;
        search_content: string;
      }>(
        `SELECT id, content, content_format, search_content FROM vanblog_articles WHERE content_format <> 'html' AND content ILIKE '%html-preview%'`,
      );
      const updates: Array<{ id: number | string; searchContent: string }> = [];
      for (const row of previewArticles.rows || []) {
        const nextSearchContent = extractSearchableMarkdownContent(row.content, row.content_format);
        if (nextSearchContent !== row.search_content) {
          updates.push({ id: row.id, searchContent: nextSearchContent });
        }
      }
      for (const batch of chunkArray(updates, STRUCTURED_DATA_BATCH_SIZE)) {
        await txQuery(
          `
            UPDATE vanblog_articles AS a
            SET search_content = u.search_content
            FROM unnest($1::bigint[], $2::text[]) AS u(id, search_content)
            WHERE a.id = u.id
          `,
          [batch.map((item) => item.id), batch.map((item) => item.searchContent)],
        );
      }
    },
  );

  await runOneTimeMigration(
    store,
    query,
    hasDedicatedLockQuery,
    appliedMigrations,
    '20260403_backfill_draft_search_content',
    async (txQuery) => {
      await txQuery(
        `UPDATE vanblog_drafts SET search_content = content WHERE content_format <> 'html' AND content NOT ILIKE '%html-preview%' AND search_content IS DISTINCT FROM content`,
      );
      await txQuery(
        `UPDATE vanblog_drafts SET search_content = '' WHERE content_format = 'html' AND search_content <> ''`,
      );
      const previewDrafts = await txQuery<{
        id: number | string;
        content: string;
        content_format: string;
        search_content: string;
      }>(
        `SELECT id, content, content_format, search_content FROM vanblog_drafts WHERE content_format <> 'html' AND content ILIKE '%html-preview%'`,
      );
      const updates: Array<{ id: number | string; searchContent: string }> = [];
      for (const row of previewDrafts.rows || []) {
        const nextSearchContent = extractSearchableMarkdownContent(row.content, row.content_format);
        if (nextSearchContent !== row.search_content) {
          updates.push({ id: row.id, searchContent: nextSearchContent });
        }
      }
      for (const batch of chunkArray(updates, STRUCTURED_DATA_BATCH_SIZE)) {
        await txQuery(
          `
            UPDATE vanblog_drafts AS d
            SET search_content = u.search_content
            FROM unnest($1::bigint[], $2::text[]) AS u(id, search_content)
            WHERE d.id = u.id
          `,
          [batch.map((item) => item.id), batch.map((item) => item.searchContent)],
        );
      }
    },
  );

  await runOneTimeMigration(
    store,
    query,
    hasDedicatedLockQuery,
    appliedMigrations,
    '20260404_backfill_article_search_vector',
    async (txQuery) => {
      await txQuery(`
      UPDATE vanblog_articles
      SET
        categories_text = array_to_string(categories, ' '),
        search_vector = ${getArticleSearchVectorValueSql({
          title: 'title',
          categories: 'categories',
          category: 'category',
          author: 'author',
          content: "CASE WHEN content_format = 'html' THEN '' ELSE search_content END",
        })}
      WHERE
        categories_text IS DISTINCT FROM array_to_string(categories, ' ')
        OR search_vector IS DISTINCT FROM ${getArticleSearchVectorValueSql({
          title: 'title',
          categories: 'categories',
          category: 'category',
          author: 'author',
          content: "CASE WHEN content_format = 'html' THEN '' ELSE search_content END",
        })}
    `);
    },
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_articles_created_at ON vanblog_articles (created_at DESC)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_viewers_created_at ON vanblog_viewers (created_at DESC)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_visits_path_date ON vanblog_visits (pathname, date DESC)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_visits_last_visited ON vanblog_visits (last_visited_time DESC NULLS LAST)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_visits_path_last_seen ON vanblog_visits (pathname, last_visited_time DESC NULLS LAST, date DESC)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_articles_public_list ON vanblog_articles (deleted, hidden, top_value DESC, created_at DESC)',
  );
  await query(`
    CREATE INDEX IF NOT EXISTS idx_articles_public_html_created
      ON vanblog_articles (created_at DESC, id DESC)
      WHERE content_format = 'html'
        AND deleted = FALSE
        AND hidden = FALSE
        AND private_flag = FALSE
  `);
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_articles_pathname ON vanblog_articles (pathname)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_articles_category ON vanblog_articles (category)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_articles_categories ON vanblog_articles USING GIN (categories)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_articles_title_lower ON vanblog_articles (LOWER(title))',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_articles_last_visited ON vanblog_articles (last_visited_time DESC)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_articles_viewer_rank ON vanblog_articles (deleted, viewer DESC, created_at DESC)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_articles_visited_rank ON vanblog_articles (deleted, visited DESC, created_at DESC)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_article_tags_name ON vanblog_article_tags (tag_name, article_id)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_article_revisions_article_created ON vanblog_article_revisions (article_id, created_at DESC, id DESC)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_content_revisions_entity_created ON vanblog_content_revisions (entity_type, entity_id, created_at DESC, id DESC)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_tags_hot ON vanblog_tags (article_count DESC, updated_at DESC)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_categories_sort ON vanblog_categories (sort_order ASC, id ASC)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_drafts_created_at ON vanblog_drafts (deleted, created_at DESC)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_drafts_updated_at ON vanblog_drafts (deleted, updated_at DESC)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_drafts_title_lower ON vanblog_drafts (LOWER(title))',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_drafts_tags ON vanblog_drafts USING GIN (tags)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_drafts_scheduled_due ON vanblog_drafts (scheduled_at ASC) WHERE deleted = FALSE AND scheduled_at IS NOT NULL',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_custom_pages_name_lower ON vanblog_custom_pages (LOWER(name))',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_nav_categories_sort ON vanblog_nav_categories (sort_order ASC, created_at DESC)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_nav_tools_category_sort ON vanblog_nav_tools (category_id, sort_order ASC, created_at DESC)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_icons_usage_created ON vanblog_icons (usage, created_at DESC)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_pipelines_event_name ON vanblog_pipelines (event_name, deleted, enabled)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_pipelines_created ON vanblog_pipelines (deleted, created_at DESC)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_tokens_user_disabled ON vanblog_tokens (user_id, disabled, created_at DESC)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_tokens_record_id ON vanblog_tokens (source_record_id)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_statics_type_updated ON vanblog_statics (static_type, updated_at DESC)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_statics_storage_updated ON vanblog_statics (storage_type, updated_at DESC)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_articles_title_trgm ON vanblog_articles USING GIN (title gin_trgm_ops)',
  );
  await query('DROP INDEX IF EXISTS idx_vanblog_articles_content_trgm');
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_articles_search_content_trgm ON vanblog_articles USING GIN (search_content gin_trgm_ops)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_articles_search_vector ON vanblog_articles USING GIN (search_vector)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_articles_category_trgm ON vanblog_articles USING GIN (category gin_trgm_ops)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_articles_categories_text_trgm ON vanblog_articles USING GIN (categories_text gin_trgm_ops)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_articles_author_trgm ON vanblog_articles USING GIN (author gin_trgm_ops)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_article_tags_name_trgm ON vanblog_article_tags USING GIN (tag_name gin_trgm_ops)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_drafts_title_trgm ON vanblog_drafts USING GIN (title gin_trgm_ops)',
  );
  await query('DROP INDEX IF EXISTS idx_vanblog_drafts_content_trgm');
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_drafts_search_content_trgm ON vanblog_drafts USING GIN (search_content gin_trgm_ops)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_drafts_category_trgm ON vanblog_drafts USING GIN (category gin_trgm_ops)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_custom_pages_name_trgm ON vanblog_custom_pages USING GIN (name gin_trgm_ops)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_custom_pages_path_trgm ON vanblog_custom_pages USING GIN (path gin_trgm_ops)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_nav_categories_name_trgm ON vanblog_nav_categories USING GIN (name gin_trgm_ops)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_nav_tools_name_trgm ON vanblog_nav_tools USING GIN (name gin_trgm_ops)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_nav_tools_desc_trgm ON vanblog_nav_tools USING GIN (description gin_trgm_ops)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_icons_name_trgm ON vanblog_icons USING GIN (name gin_trgm_ops)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_icons_desc_trgm ON vanblog_icons USING GIN (description gin_trgm_ops)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_pipelines_name_trgm ON vanblog_pipelines USING GIN (name gin_trgm_ops)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_pipelines_desc_trgm ON vanblog_pipelines USING GIN (description gin_trgm_ops)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_statics_name_trgm ON vanblog_statics USING GIN (name gin_trgm_ops)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_statics_path_trgm ON vanblog_statics USING GIN (real_path gin_trgm_ops)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_documents_title_trgm ON vanblog_documents USING GIN (title gin_trgm_ops)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_documents_content_trgm ON vanblog_documents USING GIN (content gin_trgm_ops)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_documents_tree_active ON vanblog_documents (deleted, library_id, parent_id, sort_order ASC, created_at DESC)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_moments_content_trgm ON vanblog_moments USING GIN (content gin_trgm_ops)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_moments_active_created ON vanblog_moments (deleted, created_at DESC)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_mindmaps_title_trgm ON vanblog_mindmaps USING GIN (title gin_trgm_ops)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_mindmaps_desc_trgm ON vanblog_mindmaps USING GIN (description gin_trgm_ops)',
  );
  await query(
    'CREATE INDEX IF NOT EXISTS idx_vanblog_mindmaps_active_updated ON vanblog_mindmaps (deleted, updated_at DESC)',
  );
  // Full-text queries already work without dedicated expression indexes.
  // We defer these until the search vectors are materialized into columns,
  // which avoids PostgreSQL immutability limits during bootstrap.
}
