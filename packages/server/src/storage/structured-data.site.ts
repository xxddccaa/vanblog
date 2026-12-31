import { PostgresStoreService } from './postgres-store.service';
import {
  asDate,
  normalizeNumericId,
  mapCustomPageRow,
  mapNavCategoryRow,
  mapNavToolRow,
  mapIconRow,
  mapStaticRow,
} from './structured-data.mappers';
import {
  getCustomPageSelectSql,
  getCustomPageSummarySelectSql,
  toLiteralLikePattern,
} from './structured-data.sql';
import type { RecordDeduper } from './structured-data.comments';
import {
  chunkArray,
  runInStoreTransaction,
  STRUCTURED_DATA_BATCH_SIZE,
} from './structured-data.schema';

export class StructuredDataSiteRepository {
  constructor(
    private readonly store: PostgresStoreService,
    private readonly dedupeRecords: RecordDeduper,
  ) {}

  async replaceCustomPages(customPages: any[]) {
    const prepared = this.dedupeRecords(customPages, '自定义页面路径', (page) => page?.path)
      .filter((page) => Boolean(page?.path && page?.name))
      .map((page) => ({
        path: page.path,
        name: page.name,
        pageType: page.type || 'file',
        html: page.html || '',
        createdAt: asDate(page.createdAt),
        updatedAt: asDate(page.updatedAt),
        sourceRecordId: page._id || null,
      }));

    await runInStoreTransaction(this.store, async (query) => {
      await query('TRUNCATE TABLE vanblog_custom_pages CASCADE');
      for (const batch of chunkArray(prepared, STRUCTURED_DATA_BATCH_SIZE)) {
        await query(
          `
            INSERT INTO vanblog_custom_pages (
              path, name, page_type, html, created_at, updated_at, source_record_id
            )
            SELECT path, name, page_type, html, created_at, updated_at, source_record_id
            FROM unnest(
              $1::text[], $2::text[], $3::text[], $4::text[],
              $5::timestamptz[], $6::timestamptz[], $7::text[]
            ) AS u(path, name, page_type, html, created_at, updated_at, source_record_id)
          `,
          [
            batch.map((row) => row.path),
            batch.map((row) => row.name),
            batch.map((row) => row.pageType),
            batch.map((row) => row.html),
            batch.map((row) => row.createdAt),
            batch.map((row) => row.updatedAt),
            batch.map((row) => row.sourceRecordId),
          ],
        );
      }
    });
  }


  async upsertCustomPage(page: any) {
    if (!page?.path || !page?.name) {
      return;
    }
    await this.store.query(
      `
        INSERT INTO vanblog_custom_pages (
          path, name, page_type, html, created_at, updated_at, source_record_id
        ) VALUES ($1,$2,$3,$4,$5,$6,$7)
        ON CONFLICT (path) DO UPDATE SET
          name = EXCLUDED.name,
          page_type = EXCLUDED.page_type,
          html = EXCLUDED.html,
          created_at = EXCLUDED.created_at,
          updated_at = EXCLUDED.updated_at,
          source_record_id = EXCLUDED.source_record_id
      `,
      [
        page.path,
        page.name,
        page.type || 'file',
        page.html || '',
        asDate(page.createdAt),
        asDate(page.updatedAt),
        page._id || null,
      ],
    );
  }


  async getCustomPageByPath(path: string) {
    const result = await this.store.query(
      `
        SELECT *
        FROM vanblog_custom_pages
        WHERE path = $1
        LIMIT 1
      `,
      [path],
    );
    return mapCustomPageRow(result.rows[0]);
  }


  async listCustomPages(includeHtml = false) {
    const selectSql = includeHtml
      ? getCustomPageSelectSql()
      : getCustomPageSummarySelectSql();
    const result = await this.store.query(
      `
        ${selectSql}
        ORDER BY created_at DESC, path ASC
      `,
    );
    return result.rows.map((row) => mapCustomPageRow(row)).filter(Boolean);
  }


  async deleteCustomPageByPath(path: string) {
    await this.store.query('DELETE FROM vanblog_custom_pages WHERE path = $1', [path]);
  }


