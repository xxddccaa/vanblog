import { PostgresStoreService } from './postgres-store.service';
import {
  asDate,
  normalizeNumericId,
  mapUserRow,
  mapSettingRow,
  mapMetaRow,
  mapViewerRow,
  mapVisitRow,
  mapPipelineRow,
  mapTokenRow,
} from './structured-data.mappers';
import type { RecordDeduper } from './structured-data.comments';

export class StructuredDataSystemRepository {
  constructor(
    private readonly store: PostgresStoreService,
    private readonly dedupeRecords: RecordDeduper,
    private readonly ensureSequenceAtLeast: (sequenceName: string, id: any) => Promise<void>,
  ) {}

  async replaceUsers(users: any[]) {
    await this.store.query('TRUNCATE TABLE vanblog_users RESTART IDENTITY CASCADE');
    for (const user of this.dedupeRecords(users, '用户 ID', (user) =>
      String(normalizeNumericId(user?.id) ?? ''),
    )) {
      if (user?.id === undefined || !user?.name) {
        continue;
      }
      const userId = normalizeNumericId(user.id);
      if (userId === null) {
        continue;
      }
      await this.store.query(
        `
          INSERT INTO vanblog_users (
            id, name, password, created_at, user_type, nickname, permissions, salt, source_record_id
          ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9)
        `,
        [
          userId,
          user.name,
          user.password || '',
          asDate(user.createdAt),
          user.type || 'admin',
          user.nickname || null,
          JSON.stringify(user.permissions || null),
          user.salt || '',
          user._id || null,
        ],
      );
    }
  }


  async upsertUser(user: any) {
    if (user?.id === undefined || !user?.name) {
      return;
    }
    await this.ensureSequenceAtLeast('vanblog_users_id_seq', user.id);
    await this.store.query(
      `
        INSERT INTO vanblog_users (
          id, name, password, created_at, user_type, nickname, permissions, salt, source_record_id
        ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9)
        ON CONFLICT (id) DO UPDATE SET
          name = EXCLUDED.name,
          password = EXCLUDED.password,
          created_at = EXCLUDED.created_at,
          user_type = EXCLUDED.user_type,
          nickname = EXCLUDED.nickname,
          permissions = EXCLUDED.permissions,
          salt = EXCLUDED.salt,
          source_record_id = EXCLUDED.source_record_id
      `,
      [
        user.id,
        user.name,
        user.password || '',
        asDate(user.createdAt),
        user.type || 'admin',
        user.nickname || null,
        JSON.stringify(user.permissions || null),
        user.salt || '',
        user._id || null,
      ],
    );
  }


  async deleteUsersExcept(keepIds: number[] = []) {
    if (!keepIds.length) {
      await this.store.query('TRUNCATE TABLE vanblog_users CASCADE');
      return;
    }
    await this.store.query('DELETE FROM vanblog_users WHERE id != ALL($1::bigint[])', [keepIds]);
  }


  async deleteUserById(id: number) {
    await this.store.query('DELETE FROM vanblog_users WHERE id = $1', [id]);
  }


  async getUserById(id: number) {
    const result = await this.store.query(
      `
        SELECT *
        FROM vanblog_users
        WHERE id = $1
        LIMIT 1
      `,
      [id],
    );
    return mapUserRow(result.rows[0]);
  }


  async getUserByName(name: string) {
    const result = await this.store.query(
      `
        SELECT *
        FROM vanblog_users
        WHERE name = $1
        LIMIT 1
      `,
      [name],
    );
    return mapUserRow(result.rows[0]);
  }


  async getUsersByType(type: string) {
    const result = await this.store.query(
      `
        SELECT *
        FROM vanblog_users
        WHERE user_type = $1
        ORDER BY id ASC
      `,
      [type],
    );
    return result.rows.map((row) => mapUserRow(row)).filter(Boolean);
  }


  async listUsers() {
    const result = await this.store.query(`
      SELECT *
      FROM vanblog_users
      ORDER BY id ASC
    `);
    return result.rows.map((row) => mapUserRow(row)).filter(Boolean);
  }


  async getMaxUserId() {
    const result = await this.store.query<{ max_id: number | null }>(
      `
        SELECT MAX(id) AS max_id
        FROM vanblog_users
      `,
    );
    const value = result.rows[0]?.max_id;
    return value === null || value === undefined ? null : Number(value);
  }


