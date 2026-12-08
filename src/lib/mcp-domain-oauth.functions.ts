import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { masterScope, pairingCodeHash } from "./admin-mcp-access.server";
import { mcpOAuthRequestPattern } from "./mcp-domain-oauth";
import { domainAuthorizationCode, domainOAuthCallback, readDomainOAuthRequest } from "./mcp-domain-oauth.server";

const consentRequest = z.string().regex(mcpOAuthRequestPattern);

export const inspectDomainMcpConsent = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth])
  .inputValidator(z.object({ request: consentRequest }).strict())
  .handler(async ({ context, data }) => {
    await masterScope(context.userId);
    await readDomainOAuthRequest(data.request);
    return { client: "ChatGPT" };
  });

export const completeDomainMcpConsent = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth])
  .inputValidator(z.object({ request: consentRequest, approve: z.boolean() }).strict())
  .handler(async ({ context, data }) => {
    const auth = await readDomainOAuthRequest(data.request);
    if (!data.approve) return domainOAuthCallback(auth.state, { error: "access_denied" });
    const code = domainAuthorizationCode();
    const { error } = await context.supabase.rpc("mcp_domain_oauth_approve", {
      _nonce: auth.nonce, _challenge: auth.challenge, _code_hash: await pairingCodeHash(code),
    });
    if (error?.code === "42501") throw new Error("Entre com a conta financeira para autorizar a conexão.");
    if (error?.code === "23505") return domainOAuthCallback(auth.state, { error: "access_denied" });
    if (error) return domainOAuthCallback(auth.state, { error: "server_error" });
    return domainOAuthCallback(auth.state, { code });
  });
