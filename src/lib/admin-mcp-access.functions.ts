import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { listMasterLinks, masterScope, pairingCode, pairingCodeHash, previewMasterLink, revokeMasterLink } from "./admin-mcp-access.server";

export const getAdminMcpLinks = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await masterScope(context.userId);
    return listMasterLinks(context.userId);
  });

export const inspectAdminMcpCode = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth])
  .inputValidator(z.object({ code: pairingCode }).strict())
  .handler(async ({ context, data }) => {
    await masterScope(context.userId);
    return previewMasterLink(data.code);
  });

export const connectAdminMcpAccount = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth])
  .inputValidator(z.object({ code: pairingCode, email: z.string().email() }).strict())
  .handler(async ({ context, data }) => {
    const result = await context.supabase.rpc("mcp_admin_approve_link", {
      _code_hash: await pairingCodeHash(data.code), _chat_email: data.email,
    });
    if (result.error?.code === "42501") throw new Error("Entre novamente com o login financeiro para autorizar o vínculo.");
    if (result.error) throw new Error("Não foi possível autorizar a conta do ChatGPT.");
    if (!result.data) throw new Error("Este link já foi usado ou expirou. Solicite outro no ChatGPT.");
    return z.object({ id: z.string().uuid(), chat_email: z.string().email() }).parse(result.data);
  });

export const disconnectAdminMcpAccount = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth])
  .inputValidator(z.object({ id: z.string().uuid() }).strict())
  .handler(async ({ context, data }) => {
    await masterScope(context.userId);
    return revokeMasterLink(context.userId, data.id);
  });