  async replaceSettings(settings: any[]) {
    await this.store.query('TRUNCATE TABLE vanblog_settings CASCADE');
    for (const setting of this.dedupeRecords(settings, '设置类型', (setting) => setting?.type)) {
      if (!setting?.type) {
        continue;
      }
      await this.store.query(
        `
          INSERT INTO vanblog_settings (
            setting_type, setting_value, created_at, updated_at, source_record_id
          ) VALUES ($1,$2::jsonb,$3,$4,$5)
        `,
        [
          setting.type,
          JSON.stringify(setting.value ?? null),
          asDate(setting.createdAt),
          asDate(setting.updatedAt),
          setting._id || null,
        ],
      );
    }
  }


  async upsertSetting(type: string, value: any, sourceRecordId?: string | null) {
    if (!type) {
      return;
    }
    await this.store.query(
      `
        INSERT INTO vanblog_settings (
          setting_type, setting_value, created_at, updated_at, source_record_id
        ) VALUES ($1,$2::jsonb,NOW(),NOW(),$3)
        ON CONFLICT (setting_type) DO UPDATE SET
          setting_value = EXCLUDED.setting_value,
          updated_at = NOW(),
          source_record_id = COALESCE(EXCLUDED.source_record_id, vanblog_settings.source_record_id)
      `,
      [type, JSON.stringify(value ?? null), sourceRecordId || null],
    );
  }


  async deleteAllSettings() {
    await this.store.query('TRUNCATE TABLE vanblog_settings CASCADE');
  }


  async getSetting(type: string) {
    const result = await this.store.query(
      `
        SELECT *
        FROM vanblog_settings
        WHERE setting_type = $1
        LIMIT 1
      `,
      [type],
    );
    return mapSettingRow(result.rows[0]);
  }


  async listSettings() {
    const result = await this.store.query(`
      SELECT *
      FROM vanblog_settings
      ORDER BY setting_type ASC
    `);
    return result.rows.map((row) => mapSettingRow(row)).filter(Boolean);
  }


  async replaceMeta(metaRecords: any[]) {
    await this.store.query('TRUNCATE TABLE vanblog_meta CASCADE');
    const meta = Array.isArray(metaRecords) && metaRecords.length ? metaRecords[0] : null;
    if (!meta) {
      return;
    }
    await this.store.query(
      `
        INSERT INTO vanblog_meta (
          singleton_key, links, socials, menus, rewards, about, site_info,
          viewer, visited, categories, total_word_count, created_at, updated_at, source_record_id
        ) VALUES (
          'default', $1::jsonb, $2::jsonb, $3::jsonb, $4::jsonb, $5::jsonb, $6::jsonb,
          $7, $8, $9::jsonb, $10, $11, $12, $13
        )
      `,
      [
        JSON.stringify(meta.links || []),
        JSON.stringify(meta.socials || []),
        JSON.stringify(meta.menus || []),
        JSON.stringify(meta.rewards || []),
        JSON.stringify(meta.about || {}),
        JSON.stringify(meta.siteInfo || {}),
        meta.viewer || 0,
        meta.visited || 0,
        JSON.stringify(meta.categories || []),
        meta.totalWordCount || 0,
        asDate(meta.createdAt),
        asDate(meta.updatedAt),
        meta._id || null,
      ],
    );
  }


  async upsertMeta(meta: any) {
    if (!meta) {
      await this.store.query('TRUNCATE TABLE vanblog_meta CASCADE');
      return;
    }
    await this.store.query(
      `
        INSERT INTO vanblog_meta (
          singleton_key, links, socials, menus, rewards, about, site_info,
          viewer, visited, categories, total_word_count, created_at, updated_at, source_record_id
        ) VALUES (
          'default', $1::jsonb, $2::jsonb, $3::jsonb, $4::jsonb, $5::jsonb, $6::jsonb,
          $7, $8, $9::jsonb, $10, $11, $12, $13
        )
        ON CONFLICT (singleton_key) DO UPDATE SET
          links = EXCLUDED.links,
          socials = EXCLUDED.socials,
          menus = EXCLUDED.menus,
          rewards = EXCLUDED.rewards,
          about = EXCLUDED.about,
          site_info = EXCLUDED.site_info,
          viewer = EXCLUDED.viewer,
          visited = EXCLUDED.visited,
          categories = EXCLUDED.categories,
          total_word_count = EXCLUDED.total_word_count,
          created_at = EXCLUDED.created_at,
          updated_at = EXCLUDED.updated_at,
          source_record_id = EXCLUDED.source_record_id
      `,
      [
        JSON.stringify(meta.links || []),
        JSON.stringify(meta.socials || []),
        JSON.stringify(meta.menus || []),
        JSON.stringify(meta.rewards || []),
        JSON.stringify(meta.about || {}),
        JSON.stringify(meta.siteInfo || {}),
        meta.viewer || 0,
        meta.visited || 0,
        JSON.stringify(meta.categories || []),
        meta.totalWordCount || 0,
        asDate(meta.createdAt),
        asDate(meta.updatedAt),
        meta._id || null,
      ],
    );
  }