  async replaceNavCategories(categories: any[]) {
    const prepared = this.dedupeRecords(categories, '导航分类 ID', (category) =>
      String(category?._id || category?.id || ''),
    )
      .map((category) => {
        const id = String(category?._id || category?.id || '');
        if (!id || !category?.name) {
          return null;
        }
        return {
          id,
          name: category.name,
          description: category.description || null,
          sortOrder: category.sort || 0,
          hide: Boolean(category.hide),
          createdAt: asDate(category.createdAt),
          updatedAt: asDate(category.updatedAt),
          sourceRecordId: category._id || null,
        };
      })
      .filter((row): row is NonNullable<typeof row> => row !== null);

    await runInStoreTransaction(this.store, async (query) => {
      await query('TRUNCATE TABLE vanblog_nav_categories CASCADE');
      for (const batch of chunkArray(prepared, STRUCTURED_DATA_BATCH_SIZE)) {
        await query(
          `
            INSERT INTO vanblog_nav_categories (
              id, name, description, sort_order, hide, created_at, updated_at, source_record_id
            )
            SELECT id, name, description, sort_order, hide, created_at, updated_at, source_record_id
            FROM unnest(
              $1::text[], $2::text[], $3::text[], $4::integer[], $5::boolean[],
              $6::timestamptz[], $7::timestamptz[], $8::text[]
            ) AS u(id, name, description, sort_order, hide, created_at, updated_at, source_record_id)
          `,
          [
            batch.map((row) => row.id),
            batch.map((row) => row.name),
            batch.map((row) => row.description),
            batch.map((row) => row.sortOrder),
            batch.map((row) => row.hide),
            batch.map((row) => row.createdAt),
            batch.map((row) => row.updatedAt),
            batch.map((row) => row.sourceRecordId),
          ],
        );
      }
    });
  }


  async upsertNavCategory(category: any) {
    const id = String(category?._id || category?.id || '');
    if (!id || !category?.name) {
      return;
    }
    await this.store.query(
      `
        INSERT INTO vanblog_nav_categories (
          id, name, description, sort_order, hide, created_at, updated_at, source_record_id
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
        ON CONFLICT (id) DO UPDATE SET
          name = EXCLUDED.name,
          description = EXCLUDED.description,
          sort_order = EXCLUDED.sort_order,
          hide = EXCLUDED.hide,
          created_at = EXCLUDED.created_at,
          updated_at = EXCLUDED.updated_at,
          source_record_id = EXCLUDED.source_record_id
      `,
      [
        id,
        category.name,
        category.description || null,
        category.sort || 0,
        Boolean(category.hide),
        asDate(category.createdAt),
        asDate(category.updatedAt),
        category._id || null,
      ],
    );
  }


  async getNavCategoryById(id: string) {
    const result = await this.store.query(
      `
        SELECT
          c.*,
          COUNT(t.id)::int AS tool_count
        FROM vanblog_nav_categories c
        LEFT JOIN vanblog_nav_tools t ON t.category_id = c.id
        WHERE c.id = $1
        GROUP BY c.id, c.name, c.description, c.sort_order, c.hide, c.created_at, c.updated_at, c.source_record_id
        LIMIT 1
      `,
      [id],
    );
    return mapNavCategoryRow(result.rows[0]);
  }


  async getNavCategoryByName(name: string) {
    const result = await this.store.query(
      `
        SELECT *
        FROM vanblog_nav_categories
        WHERE name = $1
        LIMIT 1
      `,
      [name],
    );
    return mapNavCategoryRow(result.rows[0]);
  }


  async listNavCategories() {
    const result = await this.store.query(
      `
        SELECT
          c.*,
          COUNT(t.id)::int AS tool_count
        FROM vanblog_nav_categories c
        LEFT JOIN vanblog_nav_tools t ON t.category_id = c.id
        GROUP BY c.id, c.name, c.description, c.sort_order, c.hide, c.created_at, c.updated_at, c.source_record_id
        ORDER BY c.sort_order ASC, c.created_at DESC
      `,
    );
    return result.rows.map((row) => mapNavCategoryRow(row)).filter(Boolean);
  }


