import { createReadStream, existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createGunzip } from 'node:zlib';
import { createInterface } from 'node:readline';
import { randomBytes } from 'node:crypto';

const folder = new URL('../dados/', import.meta.url);
const manifest = new URL('snapshot.json', folder);
export const tables = ['companies', 'financial_transactions', 'financial_transactions_raw'];
const hasPrivateSnapshot = existsSync(manifest);
const created = new Date();
const timestamp = created.toISOString();
const month = new Date(Date.UTC(created.getUTCFullYear(), created.getUTCMonth(), 10)).toISOString().slice(0, 10);
const synthetic = { companies: [], financial_transactions: [], financial_transactions_raw: [] };

if (!hasPrivateSnapshot) {
  for (const [index, name] of ['W2 Demonstração', 'Somus Demonstração', 'D61 Demonstração'].entries()) {
    const company = { id: `b1000000-0000-4000-8000-00000000000${index + 1}`, name, status: 'active', created_at: timestamp, updated_at: timestamp };
    synthetic.companies.push(company);
    for (const [offset, type] of ['revenue','expense'].entries()) {
      const sample = index * 2 + offset + 1;
      const externalId = `replica-demo-${sample}`;
      synthetic.financial_transactions.push({ id: `b2000000-0000-4000-8000-00000000000${sample}`, external_id: externalId,
        company_id: company.id, description: type === 'revenue' ? 'Receita fictícia' : 'Despesa fictícia',
        transaction_type: type, amount: (index + 1) * (type === 'revenue' ? 2500 : 900), accounting_basis: 'accrual',
        category_name: type === 'revenue' ? 'Serviços de demonstração' : 'Custos de demonstração',
        competence_date: month, due_date: month, payment_date: month, status: 'paid', created_at: timestamp, updated_at: timestamp });
      synthetic.financial_transactions_raw.push({ id: `b3000000-0000-4000-8000-00000000000${sample}`, external_id: externalId,
        company_id: company.id, source: 'conta_azul', raw_payload: { __somus_meta: { detailComplete: true } }, created_at: timestamp, imported_at: timestamp });
    }
  }
}

export const snapshot = hasPrivateSnapshot ? JSON.parse(readFileSync(manifest, 'utf8')) : {
  demo: true, finishedAt: timestamp, counts: Object.fromEntries(tables.map(table => [table, synthetic[table].length])),
};

export async function* snapshotRows(table) {
  if (!tables.includes(table)) throw new Error('Tabela da cópia desconhecida.');
  if (snapshot.demo) {
    yield* synthetic[table];
    return;
  }
  const input = createReadStream(fileURLToPath(new URL(`${table}.jsonl.gz`, folder)));
  const gunzip = createGunzip();
  input.on('error', error => gunzip.destroy(error));
  const lines = createInterface({ input: input.pipe(gunzip), crlfDelay: Infinity });
  let count = 0;
  for await (const line of lines) { count++; yield JSON.parse(line); }
  if (count !== snapshot.counts[table]) throw new Error(`A cópia de ${table} está incompleta.`);
}

export async function* snapshotInserts() {
  for (const table of tables) {
    let rows = [];
    const insert = () => {
      const delimiter = `$data_${randomBytes(16).toString('hex')}$`;
      return `INSERT INTO public.${table} SELECT * FROM jsonb_populate_recordset(NULL::public.${table}, ${delimiter}${JSON.stringify(rows)}${delimiter}::jsonb);\n`;
    };
    for await (const row of snapshotRows(table)) {
      rows.push(row);
      if (rows.length === 250) { yield insert(); rows = []; }
    }
    if (rows.length) yield insert();
  }
}
