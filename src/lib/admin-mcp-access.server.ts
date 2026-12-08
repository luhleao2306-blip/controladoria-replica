import { z } from "zod";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

export const pairingCode = z.string().trim().toLowerCase().regex(/^[a-f0-9]{32}$/);
const roleScope = z.object({ userId: z.string().uuid(), companies: z.array(z.object({
  id: z.string().uuid(), name: z.string(),
})) });

export class AdminMcpError extends Error {}

export function mcpIdentity(request: Request) {
  const subject = request.headers.get("oai-authenticated-user-id")?.trim();
  const email = request.headers.get("oai-authenticated-user-email")?.trim().toLowerCase();
  return subject && email ? { subject, email } : null;
}

export async function masterScope(userId: string) {
  const { data, error } = await supabaseAdmin.rpc("mcp_admin_master_scope", { _user_id: userId });
  if (error) throw error;
  if (!data) throw new AdminMcpError("Entre com a conta financeira ativa, no perfil administrador master.");
  const result = roleScope.parse(data);
  if (result.userId !== userId) throw new AdminMcpError("A identidade do administrador precisa ser conferida.");
  return result;
}

export async function linkedMaster(request: Request) {
  const identity = mcpIdentity(request);
  if (!identity) return null;
  const { data, error } = await supabaseAdmin.from("mcp_admin_connections")
    .select("admin_id").eq("chat_user_id", identity.subject).eq("chat_email", identity.email).maybeSingle();
  if (error) throw error;
  if (!data?.admin_id) return null;
  try { return await masterScope(data.admin_id); }
  catch (error) { if (error instanceof AdminMcpError) return null; throw error; }
}

export async function pairingCodeHash(code: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(code));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function requestMasterLink(request: Request) {
  const identity = mcpIdentity(request);
  if (!identity) throw new AdminMcpError("Conecte a MCP com uma conta do ChatGPT de e-mail verificado.");
  const code = crypto.randomUUID().replaceAll("-", "");
  const hash = await pairingCodeHash(code);
  const expiresAt = new Date(Date.now() + 15 * 60_000).toISOString();
  const row = { chat_user_id: identity.subject, chat_email: identity.email, code_hash: hash, expires_at: expiresAt };
  const { error: insertError } = await supabaseAdmin.from("mcp_admin_connections")
    .upsert(row, { onConflict: "chat_user_id,chat_email", ignoreDuplicates: true });
  if (insertError) throw insertError;
  const { data, error } = await supabaseAdmin.from("mcp_admin_connections")
    .update({ code_hash: hash, expires_at: expiresAt }).eq("chat_user_id", identity.subject).eq("chat_email", identity.email)
    .is("admin_id", null).select("id").maybeSingle();
  if (error) throw error;
  if (!data) {
    if (await linkedMaster(request)) return { status: "vinculado", email_chatgpt: identity.email };
    throw new AdminMcpError("A vinculação precisa ser removida nas Configurações antes de um novo pedido.");
  }
  return { status: "aguardando_autorizacao", expira_em: expiresAt, email_chatgpt: identity.email,
    link_autorizacao: `http://127.0.0.1:5175/login#mcp=${code}`,
    instrucao: "Abra o link, entre com a conta financeira da Controladoria e confirme a conta do ChatGPT exibida. Volte a este chat após autorizar." };
}

export async function previewMasterLink(code: string) {
  const { data, error } = await supabaseAdmin.from("mcp_admin_connections")
    .select("chat_email").eq("code_hash", await pairingCodeHash(code)).is("admin_id", null)
    .gt("expires_at", new Date().toISOString()).maybeSingle();
  if (error) throw error;
  if (!data) throw new AdminMcpError("Este link já foi usado ou expirou. Solicite outro no ChatGPT.");
  return { email: data.chat_email };
}

export async function listMasterLinks(userId: string) {
  const { data, error } = await supabaseAdmin.from("mcp_admin_connections")
    .select("id,chat_email,approved_at,chat_user_id").eq("admin_id", userId).order("approved_at", { ascending: false });
  if (error) throw error;
  return data.map(({ chat_user_id, ...link }) => ({ ...link, pelo_dominio: chat_user_id.startsWith("domain-mcp:") }));
}

export async function revokeMasterLink(userId: string, id: string) {
  const { error } = await supabaseAdmin.from("mcp_admin_connections").delete().eq("id", id).eq("admin_id", userId);
  if (error) throw error;
  return { ok: true };
}
