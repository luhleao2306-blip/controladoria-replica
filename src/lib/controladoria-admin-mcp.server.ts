import { z } from "zod";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { AdminMcpError, linkedMaster, requestMasterLink } from "./admin-mcp-access.server";
import { appearanceSchema, filterPositions, layoutSchema, mergeLayout, overviewPanels, palettes, screenIds, screenPaths, widths } from "./controladoria-appearance";
import { companyKey } from "./platform-access";
import { MANUAL_COMPANY_ID, MANUAL_COMPANY_KEY } from "./manual-company";
import { getRuntimeEnv } from "./runtime-env";
import { backgroundIntegrationSecurity } from "./conta-azul.functions";
import { readReconciliation, requestReconciliation } from "./conta-azul-reconciliation.server";
import { developmentInput, readDevelopmentProject } from "./controladoria-development.server";

const portal = "http://127.0.0.1:5175";
const integration = z.enum(["w2", "somus", "d61", "lie", "lie-design"]);
const companyInput = z.object({ empresa: integration }).strict();
const inviteInput = z.object({
  empresas: z.array(integration).min(1).max(5).refine(items => new Set(items).size === items.length),
  validade_dias: z.number().int().min(1).max(90).nullable().default(7),
  email: z.string().trim().toLowerCase().email().max(254).optional(),
}).strict();
const visualInput = z.object({
  titulo: appearanceSchema.shape.title.optional(),
  paleta: appearanceSchema.shape.palette.optional(),
  layout: layoutSchema.nullable().optional(),
  revisao: z.string().uuid().optional(),
}).strict().refine(input => input.titulo !== undefined || input.paleta !== undefined || input.layout !== undefined);

const read = { readOnlyHint: true };
const write = { readOnlyHint: false, destructiveHint: false };
const empty = { type: "object", properties: {}, additionalProperties: false };
const companySchema = { ...empty, properties: { empresa: { type: "string", enum: integration.options } }, required: ["empresa"] };
const screenList = { type: "array", items: { type: "string", enum: screenIds }, uniqueItems: true, maxItems: screenIds.length };
const screenOptions = { type: ["object", "null"], additionalProperties: false, properties: {
  titulo: { type: ["string", "null"], minLength: 1, maxLength: 60 },
  descricao: { type: ["string", "null"], maxLength: 150 },
  rotulo_menu: { type: ["string", "null"], minLength: 1, maxLength: 32 },
  largura: { type: ["string", "null"], enum: [...widths, null] },
} };
const layoutInputSchema = { type: ["object", "null"], additionalProperties: false,
  description: "Envie apenas os campos que deseja alterar. Use null para restaurar o layout padrão.", properties: {
    largura: { type: "string", enum: widths },
    filtros: { type: "string", enum: filterPositions },
    ordem_menu: { ...screenList, description: "Mova as telas indicadas para o início do menu na ordem informada." },
    telas_ocultas: { ...screenList, items: { type: "string", enum: screenIds.filter(id => id !== "painel" && id !== "configuracoes") }, description: "Telas retiradas do menu. Envie [] para mostrar todas." },
    blocos_painel: { type: "array", items: { type: "string", enum: overviewPanels }, uniqueItems: true, minItems: 1, maxItems: overviewPanels.length,
      description: "Blocos visíveis do Painel Gerencial, na ordem desejada." },
    telas: { type: "object", additionalProperties: false, properties: Object.fromEntries(screenIds.map(screen => [screen, screenOptions])),
      description: "Título, descrição, rótulo no menu e largura por tela. Use null na tela para tirar suas personalizações." },
  },
};

