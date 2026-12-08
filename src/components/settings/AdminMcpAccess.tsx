import { useEffect, useState } from "react";
import { KeyRound } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { disconnectAdminMcpAccount, getAdminMcpLinks } from "@/lib/admin-mcp-access.functions";

export function AdminMcpAccess() {
  const [links, setLinks] = useState<Awaited<ReturnType<typeof getAdminMcpLinks>>>([]);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState(false);

  async function load() {
    try { setLinks(await getAdminMcpLinks()); setLoadError(false); }
    catch { setLoadError(true); }
  }

  useEffect(() => { void load(); }, []);

  return (
    <Card id="mcp-administrativa" className="scroll-mt-20 rounded-2xl border-border/60 p-4 sm:p-6 lg:col-span-2">
      <div className="mb-4 flex items-start gap-3">
        <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><KeyRound className="size-5" /></div>
        <div>
          <h3 className="font-semibold">MCP administrativa</h3>
          <p className="text-sm text-muted-foreground">Gerencie as contas do ChatGPT com acesso administrativo. Para liberar uma conta, abra o link de autorização gerado no chat.</p>
        </div>
      </div>
      {loadError && <p role="alert" className="mt-3 text-sm text-muted-foreground">A lista de vínculos está indisponível para esta conta.</p>}
      {links.length > 0 && <ul className="mt-4 space-y-2">
        {links.map(link => <li key={link.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/60 px-3 py-2">
          <span className="break-all text-sm">{link.pelo_dominio ? "ChatGPT · Conexão pelo domínio" : link.chat_email}</span>
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={async () => {
            setBusy(true);
            try { await disconnectAdminMcpAccount({ data: { id: link.id } }); await load(); toast.success("Acesso da MCP revogado."); }
            catch { toast.error("Não foi possível revogar o acesso."); }
            finally { setBusy(false); }
          }}>Revogar acesso</Button>
        </li>)}
      </ul>}
    </Card>
  );
}
