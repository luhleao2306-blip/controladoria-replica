import { z } from "zod";
import { getRuntimeEnv } from "./runtime-env";
import { EMPTY_SETTINGS, operationalSettingsSchema, type OperationalSettings } from "./operational-settings";

export const operationalCompanySchema = z.enum(["w2", "d61", "somus", "lie", "lie-design", "manual-test"]);
type Company = z.infer<typeof operationalCompanySchema>;

export const operationalSettingsPatchSchema = operationalSettingsSchema.partial()
  .extend({ rules: operationalSettingsSchema.shape.rules.strict().partial().optional() })
  .strict()
  .refine(({ rules, ...values }) => Object.keys(values).length > 0 || Object.keys(rules ?? {}).length > 0);

const ready = new WeakMap<object, Promise<unknown>>();
async function database() {
  const db = getRuntimeEnv<{ DB?: { prepare(sql: string): any; batch(statements: any[]): Promise<unknown> } }>()?.DB;
  if (!db) throw new Error("Banco de configurações indisponível.");
  let initialized = ready.get(db);
  if (!initialized) {
    initialized = db.batch([
      db.prepare("CREATE TABLE IF NOT EXISTS operational_settings (user_id TEXT NOT NULL, company TEXT NOT NULL, payload TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(user_id, company))"),
      db.prepare("CREATE TABLE IF NOT EXISTS alert_resolutions (user_id TEXT NOT NULL, company TEXT NOT NULL, alert_id TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(user_id, company, alert_id))"),
    ]).catch(error => { ready.delete(db); throw error; });
    ready.set(db, initialized);
  }
  await initialized;
  return db;
}

const readSettings = (db: Awaited<ReturnType<typeof database>>, userId: string, company: Company) =>
  db.prepare("SELECT payload FROM operational_settings WHERE user_id = ? AND company = ?").bind(userId, company).first() as Promise<{ payload: string } | null>;

export async function readOperationalSettings(userId: string, company: Company) {
  const db = await database();
  const [row, alerts] = await Promise.all([
    readSettings(db, userId, company),
    db.prepare("SELECT alert_id FROM alert_resolutions WHERE user_id = ? AND company = ? ORDER BY updated_at DESC LIMIT 200")
      .bind(userId, company).all(),
  ]);
  return { settings: row ? operationalSettingsSchema.parse(JSON.parse(row.payload)) : EMPTY_SETTINGS,
    resolved: alerts.results.map((r: { alert_id: string }) => r.alert_id) as string[] };
}

export async function writeOperationalSettings(userId: string, company: Company, settings: OperationalSettings) {
  const db = await database();
  await db.prepare("INSERT INTO operational_settings (user_id, company, payload, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, company) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at")
    .bind(userId, company, JSON.stringify(settings), new Date().toISOString()).run();
}

export async function patchOperationalSettings(userId: string, company: Company, patch: z.infer<typeof operationalSettingsPatchSchema>) {
  const db = await database();
  for (let attempt = 0; attempt < 3; attempt++) {
    const row = await readSettings(db, userId, company);
    const previous = row ? operationalSettingsSchema.parse(JSON.parse(row.payload)) : EMPTY_SETTINGS;
    const next = operationalSettingsSchema.parse({ ...previous, ...patch, rules: { ...previous.rules, ...patch.rules } });
    const payload = JSON.stringify(next);
    const at = new Date().toISOString();
    const result = row
      ? await db.prepare("UPDATE operational_settings SET payload=?, updated_at=? WHERE user_id=? AND company=? AND payload=?")
        .bind(payload, at, userId, company, row.payload).run()
      : await db.prepare("INSERT INTO operational_settings (user_id, company, payload, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, company) DO NOTHING")
        .bind(userId, company, payload, at).run();
    if (result.meta.changes === 1) return next;
  }
  throw new Error("As configurações mudaram durante a gravação.");
}

export async function recordAlertResolution(userId: string, company: Company, id: string) {
  const db = await database();
  await db.prepare("INSERT INTO alert_resolutions (user_id, company, alert_id, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, company, alert_id) DO UPDATE SET updated_at = excluded.updated_at")
    .bind(userId, company, id, new Date().toISOString()).run();
}