export const adminMcpTools = [
  { name: "solicitar_vinculo_administrativo", description: "Gera um link para a conta OAuth deste chat. Mostre o link para a pessoa abrir, entrar com o login financeiro da Controladoria e confirmar a autorização na página.", inputSchema: empty, annotations: write },
  { name: "admin_listar_empresas", description: "Lista todas as empresas e seus códigos para a conta financeira vinculada.", inputSchema: empty, annotations: read },
  { name: "admin_consultar_codigo", description: "Abre o repositório público de desenvolvimento da Controladoria e lista ou lê arquivos de código e automações por caminho. Para editar, abra um fork do projeto no Codex.", annotations: read, inputSchema: {
    ...empty, properties: { caminho: { type: "string", maxLength: 220 }, linha_inicial: { type: "integer", minimum: 1, maximum: 100000, default: 1 },
      quantidade: { type: "integer", minimum: 1, maximum: 80, default: 60 } },
  } },
  { name: "admin_gerar_convite", description: "Gera um convite de cliente de uso único para as empresas selecionadas. O prazo padrão é 7 dias. Use null para um convite sem vencimento. O e-mail é opcional e restringe o cadastro ao endereço informado.", annotations: write, inputSchema: {
    ...empty, required: ["empresas"], properties: {
      empresas: { type: "array", items: { type: "string", enum: integration.options }, minItems: 1, maxItems: 5, uniqueItems: true },
      validade_dias: { type: ["integer", "null"], minimum: 1, maximum: 90 },
      email: { type: "string", format: "email" },
    },
  } },
  { name: "admin_atualizar_dados", description: "Solicita uma atualização incremental no Conta Azul para a empresa informada. O servidor executa a atualização pela fila normal.", inputSchema: companySchema, annotations: write },
  { name: "admin_consultar_atualizacao", description: "Consulta a fila de atualização, o estado da conexão Conta Azul e quando os dados da empresa foram atualizados.", inputSchema: companySchema, annotations: read },
  { name: "admin_consultar_visual", description: "Consulta título, paleta, layout atual, telas e blocos configuráveis da Controladoria.", inputSchema: empty, annotations: read },
  { name: "admin_alterar_visual", description: "Personaliza as telas da Controladoria para todos os usuários: menu, títulos, descrições, largura, lado dos filtros e blocos do Painel Gerencial. Consulte primeiro admin_consultar_visual e envie a revisão e apenas as mudanças solicitadas.", annotations: write, inputSchema: {
    ...empty, properties: { titulo: { type: "string", minLength: 1, maxLength: 48 }, paleta: { type: "string", enum: palettes }, layout: layoutInputSchema, revisao: { type: "string", format: "uuid" } },
  } },
] as const;

function companyCode(company: { id: string; name: string }) {
  return company.id === MANUAL_COMPANY_ID ? MANUAL_COMPANY_KEY : companyKey(company.name);
}

type Scope = NonNullable<Awaited<ReturnType<typeof linkedMaster>>>;
function getCompany(actor: Scope, code: z.infer<typeof integration>) {
  const matches = actor.companies.filter(company => companyCode(company) === code);
  if (matches.length !== 1) throw new AdminMcpError("Esta empresa precisa ser conferida nas Configurações.");
  return matches[0];
}

async function createInvite(actor: Scope, input: z.infer<typeof inviteInput>) {
  const companyIds = input.empresas.map(key => getCompany(actor, key).id);
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  const token = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
  const expiresAt = input.validade_dias === null ? null : new Date(Date.now() + input.validade_dias * 86_400_000).toISOString();
  const { data, error } = await supabaseAdmin.from("convites").insert({
    token, created_by: actor.userId, company_ids: companyIds, expires_at: expiresAt, email: input.email ?? null,
  }).select("id").single();
  if (error) throw error;
  return { convite_id: data.id, empresas: input.empresas, expira_em: expiresAt, link: `${portal}/login?convite=${token}` };
}

