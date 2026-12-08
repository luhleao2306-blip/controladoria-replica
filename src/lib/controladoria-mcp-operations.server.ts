import { z } from "zod";
import { readContaAzulReadView } from "./conta-azul-read-cache.server";
import { SOMUS_CONTA_AZUL_FIRST_DUE_DATE, contaAzulDate } from "./conta-azul-model";
import { MANUAL_COMPANY_ID, MANUAL_COMPANY_KEY } from "./manual-company";
import {
  operationalCompanySchema, operationalSettingsPatchSchema, patchOperationalSettings, readOperationalSettings,
} from "./operational-settings.server";
import { companyKey } from "./platform-access";
import { getRuntimeEnv } from "./runtime-env";
import { linkedMaster } from "./admin-mcp-access.server";

const companyArgs = z.object({ empresa: operationalCompanySchema }).strict();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
});
const transactionArgs = companyArgs.extend({
  inicio: date, fim: date,
  base: z.enum(["competencia", "vencimento"]),
  tipo: z.enum(["receita", "despesa"]).optional(),
  pagina: z.number().int().min(1).max(10000).default(1),
  limite: z.number().int().min(1).max(50).default(20),
}).refine(input => input.inicio <= input.fim);
const updateArgs = companyArgs.extend({ alteracoes: operationalSettingsPatchSchema });
const actorSchema = z.object({ userId: z.string().uuid(), companies: z.array(z.object({ id: z.string().uuid(), name: z.string() })) });

const companyProperty = { type: "string", enum: operationalCompanySchema.options };
const companyInput = { type: "object", properties: { empresa: companyProperty }, required: ["empresa"], additionalProperties: false };
const amountProperty = { type: ["number", "null"], minimum: 0, maximum: 1e12 };
const dateProperty = { type: "string", format: "date", description: "Informe a data no formato AAAA-MM-DD." };
export const companyMcpTools = [
  {
    name: "consultar_lancamentos",
    description: "Consulta as receitas e despesas de uma empresa autorizada na última leitura confirmada do Conta Azul. Permite filtrar por competência ou vencimento e informa os totais nominais do recorte. As descrições vêm dos lançamentos financeiros.",
    annotations: { readOnlyHint: true },
    inputSchema: { ...companyInput, properties: { ...companyInput.properties, inicio: dateProperty, fim: dateProperty,
      base: { type: "string", enum: ["competencia", "vencimento"] },
      tipo: { type: "string", enum: ["receita", "despesa"] },
      pagina: { type: "integer", minimum: 1, maximum: 10000, default: 1 },
      limite: { type: "integer", minimum: 1, maximum: 50, default: 20 },
    }, required: ["empresa", "inicio", "fim", "base"] },
  },
  {
    name: "consultar_metas_e_alertas",
    description: "Consulta as metas, o orçamento, a margem mínima, as regras e os alertas resolvidos da própria conta para uma empresa autorizada.",
    annotations: { readOnlyHint: true },
    inputSchema: companyInput,
  },
  {
    name: "atualizar_metas_e_alertas",
    description: "Altera na própria conta a meta mensal de receita (revenueTarget), o orçamento de despesas (expenseBudget), a margem mínima em porcentagem (minMargin) e as regras de alerta da empresa autorizada. Envie apenas os campos solicitados. Use null para limpar um valor.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    inputSchema: { ...companyInput, properties: { ...companyInput.properties, alteracoes: {
      type: "object", additionalProperties: false, minProperties: 1, properties: {
        revenueTarget: amountProperty, expenseBudget: amountProperty,
        minMargin: { type: ["number", "null"], minimum: 0, maximum: 100 },
        rules: { type: "object", additionalProperties: false, minProperties: 1, properties: {
          revenue: { type: "boolean" }, expense: { type: "boolean" }, margin: { type: "boolean" }, overdue: { type: "boolean" },
        } },
      },
    } }, required: ["empresa", "alteracoes"] },
  },
] as const;

class McpCompanyError extends Error {}

async function readActor(request: Request) {
  // The Sites OAuth gateway supplies the verified identity. It never comes from tool arguments.
  const email = request.headers.get("oai-authenticated-user-email")?.trim().toLowerCase();
  if (!request.headers.get("oai-authenticated-user-id") || !email) throw new McpCompanyError("Conecte a MCP usando seu e-mail verificado no ChatGPT.");
  const master = await linkedMaster(request);
  if (master) return master;
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin.rpc("mcp_controladoria_context", { _verified_email: email });
  if (error) throw error;
  if (!data) throw new McpCompanyError("Confira se esse e-mail está cadastrado em uma conta ativa da Controladoria.");
  return actorSchema.parse(data);
}