  async getMeta() {
    const result = await this.store.query(
      `
        SELECT *
        FROM vanblog_meta
        WHERE singleton_key = 'default'
        LIMIT 1
      `,
    );
    return mapMetaRow(result.rows[0]);
  }


  async incrementMetaViewer(isNewVisitor: boolean, viewerDelta = 1, visitedDelta?: number) {
    const safeViewerDelta = Math.max(0, Math.trunc(viewerDelta));
    const safeVisitedDelta =
      visitedDelta !== undefined ? Math.max(0, Math.trunc(visitedDelta)) : isNewVisitor ? 1 : 0;
    const result = await this.store.query(
      `
        UPDATE vanblog_meta
        SET
          viewer = COALESCE(viewer, 0) + $1,
          visited = COALESCE(visited, 0) + $2,
          updated_at = NOW()
        WHERE singleton_key = 'default'
        RETURNING *
      `,
      [safeViewerDelta, safeVisitedDelta],
    );
    return mapMetaRow(result.rows[0]);
  }


  async replaceViewers(viewers: any[]) {
    await this.store.query('TRUNCATE TABLE vanblog_viewers CASCADE');
    for (const viewer of this.dedupeRecords(viewers, '浏览统计日期', (viewer) => viewer?.date)) {
      if (!viewer?.date) {
        continue;
      }
      await this.store.query(
        `
          INSERT INTO vanblog_viewers (
            date, viewer, visited, created_at, source_record_id
          ) VALUES ($1,$2,$3,$4,$5)
        `,
        [
          viewer.date,
          viewer.viewer || 0,
          viewer.visited || 0,
          asDate(viewer.createdAt),
          viewer._id || null,
        ],
      );
    }
  }


  async upsertViewer(viewer: any) {
    if (!viewer?.date) {
      return;
    }
    await this.store.query(
      `
        INSERT INTO vanblog_viewers (
          date, viewer, visited, created_at, source_record_id
        ) VALUES ($1,$2,$3,$4,$5)
        ON CONFLICT (date) DO UPDATE SET
          viewer = EXCLUDED.viewer,
          visited = EXCLUDED.visited,
          created_at = EXCLUDED.created_at,
          source_record_id = EXCLUDED.source_record_id
      `,
      [
        viewer.date,
        viewer.viewer || 0,
        viewer.visited || 0,
        asDate(viewer.createdAt),
        viewer._id || null,
      ],
    );
  }


  async getViewerByDate(date: string) {
    const result = await this.store.query(
      `
        SELECT *
        FROM vanblog_viewers
        WHERE date = $1
        LIMIT 1
      `,
      [date],
    );
    return mapViewerRow(result.rows[0]);
  }


  async listViewers() {
    const result = await this.store.query(
      `
        SELECT *
        FROM vanblog_viewers
        ORDER BY date ASC
      `,
    );
    return result.rows.map((row) => mapViewerRow(row)).filter(Boolean);
  }


  async getViewerSeries(dateFrom: string, dateTo: string) {
    const result = await this.store.query(
      `
        SELECT *
        FROM vanblog_viewers
        WHERE date >= $1 AND date <= $2
        ORDER BY date ASC
      `,
      [dateFrom, dateTo],
    );
    return result.rows.map((row) => mapViewerRow(row)).filter(Boolean);
  }


