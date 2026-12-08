import { useEffect, useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { StatusBadge } from "@/components/common/StatusBadge";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { withAuthTimeout } from "@/lib/auth-request";
import type { AccessibleCompany } from "@/lib/platform-access";
import { cn } from "@/lib/utils";
import { CalendarClock, Copy, Infinity, Link2, Loader2, RefreshCw, UserPlus } from "lucide-react";
import { toast } from "sonner";

const inviteFields = "id, token, company_ids, expires_at, used_at, revoked_at";
type Invite = Pick<Tables<"convites">, "id" | "token" | "company_ids" | "expires_at" | "used_at" | "revoked_at">;

const inviteStatuses = {
  used: { label: "Utilizado", tone: "neutral" },
  revoked: { label: "Cancelado", tone: "neutral" },
  expired: { label: "Expirado", tone: "critical" },
  unavailable: { label: "Indisponível", tone: "warning" },
  active: { label: "Ativo", tone: "positive" },
} as const;

function inviteStatus(invite: Invite, companyNames: Map<string, string>): keyof typeof inviteStatuses {
  if (invite.used_at) return "used";
  if (invite.revoked_at) return "revoked";
  if (invite.expires_at && Date.parse(invite.expires_at) <= Date.now()) return "expired";
  if (!invite.company_ids.length || invite.company_ids.some((id) => !companyNames.has(id))) return "unavailable";
  return "active";
}

function inviteUrl(token: string) {
  return `${window.location.origin}/login?convite=${token}`;
}

function newToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function InviteManager({ companies }: { companies: AccessibleCompany[] }) {
  const [invites, setInvites] = useState<Invite[]>([]);
  const [companyIds, setCompanyIds] = useState<string[]>([]);
  const [currentToken, setCurrentToken] = useState("");
  const [hasExpiry, setHasExpiry] = useState(true);
  const [days, setDays] = useState("7");
  const [creating, setCreating] = useState(false);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState(false);
  const [pendingCancel, setPendingCancel] = useState<Invite | null>(null);
  const [canceling, setCanceling] = useState(false);

  const companyNames = new Map(companies.map(({ id, name }) => [id, name]));
  const selectedIds = companyIds.filter((id) => companyNames.has(id));
  const currentInvite = invites.find(({ token }) => token === currentToken);
  const currentLink = currentInvite && inviteStatus(currentInvite, companyNames) === "active"
    ? inviteUrl(currentInvite.token)
    : "";

  async function load() {
    setListLoading(true);
    try {
      const { data, error } = await withAuthTimeout(supabase
        .from("convites")
        .select(inviteFields)
        .order("created_at", { ascending: false })
        .limit(20));
      if (error) throw error;
      setInvites(data ?? []);
      setListError(false);
    } catch {
      setListError(true);
    } finally {
      setListLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function createInvite() {
    if (creating || listLoading || selectedIds.length === 0) return;
    const validDays = Number(days);
    if (hasExpiry && (!Number.isInteger(validDays) || validDays < 1 || validDays > 90)) {
      toast.error("Informe um prazo entre 1 e 90 dias.");
      return;
    }

    setCreating(true);
    try {
      const { data: auth } = await withAuthTimeout(supabase.auth.getUser());
      const userId = auth.user?.id;
      if (!userId) {
        toast.error("Sessão expirada. Faça login novamente.");
        return;
      }
      const { data: invite, error } = await withAuthTimeout(supabase
        .from("convites")
        .insert({
          token: newToken(),
          company_ids: selectedIds,
          created_by: userId,
          expires_at: hasExpiry ? new Date(Date.now() + validDays * 86_400_000).toISOString() : null,
        })
        .select(inviteFields)
        .single());
      if (error || !invite) throw error;
      setInvites((previous) => [invite, ...previous.filter(({ id }) => id !== invite.id)].slice(0, 20));
      setCurrentToken(invite.token);
      setCompanyIds([]);
      toast.success("Link de convite gerado.");
      if (listError) void load();
    } catch {
      toast.error("Não foi possível confirmar o convite. Atualize a lista antes de tentar gerar outro.");
    } finally {
      setCreating(false);
    }
  }

  async function copy(token: string) {
    setCurrentToken(token);
    try {
      await navigator.clipboard.writeText(inviteUrl(token));
      toast.success("Link copiado.");
    } catch {
      toast.error("Selecione e copie o endereço no campo Link do cliente.");
    }
  }

  async function cancelInvite(invite: Invite) {
    setCanceling(true);
    try {
      const { data, error } = await withAuthTimeout(supabase.rpc("revoke_client_invite", { _invite_id: invite.id }));
      if (error) throw error;
      if (data) {
        setInvites((previous) => previous.map((item) => item.id === invite.id
          ? { ...item, revoked_at: new Date().toISOString() }
          : item));
        toast.success("Convite cancelado.");
      } else {
        toast.info("Este convite já não pode ser cancelado.");
        void load();
      }
      setCurrentToken((token) => token === invite.token ? "" : token);
      setPendingCancel(null);
    } catch {
      toast.error("Não foi possível cancelar o convite. Atualize a lista para conferir a situação.");
    } finally {
      setCanceling(false);
    }
  }

  return (
    <Card className="rounded-2xl border-border/60 p-4 shadow-sm sm:p-6 lg:col-span-2">
      <div className="flex items-start gap-3">
        <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
          <UserPlus className="size-5" />
        </div>
        <div>
          <h3 className="text-base font-semibold">Convites para clientes</h3>
          <p className="text-sm text-muted-foreground">Escolha as empresas que o cliente poderá consultar ao criar a conta.</p>
        </div>
      </div>

      <form
        className="mt-5 grid items-start gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(280px,2fr)]"
        onSubmit={(event) => { event.preventDefault(); void createInvite(); }}
      >
        <fieldset className="min-w-0" disabled={creating}>
          <legend className="mb-2.5 flex w-full flex-wrap items-center justify-between gap-x-2 text-sm font-semibold">
            Empresas autorizadas
            {selectedIds.length > 0 && (
              <span className="text-xs font-normal text-muted-foreground">
                {selectedIds.length} {selectedIds.length === 1 ? "selecionada" : "selecionadas"}
              </span>
            )}
          </legend>
          {companies.length === 0 && <p className="text-sm text-muted-foreground">Nenhuma empresa integrada disponível.</p>}
          <div className="grid gap-2 sm:grid-cols-2">
            {companies.map((company) => {
              const selected = selectedIds.includes(company.id);
              return (
                <label key={company.id} className={cn(
                  "flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 text-sm transition-colors",
                  selected ? "border-primary/50 bg-primary/10 text-foreground" : "border-border/70 bg-background/30 hover:border-primary/35",
                )}>
                  <Checkbox checked={selected} onCheckedChange={(checked) => setCompanyIds((ids) =>
                    checked === true ? [...ids, company.id] : ids.filter((id) => id !== company.id)
                  )} />
                  <span className="min-w-0 break-words font-medium">{company.name}</span>
                </label>
              );
            })}
          </div>
        </fieldset>

        <div className="space-y-3 rounded-xl border border-border/70 bg-background/30 p-3.5 sm:p-4">
          <h4 id="invite-validity" className="text-sm font-semibold">Validade do link</h4>
          <RadioGroup
            aria-labelledby="invite-validity"
            value={hasExpiry ? "fixed" : "indefinite"}
            disabled={creating}
            onValueChange={(value) => setHasExpiry(value === "fixed")}
            className="grid-cols-2 gap-2"
          >
            <label htmlFor="invite-fixed" className={cn(
              "flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-2.5 text-sm",
              hasExpiry ? "border-primary/50 bg-primary/10" : "border-border/70 hover:border-primary/35",
            )}>
              <RadioGroupItem id="invite-fixed" value="fixed" className="shrink-0" /> Com prazo
            </label>
            <label htmlFor="invite-indefinite" className={cn(
              "flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-2.5 text-sm",
              !hasExpiry ? "border-primary/50 bg-primary/10" : "border-border/70 hover:border-primary/35",
            )}>
              <RadioGroupItem id="invite-indefinite" value="indefinite" className="shrink-0" /> Sem vencimento
            </label>
          </RadioGroup>

          {hasExpiry ? (
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor="invite-days" className="text-muted-foreground">Dias de validade</Label>
              <Input id="invite-days" type="number" min={1} max={90} step={1} required value={days}
                disabled={creating} onChange={(event) => setDays(event.target.value)} className="h-9 w-24" />
            </div>
          ) : (
            <p className="flex min-h-9 items-center gap-2 text-xs leading-relaxed text-muted-foreground">
              <Infinity className="size-4 shrink-0 text-primary" /> O link fica ativo até o primeiro cadastro ou até você cancelá-lo.
            </p>
          )}

          <Button type="submit" disabled={creating || listLoading || selectedIds.length === 0} className="w-full gap-2">
            {creating ? <Loader2 className="size-4 animate-spin" /> : <Link2 className="size-4" />}
            Gerar link de convite
          </Button>
        </div>
      </form>

      {currentLink && (
        <div className="mt-4 space-y-2 rounded-xl border border-primary/30 bg-primary/5 p-3.5">
          <Label htmlFor="client-invite-link">Link do cliente</Label>
          <div className="flex gap-2">
            <Input id="client-invite-link" value={currentLink} readOnly onFocus={(event) => event.currentTarget.select()} />
            <Button type="button" variant="outline" className="shrink-0 gap-2" onClick={() => void copy(currentToken)}>
              <Copy className="size-4" /> Copiar
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">Envie diretamente ao cliente para ele escolher o e-mail e a senha.</p>
        </div>
      )}

      <div className="mt-5 border-t border-border/60 pt-4">
        <div className="mb-2 flex items-center justify-between gap-3">
          <h4 className="text-sm font-semibold">Convites recentes</h4>
          <Button type="button" size="icon" variant="ghost" className="size-8" aria-label="Atualizar convites"
            title="Atualizar convites" onClick={() => void load()} disabled={listLoading || creating || canceling}>
            <RefreshCw className={cn("size-4", listLoading && "animate-spin")} />
          </Button>
        </div>
        {listLoading ? (
          <p role="status" className="text-sm text-muted-foreground">Carregando convites...</p>
        ) : listError ? (
          <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            Não foi possível consultar os convites.
            <Button type="button" size="sm" variant="outline" onClick={() => void load()}>Tentar novamente</Button>
          </div>
        ) : invites.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border/70 px-3 py-3 text-sm text-muted-foreground">Nenhum convite gerado ainda.</p>
        ) : (
          <ul className="space-y-2">
            {invites.map((invite) => {
              const status = inviteStatus(invite, companyNames);
              const { tone, label } = inviteStatuses[status];
              const validity = invite.expires_at ? `Vencimento em ${new Date(invite.expires_at).toLocaleDateString("pt-BR")}` : "Sem vencimento";
              return (
                <li key={invite.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/70 px-3 py-2.5">
                  <div className="min-w-0 space-y-1">
                    <p className="break-words text-sm font-medium">
                      {invite.company_ids.map((id) => companyNames.get(id) ?? "Empresa indisponível").join(", ") || "Convite anterior"}
                    </p>
                    <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      {invite.expires_at ? <CalendarClock className="size-3.5" /> : <Infinity className="size-3.5" />}
                      {validity}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge tone={tone}>{label}</StatusBadge>
                    {status === "active" && (
                      <>
                        <Button type="button" size="sm" variant="outline" className="gap-1.5" onClick={() => void copy(invite.token)}>
                          <Copy className="size-3.5" /> Copiar link
                        </Button>
                        <Button type="button" size="sm" variant="ghost" className="text-muted-foreground hover:text-destructive"
                          onClick={() => setPendingCancel(invite)}>Cancelar convite</Button>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <AlertDialog open={pendingCancel !== null} onOpenChange={(open) => { if (!open && !canceling) setPendingCancel(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancelar este convite?</AlertDialogTitle>
            <AlertDialogDescription>O link ficará indisponível para cadastro. Você pode gerar outro convite a qualquer momento.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={canceling}>Voltar</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" disabled={canceling}
              onClick={(event) => { event.preventDefault(); if (pendingCancel) void cancelInvite(pendingCancel); }}>
              {canceling ? "Cancelando..." : "Cancelar convite"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
