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
import {
  chunkArray,
  runInStoreTransaction,
  STRUCTURED_DATA_BATCH_SIZE,
  STRUCTURED_DATA_PAIR_BATCH_SIZE,
  type QueryExecutor,
} from './structured-data.schema';

export class StructuredDataSystemRepository {
  constructor(
    private readonly store: PostgresStoreService,
    private readonly dedupeRecords: RecordDeduper,
    private readonly ensureSequenceAtLeast: (sequenceName: string, id: any) => Promise<void>,
  ) {}

  async replaceUsers(users: any[]) {
    const prepared = this.dedupeRecords(users, '用户 ID', (user) =>
      String(normalizeNumericId(user?.id) ?? ''),
    )
      .map((user) => {
        if (user?.id === undefined || !user?.name) {
          return null;
        }
        const userId = normalizeNumericId(user.id);
        if (userId === null) {
          return null;
        }
        return {
          id: userId,
          name: user.name,
          password: user.password || '',
          createdAt: asDate(user.createdAt),
          userType: user.type || 'admin',
          nickname: user.nickname || null,
          permissionsJson: JSON.stringify(user.permissions || null),
          salt: user.salt || '',
          sourceRecordId: user._id || null,
        };
      })
      .filter((row): row is NonNullable<typeof row> => row !== null);

    await runInStoreTransaction(this.store, async (query) => {
      await query('TRUNCATE TABLE vanblog_users RESTART IDENTITY CASCADE');
      for (const batch of chunkArray(prepared, STRUCTURED_DATA_BATCH_SIZE)) {
        await query(
          `
            INSERT INTO vanblog_users (
              id, name, password, created_at, user_type, nickname, permissions, salt, source_record_id
            )
            SELECT
              u.id, u.name, u.password, u.created_at, u.user_type, u.nickname,
              u.permissions_json::jsonb, u.salt, u.source_record_id
            FROM unnest(
              $1::bigint[], $2::text[], $3::text[], $4::timestamptz[], $5::text[],
              $6::text[], $7::text[], $8::text[], $9::text[]
            ) AS u(
              id, name, password, created_at, user_type, nickname, permissions_json, salt, source_record_id
            )
          `,
          [
            batch.map((row) => row.id),
            batch.map((row) => row.name),
            batch.map((row) => row.password),
            batch.map((row) => row.createdAt),
            batch.map((row) => row.userType),
            batch.map((row) => row.nickname),
            batch.map((row) => row.permissionsJson),
            batch.map((row) => row.salt),
            batch.map((row) => row.sourceRecordId),
          ],
        );
      }
    });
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


  async deleteUsersExcept(keepIds: number[] = [], query?: QueryExecutor) {
    const exec: QueryExecutor = query ?? ((sql, params) => this.store.query(sql, params));
    if (!keepIds.length) {
      await exec('TRUNCATE TABLE vanblog_users CASCADE');
      return;
    }
    await exec('DELETE FROM vanblog_users WHERE id != ALL($1::bigint[])', [keepIds]);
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
    const prepared = this.dedupeRecords(settings, '设置类型', (setting) => setting?.type)
      .filter((setting) => Boolean(setting?.type))
      .map((setting) => ({
        settingType: setting.type,
        settingValueJson: JSON.stringify(setting.value ?? null),
        createdAt: asDate(setting.createdAt),
        updatedAt: asDate(setting.updatedAt),
        sourceRecordId: setting._id || null,
      }));

    await runInStoreTransaction(this.store, async (query) => {
      await query('TRUNCATE TABLE vanblog_settings CASCADE');
      for (const batch of chunkArray(prepared, STRUCTURED_DATA_BATCH_SIZE)) {
        await query(
          `
            INSERT INTO vanblog_settings (
              setting_type, setting_value, created_at, updated_at, source_record_id
            )
            SELECT
              u.setting_type, u.setting_value_json::jsonb, u.created_at, u.updated_at, u.source_record_id
            FROM unnest(
              $1::text[], $2::text[], $3::timestamptz[], $4::timestamptz[], $5::text[]
            ) AS u(setting_type, setting_value_json, created_at, updated_at, source_record_id)
          `,
          [
            batch.map((row) => row.settingType),
            batch.map((row) => row.settingValueJson),
            batch.map((row) => row.createdAt),
            batch.map((row) => row.updatedAt),
            batch.map((row) => row.sourceRecordId),
          ],
        );
      }
    });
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


  async backfillSettingsFromLegacy(settings: any[]) {
    const prepared = this.dedupeRecords(settings, 'setting type', (setting) => setting?.type)
      .filter((setting) => Boolean(setting?.type))
      .map((setting) => ({
        settingType: setting.type,
        settingValueJson: JSON.stringify(setting.value ?? null),
        createdAt: asDate(setting.createdAt),
        updatedAt: asDate(setting.updatedAt),
        sourceRecordId: setting._id || null,
      }));
    if (!prepared.length) {
      return;
    }

    await runInStoreTransaction(this.store, async (query) => {
      for (const batch of chunkArray(prepared, STRUCTURED_DATA_BATCH_SIZE)) {
        await query(
          `
            INSERT INTO vanblog_settings (
              setting_type, setting_value, created_at, updated_at, source_record_id
            )
            SELECT
              u.setting_type, u.setting_value_json::jsonb, u.created_at, u.updated_at, u.source_record_id
            FROM unnest(
              $1::text[], $2::text[], $3::timestamptz[], $4::timestamptz[], $5::text[]
            ) AS u(setting_type, setting_value_json, created_at, updated_at, source_record_id)
            ON CONFLICT (setting_type) DO NOTHING
          `,
          [
            batch.map((row) => row.settingType),
            batch.map((row) => row.settingValueJson),
            batch.map((row) => row.createdAt),
            batch.map((row) => row.updatedAt),
            batch.map((row) => row.sourceRecordId),
          ],
        );
      }
    });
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
    const meta = Array.isArray(metaRecords) && metaRecords.length ? metaRecords[0] : null;
    await runInStoreTransaction(this.store, async (query) => {
      await query('TRUNCATE TABLE vanblog_meta CASCADE');
      if (!meta) {
        return;
      }
      await query(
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
    });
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


  async deleteAllMeta() {
    await this.store.query('TRUNCATE TABLE vanblog_meta CASCADE');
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
    const prepared = this.dedupeRecords(viewers, '浏览统计日期', (viewer) => viewer?.date)
      .filter((viewer) => Boolean(viewer?.date))
      .map((viewer) => ({
        date: viewer.date,
        viewer: viewer.viewer || 0,
        visited: viewer.visited || 0,
        createdAt: asDate(viewer.createdAt),
        sourceRecordId: viewer._id || null,
      }));

    await runInStoreTransaction(this.store, async (query) => {
      await query('TRUNCATE TABLE vanblog_viewers CASCADE');
      for (const batch of chunkArray(prepared, STRUCTURED_DATA_PAIR_BATCH_SIZE)) {
        await query(
          `
            INSERT INTO vanblog_viewers (
              date, viewer, visited, created_at, source_record_id
            )
            SELECT date, viewer, visited, created_at, source_record_id
            FROM unnest(
              $1::text[], $2::integer[], $3::integer[], $4::timestamptz[], $5::text[]
            ) AS u(date, viewer, visited, created_at, source_record_id)
          `,
          [
            batch.map((row) => row.date),
            batch.map((row) => row.viewer),
            batch.map((row) => row.visited),
            batch.map((row) => row.createdAt),
            batch.map((row) => row.sourceRecordId),
          ],
        );
      }
    });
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


  async deleteAllViewers() {
    await this.store.query('TRUNCATE TABLE vanblog_viewers CASCADE');
  }


  async replaceVisits(visits: any[]) {
    const prepared = this.dedupeRecords(visits, '访问统计键', (visit) =>
      visit?.date && visit?.pathname ? `${visit.date}::${visit.pathname}` : '',
    )
      .filter((visit) => Boolean(visit?.date && visit?.pathname))
      .map((visit) => ({
        date: visit.date,
        pathname: visit.pathname,
        viewer: visit.viewer || 0,
        visited: visit.visited || 0,
        lastVisitedTime: visit.lastVisitedTime ? asDate(visit.lastVisitedTime) : null,
        createdAt: asDate(visit.createdAt),
        sourceRecordId: visit._id || null,
      }));

    await runInStoreTransaction(this.store, async (query) => {
      await query('TRUNCATE TABLE vanblog_visits CASCADE');
      for (const batch of chunkArray(prepared, STRUCTURED_DATA_PAIR_BATCH_SIZE)) {
        await query(
          `
            INSERT INTO vanblog_visits (
              date, pathname, viewer, visited, last_visited_time, created_at, source_record_id
            )
            SELECT
              date, pathname, viewer, visited, last_visited_time, created_at, source_record_id
            FROM unnest(
              $1::text[], $2::text[], $3::integer[], $4::integer[],
              $5::timestamptz[], $6::timestamptz[], $7::text[]
            ) AS u(date, pathname, viewer, visited, last_visited_time, created_at, source_record_id)
          `,
          [
            batch.map((row) => row.date),
            batch.map((row) => row.pathname),
            batch.map((row) => row.viewer),
            batch.map((row) => row.visited),
            batch.map((row) => row.lastVisitedTime),
            batch.map((row) => row.createdAt),
            batch.map((row) => row.sourceRecordId),
          ],
        );
      }
    });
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


  async deleteAllVisits() {
    await this.store.query('TRUNCATE TABLE vanblog_visits CASCADE');
  }


  async replacePipelines(pipelines: any[]) {
    const prepared = this.dedupeRecords(pipelines, '流水线 ID', (pipeline) =>
      String(normalizeNumericId(pipeline?.id) ?? ''),
    )
      .map((pipeline) => {
        if (pipeline?.id === undefined || !pipeline?.name || !pipeline?.eventName) {
          return null;
        }
        const pipelineId = normalizeNumericId(pipeline.id);
        if (pipelineId === null) {
          return null;
        }
        return {
          id: pipelineId,
          name: pipeline.name,
          eventType: pipeline.eventType || null,
          description: pipeline.description || null,
          enabled: Boolean(pipeline.enabled),
          depsJson: JSON.stringify((pipeline.deps || []).filter(Boolean)),
          eventName: pipeline.eventName,
          script: pipeline.script || '',
          deleted: Boolean(pipeline.deleted),
          createdAt: asDate(pipeline.createdAt),
          updatedAt: asDate(pipeline.updatedAt),
          sourceRecordId: pipeline._id || null,
        };
      })
      .filter((row): row is NonNullable<typeof row> => row !== null);

    await runInStoreTransaction(this.store, async (query) => {
      await query('TRUNCATE TABLE vanblog_pipelines CASCADE');
      for (const batch of chunkArray(prepared, STRUCTURED_DATA_BATCH_SIZE)) {
        await query(
          `
            INSERT INTO vanblog_pipelines (
              id, name, event_type, description, enabled, deps, event_name,
              script, deleted, created_at, updated_at, source_record_id
            )
            SELECT
              u.id, u.name, u.event_type, u.description, u.enabled,
              COALESCE(
                (
                  SELECT array_agg(elem ORDER BY ord)
                  FROM jsonb_array_elements_text(u.deps_json::jsonb) WITH ORDINALITY AS d(elem, ord)
                ),
                ARRAY[]::text[]
              ),
              u.event_name, u.script, u.deleted, u.created_at, u.updated_at, u.source_record_id
            FROM unnest(
              $1::bigint[], $2::text[], $3::text[], $4::text[], $5::boolean[], $6::text[],
              $7::text[], $8::text[], $9::boolean[], $10::timestamptz[], $11::timestamptz[], $12::text[]
            ) AS u(
              id, name, event_type, description, enabled, deps_json,
              event_name, script, deleted, created_at, updated_at, source_record_id
            )
          `,
          [
            batch.map((row) => row.id),
            batch.map((row) => row.name),
            batch.map((row) => row.eventType),
            batch.map((row) => row.description),
            batch.map((row) => row.enabled),
            batch.map((row) => row.depsJson),
            batch.map((row) => row.eventName),
            batch.map((row) => row.script),
            batch.map((row) => row.deleted),
            batch.map((row) => row.createdAt),
            batch.map((row) => row.updatedAt),
            batch.map((row) => row.sourceRecordId),
          ],
        );
      }
    });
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
    const prepared = this.dedupeRecords(tokens, 'Token', (token) => token?.token)
      .filter((token) => Boolean(token?.token))
      .map((token) => ({
        token: token.token,
        userId: token.userId || 0,
        name: token.name || null,
        expiresIn: token.expiresIn || 0,
        createdAt: asDate(token.createdAt),
        disabled: Boolean(token.disabled),
        scopesJson: Array.isArray(token.scopes) ? JSON.stringify(token.scopes) : null,
        lastUsedAt: token.lastUsedAt ? asDate(token.lastUsedAt) : null,
        sourceRecordId: token._id || null,
      }));

    await runInStoreTransaction(this.store, async (query) => {
      await query('TRUNCATE TABLE vanblog_tokens CASCADE');
      for (const batch of chunkArray(prepared, STRUCTURED_DATA_BATCH_SIZE)) {
        await query(
          `
            INSERT INTO vanblog_tokens (
              token, user_id, name, expires_in, created_at, disabled, scopes, last_used_at, source_record_id
            )
            SELECT
              u.token, u.user_id, u.name, u.expires_in, u.created_at, u.disabled,
              u.scopes_json::jsonb, u.last_used_at, u.source_record_id
            FROM unnest(
              $1::text[], $2::bigint[], $3::text[], $4::bigint[], $5::timestamptz[],
              $6::boolean[], $7::text[], $8::timestamptz[], $9::text[]
            ) AS u(
              token, user_id, name, expires_in, created_at, disabled, scopes_json, last_used_at, source_record_id
            )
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
            batch.map((row) => row.token),
            batch.map((row) => row.userId),
            batch.map((row) => row.name),
            batch.map((row) => row.expiresIn),
            batch.map((row) => row.createdAt),
            batch.map((row) => row.disabled),
            batch.map((row) => row.scopesJson),
            batch.map((row) => row.lastUsedAt),
            batch.map((row) => row.sourceRecordId),
          ],
        );
      }
    });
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