  async replaceVisits(visits: any[]) {
    await this.store.query('TRUNCATE TABLE vanblog_visits CASCADE');
    for (const visit of this.dedupeRecords(visits, '访问统计键', (visit) =>
      visit?.date && visit?.pathname ? `${visit.date}::${visit.pathname}` : '',
    )) {
      if (!visit?.date || !visit?.pathname) {
        continue;
      }
      await this.store.query(
        `
          INSERT INTO vanblog_visits (
            date, pathname, viewer, visited, last_visited_time, created_at, source_record_id
          ) VALUES ($1,$2,$3,$4,$5,$6,$7)
        `,
        [
          visit.date,
          visit.pathname,
          visit.viewer || 0,
          visit.visited || 0,
          visit.lastVisitedTime ? asDate(visit.lastVisitedTime) : null,
          asDate(visit.createdAt),
          visit._id || null,
        ],
      );
    }
  }


  async upsertVisit(visit: any) {
    if (!visit?.date || !visit?.pathname) {
      return;
    }
    await this.store.query(
      `
        INSERT INTO vanblog_visits (
          date, pathname, viewer, visited, last_visited_time, created_at, source_record_id
        ) VALUES ($1,$2,$3,$4,$5,$6,$7)
        ON CONFLICT (date, pathname) DO UPDATE SET
          viewer = EXCLUDED.viewer,
          visited = EXCLUDED.visited,
          last_visited_time = EXCLUDED.last_visited_time,
          created_at = EXCLUDED.created_at,
          source_record_id = EXCLUDED.source_record_id
      `,
      [
        visit.date,
        visit.pathname,
        visit.viewer || 0,
        visit.visited || 0,
        visit.lastVisitedTime ? asDate(visit.lastVisitedTime) : null,
        asDate(visit.createdAt),
        visit._id || null,
      ],
    );
  }


  async getVisitByDateAndPath(date: string, pathname: string) {
    const result = await this.store.query(
      `
        SELECT *
        FROM vanblog_visits
        WHERE date = $1 AND pathname = $2
        LIMIT 1
      `,
      [date, pathname],
    );
    return mapVisitRow(result.rows[0]);
  }


  async getLastVisitByPath(pathname: string) {
    const result = await this.store.query(
      `
        SELECT *
        FROM vanblog_visits
        WHERE pathname = $1
        ORDER BY date DESC, last_visited_time DESC NULLS LAST
        LIMIT 1
      `,
      [pathname],
    );
    return mapVisitRow(result.rows[0]);
  }


  async getLastVisitItem() {
    const result = await this.store.query(
      `
        SELECT *
        FROM vanblog_visits
        WHERE last_visited_time IS NOT NULL
        ORDER BY last_visited_time DESC
        LIMIT 1
      `,
    );
    return mapVisitRow(result.rows[0]);
  }


  async listVisits() {
    const result = await this.store.query(
      `
        SELECT *
        FROM vanblog_visits
        ORDER BY date ASC, pathname ASC
      `,
    );
    return result.rows.map((row) => mapVisitRow(row)).filter(Boolean);
  }


  async replacePipelines(pipelines: any[]) {
    await this.store.query('TRUNCATE TABLE vanblog_pipelines CASCADE');
    for (const pipeline of this.dedupeRecords(pipelines, '流水线 ID', (pipeline) =>
      String(normalizeNumericId(pipeline?.id) ?? ''),
    )) {
      if (pipeline?.id === undefined || !pipeline?.name || !pipeline?.eventName) {
        continue;
      }
      const pipelineId = normalizeNumericId(pipeline.id);
      if (pipelineId === null) {
        continue;
      }
      await this.store.query(
        `
          INSERT INTO vanblog_pipelines (
            id, name, event_type, description, enabled, deps, event_name,
            script, deleted, created_at, updated_at, source_record_id
          ) VALUES ($1,$2,$3,$4,$5,$6::text[],$7,$8,$9,$10,$11,$12)
        `,
        [
          pipelineId,
          pipeline.name,
          pipeline.eventType || null,
          pipeline.description || null,
          Boolean(pipeline.enabled),
          (pipeline.deps || []).filter(Boolean),
          pipeline.eventName,
          pipeline.script || '',
          Boolean(pipeline.deleted),
          asDate(pipeline.createdAt),
          asDate(pipeline.updatedAt),
          pipeline._id || null,
        ],
      );
    }
  }


