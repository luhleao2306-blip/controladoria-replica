import { z } from "zod";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { pairingCodeHash } from "./admin-mcp-access.server";
import {
  mcpAuthorizePath, mcpDomain, mcpIssuerMetadataPath, mcpOAuthRequestPattern,
  mcpResource, mcpResourceMetadataPath, mcpResourcePath, mcpScope, mcpTokenPath,
} from "./mcp-domain-oauth";
import { getRuntimeEnv } from "./runtime-env";
import { handleW2Mcp } from "./w2-mcp.server";

const clientId = "https://chatgpt.com/oauth/client.json";
const redirectUri = "https://chatgpt.com/connector_platform_oauth_redirect";
const accessSeconds = 900;
const validState = /^[\x20-\x7e]{0,512}$/;
const signedRequest = z.object({
  nonce: z.string().uuid(), expires: z.number().int(), challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  state: z.string().regex(validState).optional(),
}).strict();
type SignedRequest = z.infer<typeof signedRequest>;

const json = (data: unknown, status = 200) => Response.json(data, {
  status, headers: { "Cache-Control": "no-store", "Pragma": "no-cache" },
});
const redirect = (location: string) => new Response(null, {
  status: 303, headers: { Location: location, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
});
const challengeHeader = `Bearer resource_metadata="${mcpDomain}${mcpResourceMetadataPath}", scope="${mcpScope}"`;
const unauthorized = (invalid = false) => new Response(null, {
  status: 401, headers: { "Cache-Control": "no-store", "WWW-Authenticate": invalid ? `${challengeHeader}, error="invalid_token"` : challengeHeader },
});

function base64url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}
function fromBase64url(value: string) {
  return Uint8Array.from(atob(value.replaceAll("-", "+").replaceAll("_", "/")), c => c.charCodeAt(0));
}
const utf8 = (text: string) => new TextEncoder().encode(text);
const randomToken = () => base64url(crypto.getRandomValues(new Uint8Array(32)));

