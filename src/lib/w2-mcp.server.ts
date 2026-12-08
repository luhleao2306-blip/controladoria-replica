import { backgroundOwnerAuthorized, runBackgroundW2 } from "@/lib/conta-azul-background.server";

const portal = "http://127.0.0.1:5175/";
const noArguments = { type: "object", properties: {}, additionalProperties: false };
const tools = [
  { name: "abrir_controladoria", description: "Informa o endereço oficial do painel da Controladoria para a pessoa entrar com sua conta.",
    inputSchema: noArguments, annotations: { readOnlyHint: true } },
  { name: "listar_empresas_autorizadas", description: "Lista as empresas autorizadas para a conta ativa da Controladoria. A identidade vem do e-mail verificado na conexão do ChatGPT.",
    inputSchema: noArguments, annotations: { readOnlyHint: true } },
  { name: "w2_sync_status", description: "Consulta do administrador da automação sobre a autorização e a última importação automática da W2.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false }, annotations: { readOnlyHint: true } },
  { name: "w2_sync_step", description: "Executa uma etapa duravel da importacao Conta Azul da W2. Repita enquanto status=continue. Pare em completed, busy ou erro. Nunca importa outras empresas.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false }, annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false } },
  { name: "somus_sync_status", description: "Confere a autorizacao e a ultima importacao automatica da Somus, separada da W2. Apenas vencimentos desde 01/09/2025.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false }, annotations: { readOnlyHint: true } },
  { name: "somus_sync_step", description: "Executa uma etapa duravel da importacao Conta Azul da Somus. Apenas vencimentos a partir de 01/09/2025 inclusive. Repita enquanto status=continue. Pare em completed, busy ou erro. Nunca importa W2 ou D61.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false }, annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false } },
];

export async function handleW2Mcp(request: Request, oauthScope?: string) {
  const domain = oauthScope !== undefined;
  const available = domain ? tools.filter(tool => tool.name === "abrir_controladoria" || tool.name === "listar_empresas_autorizadas") : tools;
  const json = (value: unknown, status = 200) => Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
  if (request.method === "GET") return new Response(null, { status: 405 });
  if (request.method !== "POST") return new Response(null, { status: 405 });
  const body = await request.text();
  if (body.length > 16_384) return json({ error: "Request too large" }, 413);
  let message: any;
  try { message = JSON.parse(body); } catch { return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }); }
  if (message?.jsonrpc !== "2.0" || typeof message.method !== "string") return json({ jsonrpc: "2.0", id: message?.id ?? null, error: { code: -32600, message: "Invalid request" } });
  const reply = (result: unknown) => json({ jsonrpc: "2.0", id: message.id, result });
  const toolError = (text: string) => reply({ isError: true, content: [{ type: "text", text }] });
  const textResult = (value: object) => reply({ content: [{ type: "text", text: JSON.stringify(value) }] });
  if (message.method === "initialize") return reply({ protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "somus-w2-sync", version: "1.0.0" } });
  if (message.method.startsWith("notifications/")) return new Response(null, { status: 202 });
  if (message.method === "ping") return reply({});
  if (message.method === "server/discover") return reply({ supportedVersions: ["2026-07-28"], capabilities: { tools: {} } });
  if (message.method === "tools/list") {
    const [{ companyMcpTools }, { adminMcpTools }] = await Promise.all([
      import("./controladoria-mcp-operations.server"), import("./controladoria-admin-mcp.server"),
    ]);
    const listing = [...available, ...companyMcpTools, ...adminMcpTools.filter(tool => !domain || tool.name !== "solicitar_vinculo_administrativo")];
    const securitySchemes = [{ type: "oauth2", scopes: [oauthScope] }];
    return reply({ tools: domain ? listing.map(tool => ({ ...tool, securitySchemes, _meta: { securitySchemes } })) : listing });
  }
  if (message.method !== "tools/call") return json({ jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "Method not found" } });
  const toolName = message.params?.name;
  const args = message.params?.arguments ?? {};
  if (typeof toolName === "string" && (toolName.startsWith("admin_") || (!domain && toolName === "solicitar_vinculo_administrativo"))) {
    const { adminMcpTools, callAdminMcpTool } = await import("./controladoria-admin-mcp.server");
    const tool = adminMcpTools.find(tool => tool.name === toolName);
    if (tool) {
      const result = await callAdminMcpTool(request, tool.name, args);
      return result.data ? textResult(result.data) : toolError(result.error);
    }
  }
  if (typeof toolName === "string" && !available.some(tool => tool.name === toolName)) {
    const { callCompanyMcpTool, companyMcpTools } = await import("./controladoria-mcp-operations.server");
    const tool = companyMcpTools.find(tool => tool.name === toolName);
    if (tool) {
      const result = await callCompanyMcpTool(request, tool.name, args);
      return result.data ? textResult(result.data) : toolError(result.error);
    }
  }
  if (!available.some(tool => tool.name === toolName) || typeof args !== "object" || Array.isArray(args) || Object.keys(args).length) {
    return json({ jsonrpc: "2.0", id: message.id, error: { code: -32602, message: "Invalid tool or arguments" } });
  }
  if (toolName === "abrir_controladoria") {
    const [{ companyMcpTools }, { adminMcpTools }] = await Promise.all([
      import("./controladoria-mcp-operations.server"), import("./controladoria-admin-mcp.server"),
    ]);
    return textResult({ painel: portal, ferramentas_disponiveis: companyMcpTools.map(tool => tool.name),
      ferramentas_administrativas: adminMcpTools.filter(tool => !domain || tool.name !== "solicitar_vinculo_administrativo").map(tool => tool.name) });
  }
  if (toolName === "listar_empresas_autorizadas") {
    // Sites authenticates the /mcp transport and supplies these identity headers.
    const email = request.headers.get("oai-authenticated-user-email")?.trim().toLowerCase();
    if (!request.headers.get("oai-authenticated-user-id") || !email) {
      return toolError("Conecte a MCP usando sua conta do ChatGPT com e-mail verificado.");
    }
    try {
      const { linkedMaster } = await import("./admin-mcp-access.server");
      const master = await linkedMaster(request);
      if (master) return textResult({ empresas: master.companies.map(company => company.name), painel: portal });
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data, error } = await supabaseAdmin.rpc("mcp_controladoria_companies", { _verified_email: email });
      if (error) throw error;
      if (!Array.isArray(data)) {
        return toolError("Confira se o e-mail desta conexão está cadastrado em uma conta ativa da Controladoria.");
      }
      return textResult({ empresas: data, painel: portal });
    } catch {
      return toolError("Não foi possível consultar suas empresas agora. Tente novamente.");
    }
  }
  if (!backgroundOwnerAuthorized(request)) return json({ error: "Unauthorized" }, 403);
  try {
    const result = await runBackgroundW2(toolName.endsWith("_status") ? "status" : "step", toolName.startsWith("somus_") ? "somus" : "w2");
    return reply({ content: [{ type: "text", text: JSON.stringify(result) }] });
  } catch {
    // No provider responses, financial descriptions or credentials in MCP errors/logs.
    return toolError("A atualizacao automatica nao foi concluida. Dados anteriores preservados. Confira a autorizacao e tente novamente.");
  }
}