  async getNavCategoriesPaginated(page: number, pageSize: number) {
    const countResult = await this.store.query<{ total: string }>(
      'SELECT COUNT(*)::text AS total FROM vanblog_nav_categories',
    );
    const result = await this.store.query(
      `
        SELECT
          c.*,
          COUNT(t.id)::int AS tool_count
        FROM vanblog_nav_categories c
        LEFT JOIN vanblog_nav_tools t ON t.category_id = c.id
        GROUP BY c.id, c.name, c.description, c.sort_order, c.hide, c.created_at, c.updated_at, c.source_record_id
        ORDER BY c.sort_order ASC, c.created_at DESC
        LIMIT $1 OFFSET $2
      `,
      [pageSize, (page - 1) * pageSize],
    );
    return {
      total: Number(countResult.rows[0]?.total || 0),
      categories: result.rows.map((row) => mapNavCategoryRow(row)).filter(Boolean),
    };
  }


  async deleteNavCategoryById(id: string) {
    await this.store.query('DELETE FROM vanblog_nav_categories WHERE id = $1', [id]);
  }


  async updateNavCategorySorts(
    categories: Array<{ id: string; sort: number }>,
    updatedAt = new Date(),
  ) {
    for (const category of categories || []) {
      if (!category?.id) {
        continue;
      }
      await this.store.query(
        `
          UPDATE vanblog_nav_categories
          SET sort_order = $2, updated_at = $3
          WHERE id = $1
        `,
        [category.id, category.sort || 0, asDate(updatedAt)],
      );
    }
  }


  async countNavToolsByCategory(categoryId: string) {
    const result = await this.store.query<{ total: string }>(
      `
        SELECT COUNT(*)::text AS total
        FROM vanblog_nav_tools
        WHERE category_id = $1
      `,
      [categoryId],
    );
    return Number(result.rows[0]?.total || 0);
  }


  async replaceNavTools(tools: any[]) {
    const prepared = this.dedupeRecords(tools, '导航工具 ID', (tool) =>
      String(tool?._id || tool?.id || ''),
    )
      .map((tool) => {
        const id = String(tool?._id || tool?.id || '');
        if (!id || !tool?.name || !tool?.url || !tool?.categoryId) {
          return null;
        }
        return {
          id,
          name: tool.name,
          url: tool.url,
          logo: tool.logo || null,
          categoryId: tool.categoryId,
          description: tool.description || null,
          sortOrder: tool.sort || 0,
          hide: Boolean(tool.hide),
          useCustomIcon: Boolean(tool.useCustomIcon),
          customIcon: tool.customIcon || null,
          createdAt: asDate(tool.createdAt),
          updatedAt: asDate(tool.updatedAt),
          sourceRecordId: tool._id || null,
        };
      })
      .filter((row): row is NonNullable<typeof row> => row !== null);

    await runInStoreTransaction(this.store, async (query) => {
      await query('TRUNCATE TABLE vanblog_nav_tools CASCADE');
      for (const batch of chunkArray(prepared, STRUCTURED_DATA_BATCH_SIZE)) {
        await query(
          `
            INSERT INTO vanblog_nav_tools (
              id, name, url, logo, category_id, description, sort_order, hide,
              use_custom_icon, custom_icon, created_at, updated_at, source_record_id
            )
            SELECT
              id, name, url, logo, category_id, description, sort_order, hide,
              use_custom_icon, custom_icon, created_at, updated_at, source_record_id
            FROM unnest(
              $1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[],
              $7::integer[], $8::boolean[], $9::boolean[], $10::text[],
              $11::timestamptz[], $12::timestamptz[], $13::text[]
            ) AS u(
              id, name, url, logo, category_id, description, sort_order, hide,
              use_custom_icon, custom_icon, created_at, updated_at, source_record_id
            )
          `,
          [
            batch.map((row) => row.id),
            batch.map((row) => row.name),
            batch.map((row) => row.url),
            batch.map((row) => row.logo),
            batch.map((row) => row.categoryId),
            batch.map((row) => row.description),
            batch.map((row) => row.sortOrder),
            batch.map((row) => row.hide),
            batch.map((row) => row.useCustomIcon),
            batch.map((row) => row.customIcon),
            batch.map((row) => row.createdAt),
            batch.map((row) => row.updatedAt),
            batch.map((row) => row.sourceRecordId),
          ],
        );
      }
    });
  }