  async upsertPipeline(pipeline: any) {
    if (pipeline?.id === undefined || !pipeline?.name || !pipeline?.eventName) {
      return;
    }
    await this.ensureSequenceAtLeast('vanblog_pipelines_id_seq', pipeline.id);
    await this.store.query(
      `
        INSERT INTO vanblog_pipelines (
          id, name, event_type, description, enabled, deps, event_name,
          script, deleted, created_at, updated_at, source_record_id
        ) VALUES ($1,$2,$3,$4,$5,$6::text[],$7,$8,$9,$10,$11,$12)
        ON CONFLICT (id) DO UPDATE SET
          name = EXCLUDED.name,
          event_type = EXCLUDED.event_type,
          description = EXCLUDED.description,
          enabled = EXCLUDED.enabled,
          deps = EXCLUDED.deps,
          event_name = EXCLUDED.event_name,
          script = EXCLUDED.script,
          deleted = EXCLUDED.deleted,
          created_at = EXCLUDED.created_at,
          updated_at = EXCLUDED.updated_at,
          source_record_id = EXCLUDED.source_record_id
      `,
      [
        pipeline.id,
        pipeline.name,
        pipeline.eventType || null,
        pipeline.description || null,
        Boolean(pipeline.enabled),
        (pipeline.deps || []).filter(Boolean),
        pipeline.eventName,
        pipeline.script || '',
        Boolean(pipeline.deleted),
        asDate(pipeline.createdAt),
        asDate(pipeline.updatedAt),
        pipeline._id || null,
      ],
    );
  }


  async getPipelineById(id: number, includeDeleted = true) {
    const clauses = ['id = $1'];
    if (!includeDeleted) {
      clauses.push('deleted = FALSE');
    }
    const result = await this.store.query(
      `
        SELECT *
        FROM vanblog_pipelines
        WHERE ${clauses.join(' AND ')}
        LIMIT 1
      `,
      [id],
    );
    return mapPipelineRow(result.rows[0]);
  }


  async getMaxPipelineId() {
    const result = await this.store.query<{ max_id: number | null }>(
      `SELECT MAX(id) AS max_id FROM vanblog_pipelines`,
    );
    const value = result.rows[0]?.max_id;
    return value === null || value === undefined ? null : Number(value);
  }


  async listPipelines(includeDeleted = false) {
    const result = await this.store.query(
      `
        SELECT *
        FROM vanblog_pipelines
        ${includeDeleted ? '' : 'WHERE deleted = FALSE'}
        ORDER BY created_at DESC, id DESC
      `,
    );
    return result.rows.map((row) => mapPipelineRow(row)).filter(Boolean);
  }


  async getPipelinesByEvent(eventName: string) {
    const result = await this.store.query(
      `
        SELECT *
        FROM vanblog_pipelines
        WHERE event_name = $1 AND deleted = FALSE
        ORDER BY created_at DESC, id DESC
      `,
      [eventName],
    );
    return result.rows.map((row) => mapPipelineRow(row)).filter(Boolean);
  }


  async deletePipelineById(id: number) {
    await this.store.query(
      `
        UPDATE vanblog_pipelines
        SET deleted = TRUE, updated_at = NOW()
        WHERE id = $1
      `,
      [id],
    );
  }


  async replaceTokens(tokens: any[]) {
    await this.store.query('TRUNCATE TABLE vanblog_tokens CASCADE');
    for (const token of this.dedupeRecords(tokens, 'Token', (token) => token?.token)) {
      if (!token?.token) {
        continue;
      }
      await this.store.query(
        `
          INSERT INTO vanblog_tokens (
            token, user_id, name, expires_in, created_at, disabled, scopes, last_used_at, source_record_id
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
          ON CONFLICT (token) DO UPDATE SET
            user_id = EXCLUDED.user_id,
            name = EXCLUDED.name,
            expires_in = EXCLUDED.expires_in,
            created_at = EXCLUDED.created_at,
            disabled = EXCLUDED.disabled,
            scopes = EXCLUDED.scopes,
            last_used_at = EXCLUDED.last_used_at,
            source_record_id = EXCLUDED.source_record_id
        `,
        [
          token.token,
          token.userId || 0,
          token.name || null,
          token.expiresIn || 0,
          asDate(token.createdAt),
          Boolean(token.disabled),
          Array.isArray(token.scopes) ? JSON.stringify(token.scopes) : null,
          token.lastUsedAt ? asDate(token.lastUsedAt) : null,
          token._id || null,
        ],
      );
    }
  }


