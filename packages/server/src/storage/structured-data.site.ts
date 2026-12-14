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
} from './structured-data.sql';
import type { RecordDeduper } from './structured-data.comments';

export class StructuredDataSiteRepository {
  constructor(
    private readonly store: PostgresStoreService,
    private readonly dedupeRecords: RecordDeduper,
  ) {}

  async replaceCustomPages(customPages: any[]) {
    await this.store.query('TRUNCATE TABLE vanblog_custom_pages CASCADE');
    for (const page of this.dedupeRecords(customPages, '自定义页面路径', (page) => page?.path)) {
      if (!page?.path || !page?.name) {
        continue;
      }
      await this.store.query(
        `
          INSERT INTO vanblog_custom_pages (
            path, name, page_type, html, created_at, updated_at, source_record_id
          ) VALUES ($1,$2,$3,$4,$5,$6,$7)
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
    await this.store.query('TRUNCATE TABLE vanblog_nav_categories CASCADE');
    for (const category of this.dedupeRecords(categories, '导航分类 ID', (category) =>
      String(category?._id || category?.id || ''),
    )) {
      const id = String(category?._id || category?.id || '');
      if (!id || !category?.name) {
        continue;
      }
      await this.store.query(
        `
          INSERT INTO vanblog_nav_categories (
            id, name, description, sort_order, hide, created_at, updated_at, source_record_id
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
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
    await this.store.query('TRUNCATE TABLE vanblog_nav_tools CASCADE');
    for (const tool of this.dedupeRecords(tools, '导航工具 ID', (tool) =>
      String(tool?._id || tool?.id || ''),
    )) {
      const id = String(tool?._id || tool?.id || '');
      if (!id || !tool?.name || !tool?.url || !tool?.categoryId) {
        continue;
      }
      await this.store.query(
        `
          INSERT INTO vanblog_nav_tools (
            id, name, url, logo, category_id, description, sort_order, hide,
            use_custom_icon, custom_icon, created_at, updated_at, source_record_id
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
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
    await this.store.query('TRUNCATE TABLE vanblog_icons CASCADE');
    for (const icon of this.dedupeRecords(icons, '图标名称', (icon) => icon?.name)) {
      if (!icon?.name || !icon?.type || !icon?.iconUrl) {
        continue;
      }
      await this.store.query(
        `
          INSERT INTO vanblog_icons (
            name, icon_type, usage, icon_url, icon_url_dark, preset_icon_type, description,
            created_at, updated_at, source_record_id
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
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
    await this.store.query('TRUNCATE TABLE vanblog_statics CASCADE');
    for (const item of this.dedupeRecords(items, '静态资源 sign', (item) => item?.sign)) {
      if (!item?.sign || !item?.realPath || !item?.name) {
        continue;
      }
      await this.store.query(
        `
          INSERT INTO vanblog_statics (
            sign, static_type, storage_type, file_type, real_path, meta, name, updated_at, source_record_id
          ) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9)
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


  async queryStatics(option: { staticType?: string; page?: number; pageSize?: number }) {
    const params: any[] = [];
    const clauses: string[] = [];
    if (option.staticType) {
      params.push(option.staticType);
      clauses.push(`static_type = $${params.length}`);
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


  async deleteStaticBySign(sign: string) {
    await this.store.query('DELETE FROM vanblog_statics WHERE sign = $1', [sign]);
  }


  async deleteAllStatics() {
    await this.store.query('TRUNCATE TABLE vanblog_statics CASCADE');
  }

}