  async upsertNavTool(tool: any) {
    const id = String(tool?._id || tool?.id || '');
    if (!id || !tool?.name || !tool?.url || !tool?.categoryId) {
      return;
    }
    await this.store.query(
      `
        INSERT INTO vanblog_nav_tools (
          id, name, url, logo, category_id, description, sort_order, hide,
          use_custom_icon, custom_icon, created_at, updated_at, source_record_id
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
        ON CONFLICT (id) DO UPDATE SET
          name = EXCLUDED.name,
          url = EXCLUDED.url,
          logo = EXCLUDED.logo,
          category_id = EXCLUDED.category_id,
          description = EXCLUDED.description,
          sort_order = EXCLUDED.sort_order,
          hide = EXCLUDED.hide,
          use_custom_icon = EXCLUDED.use_custom_icon,
          custom_icon = EXCLUDED.custom_icon,
          created_at = EXCLUDED.created_at,
          updated_at = EXCLUDED.updated_at,
          source_record_id = EXCLUDED.source_record_id
      `,
      [
        id,
        tool.name,
        tool.url,
        tool.logo || null,
        tool.categoryId,
        tool.description || null,
        tool.sort || 0,
        Boolean(tool.hide),
        Boolean(tool.useCustomIcon),
        tool.customIcon || null,
        asDate(tool.createdAt),
        asDate(tool.updatedAt),
        tool._id || null,
      ],
    );
  }


  async getNavToolById(id: string) {
    const result = await this.store.query(
      `
        SELECT
          t.*,
          c.name AS category_name
        FROM vanblog_nav_tools t
        LEFT JOIN vanblog_nav_categories c ON c.id = t.category_id
        WHERE t.id = $1
        LIMIT 1
      `,
      [id],
    );
    return mapNavToolRow(result.rows[0]);
  }


  async listNavTools() {
    const result = await this.store.query(
      `
        SELECT
          t.*,
          c.name AS category_name
        FROM vanblog_nav_tools t
        LEFT JOIN vanblog_nav_categories c ON c.id = t.category_id
        ORDER BY t.sort_order ASC, t.created_at DESC
      `,
    );
    return result.rows.map((row) => mapNavToolRow(row)).filter(Boolean);
  }


  async getNavToolsPaginated(page: number, pageSize: number) {
    const countResult = await this.store.query<{ total: string }>(
      'SELECT COUNT(*)::text AS total FROM vanblog_nav_tools',
    );
    const result = await this.store.query(
      `
        SELECT
          t.*,
          c.name AS category_name
        FROM vanblog_nav_tools t
        LEFT JOIN vanblog_nav_categories c ON c.id = t.category_id
        ORDER BY t.sort_order ASC, t.created_at DESC
        LIMIT $1 OFFSET $2
      `,
      [pageSize, (page - 1) * pageSize],
    );
    return {
      total: Number(countResult.rows[0]?.total || 0),
      tools: result.rows.map((row) => mapNavToolRow(row)).filter(Boolean),
    };
  }


  async getNavToolsByCategory(categoryId: string) {
    const result = await this.store.query(
      `
        SELECT
          t.*,
          c.name AS category_name
        FROM vanblog_nav_tools t
        LEFT JOIN vanblog_nav_categories c ON c.id = t.category_id
        WHERE t.category_id = $1
        ORDER BY t.sort_order ASC, t.created_at DESC
      `,
      [categoryId],
    );
    return result.rows.map((row) => mapNavToolRow(row)).filter(Boolean);
  }


  async deleteNavToolById(id: string) {
    await this.store.query('DELETE FROM vanblog_nav_tools WHERE id = $1', [id]);
  }


  async updateNavToolSorts(tools: Array<{ id: string; sort: number }>, updatedAt = new Date()) {
    for (const tool of tools || []) {
      if (!tool?.id) {
        continue;
      }
      await this.store.query(
        `
          UPDATE vanblog_nav_tools
          SET sort_order = $2, updated_at = $3
          WHERE id = $1
        `,
        [tool.id, tool.sort || 0, asDate(updatedAt)],
      );
    }
  }