  async upsertToken(tokenItem: any) {
    if (!tokenItem?.token) {
      return;
    }
    await this.store.query(
      `
        INSERT INTO vanblog_tokens (
          token, user_id, name, expires_in, created_at, disabled, scopes, last_used_at, source_record_id
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
        ON CONFLICT (token) DO UPDATE SET
          user_id = EXCLUDED.user_id,
          name = EXCLUDED.name,
          expires_in = EXCLUDED.expires_in,
          created_at = EXCLUDED.created_at,
          disabled = EXCLUDED.disabled,
          scopes = EXCLUDED.scopes,
          last_used_at = EXCLUDED.last_used_at,
          source_record_id = EXCLUDED.source_record_id
      `,
      [
        tokenItem.token,
        tokenItem.userId || 0,
        tokenItem.name || null,
        tokenItem.expiresIn || 0,
        asDate(tokenItem.createdAt),
        Boolean(tokenItem.disabled),
        Array.isArray(tokenItem.scopes) ? JSON.stringify(tokenItem.scopes) : null,
        tokenItem.lastUsedAt ? asDate(tokenItem.lastUsedAt) : null,
        tokenItem._id || null,
      ],
    );
  }


  async listTokens(filters: { userId?: number; disabled?: boolean; name?: string } = {}) {
    const params: any[] = [];
    const clauses: string[] = [];
    if (filters.userId !== undefined) {
      params.push(filters.userId);
      clauses.push(`user_id = $${params.length}`);
    }
    if (filters.disabled !== undefined) {
      params.push(filters.disabled);
      clauses.push(`disabled = $${params.length}`);
    }
    if (filters.name) {
      params.push(filters.name);
      clauses.push(`name = $${params.length}`);
    }
    const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const result = await this.store.query(
      `
        SELECT *
        FROM vanblog_tokens
        ${whereSql}
        ORDER BY created_at DESC
      `,
      params,
    );
    return result.rows.map((row) => mapTokenRow(row)).filter(Boolean);
  }


  async getTokenByToken(token: string) {
    const result = await this.store.query(
      `
        SELECT *
        FROM vanblog_tokens
        WHERE token = $1
        LIMIT 1
      `,
      [token],
    );
    return mapTokenRow(result.rows[0]);
  }


  async getTokenByRecordId(recordId: string) {
    const result = await this.store.query(
      `
        SELECT *
        FROM vanblog_tokens
        WHERE source_record_id = $1
        LIMIT 1
      `,
      [recordId],
    );
    return mapTokenRow(result.rows[0]);
  }


  async updateTokenDisabledByToken(token: string, disabled: boolean) {
    await this.store.query(`UPDATE vanblog_tokens SET disabled = $2 WHERE token = $1`, [
      token,
      disabled,
    ]);
  }


  async updateTokenLastUsedAt(storedToken: string, lastUsedAt: Date) {
    if (!storedToken) {
      return;
    }
    await this.store.query(`UPDATE vanblog_tokens SET last_used_at = $2 WHERE token = $1`, [
      storedToken,
      asDate(lastUsedAt),
    ]);
  }


  async updateTokenDisabledByName(name: string, disabled: boolean) {
    await this.store.query(`UPDATE vanblog_tokens SET disabled = $2 WHERE name = $1`, [
      name,
      disabled,
    ]);
  }


  async updateTokenDisabledByRecordId(recordId: string, disabled: boolean) {
    await this.store.query(`UPDATE vanblog_tokens SET disabled = $2 WHERE source_record_id = $1`, [
      recordId,
      disabled,
    ]);
  }


  async updateTokensDisabledByUserFilters(filters: {
    userId?: number;
    userIdNot?: number;
    disabled?: boolean;
  }) {
    const params: any[] = [];
    const clauses: string[] = [];
    if (filters.disabled !== undefined) {
      params.push(filters.disabled);
      clauses.push(`disabled = $${params.length}`);
    }
    if (filters.userId !== undefined) {
      params.push(filters.userId);
      clauses.push(`user_id = $${params.length}`);
    }
    if (filters.userIdNot !== undefined) {
      params.push(filters.userIdNot);
      clauses.push(`user_id != $${params.length}`);
    }
    if (!clauses.length) {
      return;
    }
    params.push(true);
    await this.store.query(
      `
        UPDATE vanblog_tokens
        SET disabled = $${params.length}
        WHERE ${clauses.join(' AND ')}
      `,
      params,
    );
  }


  async deleteAllTokens() {
    await this.store.query('TRUNCATE TABLE vanblog_tokens CASCADE');
  }

}