const text = (value: unknown) => typeof value === "string" ? value.slice(0, 240) : null;
async function readTransactions(companyId: string, filters: z.infer<typeof transactionArgs>) {
  if (filters.empresa === MANUAL_COMPANY_KEY) throw new McpCompanyError("Consulte os lançamentos manuais no painel. Esta consulta usa a leitura confirmada do Conta Azul.");
  const db = getRuntimeEnv()?.DB;
  if (!db) throw new Error("Banco indisponível");
  const saved = await readContaAzulReadView(db, companyId);
  if (!saved?.fullyReconciled || !("financialTransactions" in saved)) {
    throw new McpCompanyError("A empresa ainda não tem uma leitura confirmada disponível.");
  }

  const details = new Map(saved.metadata.map(row => [row.external_id, row]));
  const records = [];
  const totals = { receita: 0, despesa: 0 };
  for (const row of saved.financialTransactions) {
    const detail = details.get(row.external_id);
    const meta = detail?.metadata ?? row.metadata;
    if (detail?.source === "conta_azul_archived" || meta?.active === false) continue;
    const due = contaAzulDate(row.due_date);
    if (filters.empresa === "somus" && (!due || due < SOMUS_CONTA_AZUL_FIRST_DUE_DATE)) continue;
    const competence = contaAzulDate(row.competence_date);
    const selectedDate = filters.base === "competencia" ? competence : due;
    if (!selectedDate || selectedDate < filters.inicio || selectedDate > filters.fim) continue;
    const tipo = row.transaction_type === "revenue" ? "receita" : row.transaction_type === "expense" ? "despesa" : null;
    if (!tipo || (filters.tipo && tipo !== filters.tipo)) continue;
    const cents = Math.round(Math.abs(Number(row.amount)) * 100);
    if (row.amount == null || row.amount === "" || !Number.isSafeInteger(cents) || !Number.isSafeInteger(totals[tipo] + cents)) {
      throw new Error("Leitura com lançamento inválido");
    }
    totals[tipo] += cents;
    records.push({ data: selectedDate, tipo, valor_nominal: cents / 100, descricao: text(row.description),
      categoria: text(row.category_name), situacao: text(meta?.sourceStatus ?? row.status),
      vencimento: due, competencia: competence, pagamento: contaAzulDate(row.payment_date),
      saldo_em_aberto: typeof meta?.outstandingAmount === "number" ? meta.outstandingAmount : null,
    });
  }
  records.sort((a, b) => b.data.localeCompare(a.data));
  const offset = (filters.pagina - 1) * filters.limite;
  return { leitura_confirmada_em: saved.confirmedAt, base: filters.base, inicio: filters.inicio, fim: filters.fim,
    quantidade: records.length, totais_nominais: { receitas: totals.receita / 100, despesas: totals.despesa / 100 },
    pagina: filters.pagina, tem_proxima: offset + filters.limite < records.length, lancamentos: records.slice(offset, offset + filters.limite) };
}

export async function callCompanyMcpTool(request: Request, tool: (typeof companyMcpTools)[number]["name"], args: unknown) {
  try {
    const actor = await readActor(request);
    if (tool === "atualizar_metas_e_alertas") {
      const input = updateArgs.parse(args);
      const company = authorizedCompany(actor, input.empresa);
      const settings = await patchOperationalSettings(actor.userId, input.empresa, input.alteracoes);
      return { data: { empresa: company.name, configuracoes: settings } };
    }
    if (tool === "consultar_lancamentos") {
      const input = transactionArgs.parse(args);
      const company = authorizedCompany(actor, input.empresa);
      const result = await readTransactions(company.id, input);
      return { data: { empresa: company.name, ...result } };
    }
    const input = companyArgs.parse(args);
    const company = authorizedCompany(actor, input.empresa);
    const result = await readOperationalSettings(actor.userId, input.empresa);
    return { data: { empresa: company.name, configuracoes: result.settings, alertas_resolvidos: result.resolved } };
  } catch (error) {
    if (error instanceof McpCompanyError) return { error: error.message };
    if (error instanceof z.ZodError) return { error: "Confira a empresa, as datas e os campos informados." };
    return { error: "Não foi possível concluir esta operação. Tente novamente." };
  }
}

function authorizedCompany(actor: z.infer<typeof actorSchema>, key: z.infer<typeof operationalCompanySchema>) {
  const matches = actor.companies.filter(company =>
    (company.id === MANUAL_COMPANY_ID ? MANUAL_COMPANY_KEY : companyKey(company.name)) === key);
  if (matches.length !== 1) throw new McpCompanyError("Esta empresa está indisponível para sua conta.");
  return matches[0];
}
