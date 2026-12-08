import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { connectAdminMcpAccount, inspectAdminMcpCode } from "@/lib/admin-mcp-access.functions";
import { completeDomainMcpConsent, inspectDomainMcpConsent } from "@/lib/mcp-domain-oauth.functions";

export function AdminMcpAuthorization({ token, domain, onRetryLogin }: { token: string; domain: boolean; onRetryLogin: () => void }) {
  const [recipient, setRecipient] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [authorized, setAuthorized] = useState(false);

  useEffect(() => {
    let active = true;
    const inspect = domain
      ? inspectDomainMcpConsent({ data: { request: token } }).then(result => result.client)
      : inspectAdminMcpCode({ data: { code: token } }).then(result => result.email);
    void inspect.then(result => {
      if (active) setRecipient(result);
    }).catch(() => {
      if (active) setError("Confira se você entrou com a conta financeira e se o link ainda está válido.");
    });
    return () => { active = false; };
  }, [token, domain]);

  async function authorize(approve: boolean) {
    setBusy(true);
    setError("");
    try {
      if (domain) {
        const callback = await completeDomainMcpConsent({ data: { request: token, approve } });
        window.location.replace(callback);
        return;
      }
      await connectAdminMcpAccount({ data: { code: token, email: recipient } });
      window.history.replaceState(window.history.state, "", "/login");
      setAuthorized(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível autorizar esta conta do ChatGPT.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="grid min-h-screen place-items-center p-4">
      <Card className="w-full max-w-md space-y-4 rounded-2xl p-6 sm:p-8">
        <h1 className="text-xl font-semibold">{authorized ? "Acesso administrativo liberado" : "Autorizar a MCP da Controladoria"}</h1>
        {authorized ? (
          <p role="status" className="text-sm text-muted-foreground">Volte ao ChatGPT e peça para listar as empresas.</p>
        ) : recipient ? (
          <>
            <p className="break-words text-sm text-muted-foreground">
              {domain ? <>Autorize o <strong className="text-foreground">ChatGPT</strong> a consultar todas as empresas e usar as ferramentas administrativas da Controladoria.</> : <>
                Confirme que <strong className="text-foreground">{recipient}</strong> é a sua conta do ChatGPT. Essa conta terá acesso administrativo a todas as empresas.
              </>}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" disabled={busy} onClick={() => void authorize(true)}>
                {busy ? "Aguarde…" : "Autorizar acesso"}
              </Button>
              {domain && <Button type="button" variant="outline" disabled={busy} onClick={() => void authorize(false)}>Cancelar</Button>}
            </div>
          </>
        ) : error ? (
          <Button type="button" variant="outline" onClick={onRetryLogin}>Entrar com outra conta</Button>
        ) : (
          <p role="status" className="text-sm text-muted-foreground">Verificando o link…</p>
        )}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </Card>
    </main>
  );
}