function signingKey() {
  const secret = getRuntimeEnv()?.MCP_DOMAIN_OAUTH_SECRET ?? process.env.MCP_DOMAIN_OAUTH_SECRET;
  if (typeof secret !== "string" || !/^[a-f0-9]{64}$/.test(secret)) throw new Error("MCP domain signing key unavailable");
  return crypto.subtle.importKey("raw", utf8(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

async function createRequest(input: SignedRequest) {
  const payload = base64url(utf8(JSON.stringify(input)));
  const signature = await crypto.subtle.sign("HMAC", await signingKey(), utf8(payload));
  return `${payload}.${base64url(new Uint8Array(signature))}`;
}

export async function readDomainOAuthRequest(value: string): Promise<SignedRequest> {
  const invalid = () => new Error("Este pedido de acesso expirou ou é inválido. Volte ao ChatGPT e tente conectar novamente.");
  if (!mcpOAuthRequestPattern.test(value)) throw invalid();
  const [payload, signature] = value.split(".");
  if (!await crypto.subtle.verify("HMAC", await signingKey(), fromBase64url(signature), utf8(payload))) throw invalid();
  const parsed = signedRequest.safeParse(JSON.parse(new TextDecoder().decode(fromBase64url(payload))));
  if (!parsed.success || parsed.data.expires <= Date.now()) throw invalid();
  return parsed.data;
}

export function domainOAuthCallback(state: string | undefined, result: { code: string } | { error: string }) {
  const callback = new URL(redirectUri);
  for (const [key, value] of Object.entries(result)) callback.searchParams.set(key, value);
  if (state !== undefined) callback.searchParams.set("state", state);
  callback.searchParams.set("iss", mcpDomain);
  return callback.href;
}

async function authorize(url: URL) {
  const p = url.searchParams;
  if (p.get("client_id") !== clientId || p.get("redirect_uri") !== redirectUri) return json({ error: "invalid_client" }, 400);
  const state = p.get("state") ?? undefined;
  const fail = (error: string) => redirect(domainOAuthCallback(state !== undefined && validState.test(state) ? state : undefined, { error }));
  if (state !== undefined && !validState.test(state)) return fail("invalid_request");
  if (p.get("response_type") !== "code") return fail("unsupported_response_type");
  if (p.has("resource") && p.get("resource") !== mcpResource) return fail("invalid_target");
  if (p.has("scope") && p.get("scope")?.trim() !== mcpScope) return fail("invalid_scope");
  const challenge = p.get("code_challenge");
  if (p.get("code_challenge_method") !== "S256" || !challenge || !/^[A-Za-z0-9_-]{43}$/.test(challenge)) return fail("invalid_request");
  try {
    const request = await createRequest({ nonce: crypto.randomUUID(), expires: Date.now() + 600_000, challenge, state });
    return redirect(`${mcpDomain}/login#mcp-oauth=${request}`);
  } catch {
    return fail("temporarily_unavailable");
  }
}

async function token(request: Request) {
  const fail = (error: string, status = 400) => json({ error }, status);
  if (request.headers.get("authorization") || !request.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded")) return fail("invalid_request");
  const content = await request.text();
  if (content.length > 4096) return fail("invalid_request");
  const p = new URLSearchParams(content);
  if (p.get("client_id") !== clientId || p.has("client_secret") || p.has("client_assertion")) return fail("invalid_client");
  if (p.has("resource") && p.get("resource") !== mcpResource) return fail("invalid_target");
  if (p.has("scope") && p.get("scope")?.trim() !== mcpScope) return fail("invalid_scope");
  const grant = p.get("grant_type");
  const now = new Date();
  const access = `mca_${randomToken()}`;
  const refresh = `mcr_${randomToken()}`;
  const values = {
    code_hash: null,
    access_hash: await pairingCodeHash(access), access_expires_at: new Date(now.getTime() + accessSeconds * 1000).toISOString(),
    refresh_hash: await pairingCodeHash(refresh), refresh_expires_at: new Date(now.getTime() + 90 * 86_400_000).toISOString(),
  };
  let update = supabaseAdmin.from("mcp_domain_oauth").update(values);
  if (grant === "authorization_code") {
    const code = p.get("code") ?? "";
    const verifier = p.get("code_verifier") ?? "";
    if (p.get("redirect_uri") !== redirectUri || !/^mcc_[A-Za-z0-9_-]{43}$/.test(code) || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return fail("invalid_grant");
    const proof = base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", utf8(verifier))));
    update = update.eq("code_hash", await pairingCodeHash(code)).eq("challenge", proof).gt("code_expires_at", now.toISOString());
  } else if (grant === "refresh_token") {
    const prior = p.get("refresh_token") ?? "";
    if (!/^mcr_[A-Za-z0-9_-]{43}$/.test(prior)) return fail("invalid_grant");
    update = update.eq("refresh_hash", await pairingCodeHash(prior)).gt("refresh_expires_at", now.toISOString());
  } else {
    return fail("unsupported_grant_type");
  }
  const { data, error } = await update.select("connection_id").maybeSingle();
  if (error) return fail("server_error", 500);
  if (!data) return fail("invalid_grant");
  return json({ access_token: access, refresh_token: refresh, token_type: "Bearer", expires_in: accessSeconds, scope: mcpScope });
}

async function resource(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== mcpDomain && origin !== "https://chatgpt.com") return new Response(null, { status: 403 });
  const credentials = request.headers.get("authorization");
  if (!credentials) return unauthorized();
  const access = /^Bearer (mca_[A-Za-z0-9_-]{43})$/i.exec(credentials)?.[1];
  if (!access) return unauthorized(true);
  const { data, error } = await supabaseAdmin.from("mcp_domain_oauth")
    .select("mcp_admin_connections!inner(chat_user_id,chat_email)")
    .eq("access_hash", await pairingCodeHash(access)).gt("access_expires_at", new Date().toISOString()).maybeSingle();
  if (error) return json({ error: "server_error" }, 500);
  if (!data?.mcp_admin_connections) return unauthorized(true);
  const identity = data.mcp_admin_connections;
  const headers = new Headers(request.headers);
  headers.delete("authorization");
  headers.set("oai-authenticated-user-id", identity.chat_user_id);
  headers.set("oai-authenticated-user-email", identity.chat_email);
  return handleW2Mcp(new Request(request, { headers }), mcpScope);
}

export async function handleDomainOAuth(request: Request, url: URL) {
  if (url.origin !== mcpDomain) return new Response(null, { status: 404 });
  if (url.pathname === mcpResourcePath) return resource(request);
  if (request.method === "POST" && url.pathname === mcpTokenPath) return token(request);
  if (request.method !== "GET") return new Response(null, { status: 405 });
  switch (url.pathname) {
    case mcpResourceMetadataPath:
    case "/.well-known/oauth-protected-resource":
      return json({ resource: mcpResource, authorization_servers: [mcpDomain], bearer_methods_supported: ["header"], scopes_supported: [mcpScope] });
    case mcpIssuerMetadataPath:
      return json({ issuer: mcpDomain, authorization_endpoint: mcpDomain + mcpAuthorizePath, token_endpoint: mcpDomain + mcpTokenPath,
        authorization_response_iss_parameter_supported: true, client_id_metadata_document_supported: true,
        token_endpoint_auth_methods_supported: ["none"], grant_types_supported: ["authorization_code", "refresh_token"],
        response_types_supported: ["code"], code_challenge_methods_supported: ["S256"], scopes_supported: [mcpScope] });
    case mcpAuthorizePath:
      return authorize(url);
    default:
      return new Response(null, { status: 405 });
  }
}

export const domainAuthorizationCode = () => `mcc_${randomToken()}`;