  async replaceIcons(icons: any[]) {
    const prepared = this.dedupeRecords(icons, '图标名称', (icon) => icon?.name)
      .filter((icon) => Boolean(icon?.name && icon?.type && icon?.iconUrl))
      .map((icon) => ({
        name: icon.name,
        iconType: icon.type,
        usage: icon.usage || 'social',
        iconUrl: icon.iconUrl,
        iconUrlDark: icon.iconUrlDark || null,
        presetIconType: icon.presetIconType || null,
        description: icon.description || null,
        createdAt: asDate(icon.createdAt),
        updatedAt: asDate(icon.updatedAt),
        sourceRecordId: icon._id || null,
      }));

    await runInStoreTransaction(this.store, async (query) => {
      await query('TRUNCATE TABLE vanblog_icons CASCADE');
      for (const batch of chunkArray(prepared, STRUCTURED_DATA_BATCH_SIZE)) {
        await query(
          `
            INSERT INTO vanblog_icons (
              name, icon_type, usage, icon_url, icon_url_dark, preset_icon_type, description,
              created_at, updated_at, source_record_id
            )
            SELECT
              name, icon_type, usage, icon_url, icon_url_dark, preset_icon_type, description,
              created_at, updated_at, source_record_id
            FROM unnest(
              $1::text[], $2::text[], $3::text[], $4::text[], $5::text[],
              $6::text[], $7::text[], $8::timestamptz[], $9::timestamptz[], $10::text[]
            ) AS u(
              name, icon_type, usage, icon_url, icon_url_dark, preset_icon_type, description,
              created_at, updated_at, source_record_id
            )
          `,
          [
            batch.map((row) => row.name),
            batch.map((row) => row.iconType),
            batch.map((row) => row.usage),
            batch.map((row) => row.iconUrl),
            batch.map((row) => row.iconUrlDark),
            batch.map((row) => row.presetIconType),
            batch.map((row) => row.description),
            batch.map((row) => row.createdAt),
            batch.map((row) => row.updatedAt),
            batch.map((row) => row.sourceRecordId),
          ],
        );
      }
    });
  }


  async upsertIcon(icon: any) {
    if (!icon?.name || !icon?.type || !icon?.iconUrl) {
      return;
    }
    await this.store.query(
      `
        INSERT INTO vanblog_icons (
          name, icon_type, usage, icon_url, icon_url_dark, preset_icon_type, description,
          created_at, updated_at, source_record_id
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
        ON CONFLICT (name) DO UPDATE SET
          icon_type = EXCLUDED.icon_type,
          usage = EXCLUDED.usage,
          icon_url = EXCLUDED.icon_url,
          icon_url_dark = EXCLUDED.icon_url_dark,
          preset_icon_type = EXCLUDED.preset_icon_type,
          description = EXCLUDED.description,
          created_at = EXCLUDED.created_at,
          updated_at = EXCLUDED.updated_at,
          source_record_id = EXCLUDED.source_record_id
      `,
      [
        icon.name,
        icon.type,
        icon.usage || 'social',
        icon.iconUrl,
        icon.iconUrlDark || null,
        icon.presetIconType || null,
        icon.description || null,
        asDate(icon.createdAt),
        asDate(icon.updatedAt),
        icon._id || null,
      ],
    );
  }


  async getIconByName(name: string) {
    const result = await this.store.query(
      `
        SELECT *
        FROM vanblog_icons
        WHERE name = $1
        LIMIT 1
      `,
      [name],
    );
    return mapIconRow(result.rows[0]);
  }


  async listIcons(usage?: 'nav' | 'social') {
    const params: any[] = [];
    const whereSql = usage ? `WHERE usage = $1` : '';
    if (usage) {
      params.push(usage);
    }
    const result = await this.store.query(
      `
        SELECT *
        FROM vanblog_icons
        ${whereSql}
        ORDER BY created_at DESC, name ASC
      `,
      params,
    );
    return result.rows.map((row) => mapIconRow(row)).filter(Boolean);
  }


  async getIconsPaginated(page: number, pageSize: number, usage?: 'nav' | 'social') {
    const params: any[] = [];
    const clauses: string[] = [];
    if (usage) {
      params.push(usage);
      clauses.push(`usage = $${params.length}`);
    }
    const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const countResult = await this.store.query<{ total: string }>(
      `SELECT COUNT(*)::text AS total FROM vanblog_icons ${whereSql}`,
      params,
    );
    const dataParams = [...params, pageSize, (page - 1) * pageSize];
    const result = await this.store.query(
      `
        SELECT *
        FROM vanblog_icons
        ${whereSql}
        ORDER BY created_at DESC, name ASC
        LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}
      `,
      dataParams,
    );
    return {
      total: Number(countResult.rows[0]?.total || 0),
      icons: result.rows.map((row) => mapIconRow(row)).filter(Boolean),
    };
  }