async function integrationState(actor: Scope, key: z.infer<typeof integration>, enqueue: boolean) {
  const company = getCompany(actor, key);
  const { data: connection, error } = await supabaseAdmin.from("conta_azul_connections_safe")
    .select("connection_status,last_sync_at").eq("company_id", company.id).limit(1).maybeSingle();
  if (error) throw error;
  const env = getRuntimeEnv();
  const secret = env?.CONTA_AZUL_SCHEDULER_SECRET ?? process.env.CONTA_AZUL_SCHEDULER_SECRET;
  const flag = { lie: "CONTA_AZUL_LIE_SCHEDULER_ENABLED", "lie-design": "CONTA_AZUL_LIE_DESIGN_SCHEDULER_ENABLED", d61: "CONTA_AZUL_D61_SCHEDULER_ENABLED" } as const;
  const enabled = typeof secret === "string" && secret.length >= 64
    && (key === "w2" || key === "somus" || (env?.[flag[key]] ?? process.env[flag[key]]) === "true");
  if (enqueue && (!enabled || connection?.connection_status !== "connected")) {
    throw new AdminMcpError("A empresa precisa estar conectada ao Conta Azul e com a atualização no servidor ativa.");
  }
  const db = await backgroundIntegrationSecurity.integrationDatabase();
  const row = enqueue ? await requestReconciliation(db, key, company.id) : await readReconciliation(db, key, company.id);
  const scheduler = await db.prepare("SELECT status,error_code FROM integration_scheduler_status WHERE company_key=?").bind(key).first();
  const state = row?.completed_at ? "concluida" : scheduler?.error_code && scheduler?.status === "error" ? "requer_atencao" :
    row?.run_id ? "em_andamento" : row ? "na_fila" : "sem_pedido";
  return {
    empresa: company.name, conexao: connection?.connection_status ?? "disconnected",
    atualizacao_ativa: enabled, status: state, pedido: row?.request_id ?? null,
    solicitada_em: row?.requested_at ?? null, concluida_em: row?.completed_at ?? null,
    ultima_sincronizacao: connection?.last_sync_at ?? null,
  };
}

async function appearance() {
  const { data, error } = await supabaseAdmin.from("controladoria_appearance").select("title,palette,revision,layout").eq("id", 1).single();
  if (error) throw error;
  return data;
}

async function updateAppearance(input: z.infer<typeof visualInput>) {
  const previous = await appearance();
  if (input.revisao && input.revisao !== previous.revision) throw new AdminMcpError("O visual mudou. Consulte a versão atual e tente novamente.");
  const { data, error } = await supabaseAdmin.from("controladoria_appearance")
    .update({ title: input.titulo ?? previous.title, palette: input.paleta ?? previous.palette,
      layout: input.layout === undefined ? previous.layout : mergeLayout(layoutSchema.parse(previous.layout), input.layout), revision: crypto.randomUUID() })
    .eq("id", 1).eq("revision", previous.revision).select("title,palette,revision,layout").maybeSingle();
  if (error) throw error;
  if (!data) throw new AdminMcpError("O visual mudou. Consulte a versão atual e tente novamente.");
  return data;
}

export async function callAdminMcpTool(request: Request, name: (typeof adminMcpTools)[number]["name"], args: unknown) {
  try {
    if (name === "solicitar_vinculo_administrativo") {
      z.object({}).strict().parse(args);
      return { data: await requestMasterLink(request) };
    }
    const actor = await linkedMaster(request);
    if (!actor) throw new AdminMcpError("Abra o link de autorização gerado por solicitar_vinculo_administrativo para usar o login financeiro neste chat.");
    switch (name) {
      case "admin_listar_empresas":
        z.object({}).strict().parse(args);
        return { data: { empresas: actor.companies.map(company => ({ nome: company.name, codigo: companyCode(company) })) } };
      case "admin_consultar_codigo":
        return { data: await readDevelopmentProject(developmentInput.parse(args)) };
      case "admin_gerar_convite":
        return { data: await createInvite(actor, inviteInput.parse(args)) };
      case "admin_atualizar_dados":
      case "admin_consultar_atualizacao":
        return { data: await integrationState(actor, companyInput.parse(args).empresa, name === "admin_atualizar_dados") };
      case "admin_consultar_visual":
        z.object({}).strict().parse(args);
        return { data: { ...await appearance(), telas_disponiveis: screenPaths, blocos_disponiveis: overviewPanels } };
      case "admin_alterar_visual":
        return { data: await updateAppearance(visualInput.parse(args)) };
    }
  } catch (error) {
    if (error instanceof AdminMcpError) return { error: error.message };
    if (error instanceof z.ZodError) return { error: "Confira os valores informados na operação administrativa." };
    return { error: "Não foi possível concluir a operação administrativa. Tente novamente." };
  }
}
