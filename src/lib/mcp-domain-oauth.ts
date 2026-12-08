export const mcpDomain = "http://127.0.0.1:5175";
export const mcpResourcePath = "/api/mcp";
export const mcpResource = mcpDomain + mcpResourcePath;
export const mcpResourceMetadataPath = "/.well-known/oauth-protected-resource" + mcpResourcePath;
export const mcpIssuerMetadataPath = "/.well-known/oauth-authorization-server";
export const mcpAuthorizePath = "/api/mcp/oauth/authorize";
export const mcpTokenPath = "/api/mcp/oauth/token";
export const mcpScope = "controladoria.admin";
export const mcpOAuthRequestPattern = /^[A-Za-z0-9_-]{20,1800}\.[A-Za-z0-9_-]{43}$/;
export const domainOAuthPaths = new Set([
  mcpResourcePath, mcpResourceMetadataPath, mcpIssuerMetadataPath, mcpAuthorizePath, mcpTokenPath,
  "/.well-known/oauth-protected-resource",
]);