  async deleteIconByName(name: string) {
    await this.store.query('DELETE FROM vanblog_icons WHERE name = $1', [name]);
  }


  async deleteAllIcons() {
    await this.store.query('TRUNCATE TABLE vanblog_icons CASCADE');
  }


  async replaceStatics(items: any[]) {
    const prepared = this.dedupeRecords(items, '静态资源 sign', (item) => item?.sign)
      .filter((item) => Boolean(item?.sign && item?.realPath && item?.name))
      .map((item) => ({
        sign: item.sign,
        staticType: item.staticType || 'img',
        storageType: item.storageType || 'local',
        fileType: item.fileType || null,
        realPath: item.realPath,
        metaJson: JSON.stringify(item.meta ?? null),
        name: item.name,
        updatedAt: asDate(item.updatedAt),
        sourceRecordId: item._id || null,
      }));

    await runInStoreTransaction(this.store, async (query) => {
      await query('TRUNCATE TABLE vanblog_statics CASCADE');
      for (const batch of chunkArray(prepared, STRUCTURED_DATA_BATCH_SIZE)) {
        await query(
          `
            INSERT INTO vanblog_statics (
              sign, static_type, storage_type, file_type, real_path, meta, name, updated_at, source_record_id
            )
            SELECT
              u.sign, u.static_type, u.storage_type, u.file_type, u.real_path,
              u.meta_json::jsonb, u.name, u.updated_at, u.source_record_id
            FROM unnest(
              $1::text[], $2::text[], $3::text[], $4::text[], $5::text[],
              $6::text[], $7::text[], $8::timestamptz[], $9::text[]
            ) AS u(
              sign, static_type, storage_type, file_type, real_path,
              meta_json, name, updated_at, source_record_id
            )
          `,
          [
            batch.map((row) => row.sign),
            batch.map((row) => row.staticType),
            batch.map((row) => row.storageType),
            batch.map((row) => row.fileType),
            batch.map((row) => row.realPath),
            batch.map((row) => row.metaJson),
            batch.map((row) => row.name),
            batch.map((row) => row.updatedAt),
            batch.map((row) => row.sourceRecordId),
          ],
        );
      }
    });
  }


  async upsertStatic(item: any) {
    if (!item?.sign || !item?.realPath || !item?.name) {
      return;
    }
    await this.store.query(
      `
        INSERT INTO vanblog_statics (
          sign, static_type, storage_type, file_type, real_path, meta, name, updated_at, source_record_id
        ) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9)
        ON CONFLICT (sign) DO UPDATE SET
          static_type = EXCLUDED.static_type,
          storage_type = EXCLUDED.storage_type,
          file_type = EXCLUDED.file_type,
          real_path = EXCLUDED.real_path,
          meta = EXCLUDED.meta,
          name = EXCLUDED.name,
          updated_at = EXCLUDED.updated_at,
          source_record_id = EXCLUDED.source_record_id
      `,
      [
        item.sign,
        item.staticType || 'img',
        item.storageType || 'local',
        item.fileType || null,
        item.realPath,
        JSON.stringify(item.meta ?? null),
        item.name,
        asDate(item.updatedAt),
        item._id || null,
      ],
    );
  }


  async getStaticBySign(sign: string) {
    const result = await this.store.query(
      `
        SELECT *
        FROM vanblog_statics
        WHERE sign = $1
        LIMIT 1
      `,
      [sign],
    );
    return mapStaticRow(result.rows[0]);
  }


  async listStatics(staticType?: string) {
    const params: any[] = [];
    const whereSql = staticType ? 'WHERE static_type = $1' : '';
    if (staticType) {
      params.push(staticType);
    }
    const result = await this.store.query(
      `
        SELECT *
        FROM vanblog_statics
        ${whereSql}
        ORDER BY updated_at DESC, sign ASC
      `,
      params,
    );
    return result.rows.map((row) => mapStaticRow(row)).filter(Boolean);
  }


