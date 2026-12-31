import { Client } from 'pg';
import { loadDatabaseUrl } from 'src/config';
import { makeSalt } from './crypto';

export const initJwt = async () => {
  const client = new Client({
    connectionString: loadDatabaseUrl(),
  });
  await client.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS vanblog_settings (
        setting_type TEXT PRIMARY KEY,
        setting_value JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        source_record_id TEXT UNIQUE
      )
    `);

    const existing = await client.query<{ setting_value: { secret?: string } }>(
      `
        SELECT setting_value
        FROM vanblog_settings
        WHERE setting_type = 'jwt'
        LIMIT 1
      `,
    );
    const existingSecret = existing.rows[0]?.setting_value?.secret;
    if (existingSecret) {
      return existingSecret;
    }

    // Preserve the signing secret on cold upgrades from legacy vanblog_records storage.
    let migratedSecret: string | undefined;
    let migratedRecordId: string | null = null;
    const legacyTable = await client.query<{ tbl: string | null }>(
      `SELECT to_regclass(format('%I.vanblog_records', current_schema())) AS tbl`,
    );
    if (legacyTable.rows[0]?.tbl) {
      const legacy = await client.query<{
        record_id?: string;
        payload: { _id?: string; value?: { secret?: string } };
      }>(
        `
          SELECT record_id, payload
          FROM vanblog_records
          WHERE collection_name = 'settings' AND payload->>'type' = 'jwt'
          LIMIT 1
        `,
      );
      migratedSecret = legacy.rows[0]?.payload?.value?.secret;
      migratedRecordId =
        legacy.rows[0]?.payload?._id || legacy.rows[0]?.record_id || null;
    }

    const nextSecret = migratedSecret || makeSalt();
    await client.query(
      `
        INSERT INTO vanblog_settings (
          setting_type, setting_value, created_at, updated_at, source_record_id
        )
        VALUES ('jwt', $1::jsonb, NOW(), NOW(), $2)
        ON CONFLICT (setting_type) DO NOTHING
      `,
      [JSON.stringify({ secret: nextSecret }), migratedRecordId],
    );

    const persisted = await client.query<{ setting_value: { secret?: string } }>(
      `
        SELECT setting_value
        FROM vanblog_settings
        WHERE setting_type = 'jwt'
        LIMIT 1
      `,
    );
    return persisted.rows[0]?.setting_value?.secret || nextSecret;
  } finally {
    await client.end();
  }
};