  async exportStatics() {
    return await this.listStatics();
  }


  async queryStatics(option: {
    staticType?: string;
    page?: number;
    pageSize?: number;
    search?: string;
    storageType?: string;
  }) {
    const params: any[] = [];
    const clauses: string[] = [];
    if (option.staticType) {
      params.push(option.staticType);
      clauses.push(`static_type = $${params.length}`);
    }
    if (option.storageType === 'local' || option.storageType === 'picgo') {
      params.push(option.storageType);
      clauses.push(`storage_type = $${params.length}`);
    }
    const normalizedSearch = typeof option.search === 'string' ? option.search.trim() : '';
    if (normalizedSearch) {
      params.push(toLiteralLikePattern(normalizedSearch));
      clauses.push(`(name ILIKE $${params.length} ESCAPE '\\' OR real_path ILIKE $${params.length} ESCAPE '\\')`);
    }
    const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const countResult = await this.store.query<{ total: string }>(
      `SELECT COUNT(*)::text AS total FROM vanblog_statics ${whereSql}`,
      params,
    );
    const dataParams = [...params];
    let limitSql = '';
    if ((option.pageSize ?? -1) > 0) {
      const safePage = option.page && option.page > 0 ? option.page : 1;
      dataParams.push(option.pageSize);
      dataParams.push((safePage - 1) * option.pageSize);
      limitSql = `LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`;
    }
    const result = await this.store.query(
      `
        SELECT *
        FROM vanblog_statics
        ${whereSql}
        ORDER BY updated_at DESC, sign ASC
        ${limitSql}
      `,
      dataParams,
    );
    return {
      total: Number(countResult.rows[0]?.total || 0),
      items: result.rows.map((row) => mapStaticRow(row)).filter(Boolean),
    };
  }

  async collectImageReferenceTexts(): Promise<string[]> {
    const queries = [
      `SELECT content AS ref_text, cover_image AS ref_extra FROM vanblog_articles WHERE deleted = FALSE`,
      `SELECT content AS ref_text, (COALESCE(cover_image, '') || ' ' || COALESCE(scheduled_options::text, '')) AS ref_extra FROM vanblog_drafts WHERE deleted = FALSE`,
      `SELECT content AS ref_text, NULL::text AS ref_extra FROM vanblog_documents WHERE deleted = FALSE`,
      `SELECT content AS ref_text, NULL::text AS ref_extra FROM vanblog_mindmaps WHERE deleted = FALSE`,
      `SELECT content AS ref_text, NULL::text AS ref_extra FROM vanblog_moments WHERE deleted = FALSE`,
      `SELECT html AS ref_text, NULL::text AS ref_extra FROM vanblog_custom_pages`,
      `SELECT logo AS ref_text, custom_icon AS ref_extra FROM vanblog_nav_tools`,
      `SELECT icon_url AS ref_text, icon_url_dark AS ref_extra FROM vanblog_icons`,
      `SELECT cover_image AS ref_text, NULL::text AS ref_extra FROM vanblog_series`,
      `SELECT content AS ref_text, array_to_string(images, ' ') AS ref_extra FROM vanblog_comments`,
      `SELECT (site_info::text || ' ' || about::text || ' ' || links::text || ' ' || socials::text || ' ' || rewards::text) AS ref_text, NULL::text AS ref_extra FROM vanblog_meta`,
      `SELECT setting_value::text AS ref_text, NULL::text AS ref_extra FROM vanblog_settings`,
    ];
    const texts: string[] = [];
    for (const sql of queries) {
      const res = await this.store.query<{ ref_text: string | null; ref_extra: string | null }>(sql);
      for (const row of res.rows || []) {
        if (row.ref_text) {
          texts.push(row.ref_text);
        }
        if (row.ref_extra) {
          texts.push(row.ref_extra);
        }
      }
    }
    return texts;
  }


  async deleteStaticBySign(sign: string) {
    await this.store.query('DELETE FROM vanblog_statics WHERE sign = $1', [sign]);
  }


  async deleteAllStatics() {
    await this.store.query('TRUNCATE TABLE vanblog_statics CASCADE');
  }

}
