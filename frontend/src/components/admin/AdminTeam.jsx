import { useEffect, useState } from "react";
import { Loader2, MailCheck, ShieldCheck, UserPlus, X } from "lucide-react";
import { toast } from "sonner";
import { api, apiError } from "@/lib/api";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";

const ROLE_LABELS = { ADMIN: "Administrateur", OPERATOR: "Opérateur" };

export function AdminTeam() {
  const [data, setData] = useState(null);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("ADMIN");
  const [saving, setSaving] = useState(false);

  const load = async () => {
    try { const { data } = await api.get("/admin/team"); setData(data); }
    catch (err) { toast.error(apiError(err.response?.data?.detail) || "Erreur de chargement."); }
  };
  useEffect(() => { load(); }, []);

  const submit = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      const { data: res } = await api.post("/admin/team/requests", { email, role });
      toast.success(res.email_sent
        ? `E-mail de confirmation envoyé à ${res.confirmation_email}.`
        : "Demande enregistrée. E-mail non configuré : le lien de confirmation est dans les logs du backend.");
      setEmail("");
      await load();
    } catch (err) { toast.error(apiError(err.response?.data?.detail) || err.message); } finally { setSaving(false); }
  };

  const requestRevoke = async (s, r) => {
    if (!window.confirm(`Retirer le rôle ${ROLE_LABELS[r]} à ${s.name} (${s.email}) ? Un e-mail de confirmation sera envoyé.`)) return;
    try {
      const { data: res } = await api.post("/admin/team/requests", { email: s.email, role: r, action: "REVOKE" });
      toast.success(res.email_sent
        ? `E-mail de confirmation envoyé à ${res.confirmation_email}.`
        : "Demande enregistrée. E-mail non configuré : le lien de confirmation est dans les logs du backend.");
      await load();
    } catch (err) { toast.error(apiError(err.response?.data?.detail) || err.message); }
  };

  const cancel = async (rid) => {
    try { await api.delete(`/admin/team/requests/${rid}`); toast.success("Demande annulée"); await load(); }
    catch (err) { toast.error(apiError(err.response?.data?.detail) || err.message); }
  };

  if (!data) return <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Chargement…</div>;

  return (
    <div className="space-y-4" data-testid="admin-team">
      <div className="flex items-start gap-3 rounded-2xl border border-border bg-secondary/30 p-4 text-sm">
        <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-accent" />
        <p className="text-muted-foreground">
          Un rôle n'est attribué qu'après confirmation par le lien envoyé à{" "}
          <strong className="text-foreground">{data.confirmation_email || "l'adresse de confirmation (non configurée)"}</strong>.
          La personne doit déjà avoir un compte.
        </p>
      </div>

      <form onSubmit={submit} className="rounded-2xl border border-dashed border-border bg-secondary/30 p-4" data-testid="team-request-form">
        <p className="mb-3 flex items-center gap-2 text-sm font-semibold text-foreground"><UserPlus className="h-4 w-4" /> Donner des droits à un compte</p>
        <div className="grid gap-3 sm:grid-cols-[1fr_200px]">
          <div className="space-y-1"><Label className="text-xs">E-mail du compte</Label>
            <Input type="email" required data-testid="team-email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="prenom@exemple.com" className="h-11 rounded-xl bg-background" />
          </div>
          <div className="space-y-1"><Label className="text-xs">Rôle</Label>
            <select data-testid="team-role" value={role} onChange={(e) => setRole(e.target.value)} className="h-11 w-full rounded-xl border border-input bg-background px-3 text-sm">
              <option value="ADMIN">Administrateur (accès complet)</option>
              <option value="OPERATOR">Opérateur (colis uniquement)</option>
            </select>
          </div>
        </div>
        <Button type="submit" disabled={saving || !data.confirmation_email} data-testid="team-submit" className="mt-4 h-11 rounded-xl bg-accent text-white hover:bg-[#D45A2C]">
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : "Demander la confirmation"}
        </Button>
      </form>

      {data.pending.length > 0 && (
        <div className="space-y-2" data-testid="team-pending">
          <p className="text-sm font-semibold text-foreground">En attente de confirmation</p>
          {data.pending.map((p) => (
            <div key={p.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
              <span className="flex items-center gap-2"><MailCheck className="h-4 w-4 shrink-0" />
                <span>{p.action === "REVOKE" ? "Retrait" : "Ajout"} du rôle <strong>{ROLE_LABELS[p.role]}</strong> · {p.name || p.email} ({p.email}) · expire le {new Date(p.expires_at).toLocaleString("fr-FR")}</span>
              </span>
              <Button type="button" variant="outline" onClick={() => cancel(p.id)} className="h-9 rounded-xl border-amber-400 bg-transparent text-amber-900"><X className="mr-1 h-4 w-4" />Annuler</Button>
            </div>
          ))}
        </div>
      )}

      <div className="space-y-2" data-testid="team-staff">
        <p className="text-sm font-semibold text-foreground">Équipe actuelle</p>
        {data.staff.map((s) => (
          <Card key={s.user_id} className="rounded-xl border-border"><CardContent className="flex flex-wrap items-center justify-between gap-2 p-4">
            <div className="min-w-0"><p className="truncate font-semibold text-foreground">{s.name}</p><p className="truncate text-sm text-muted-foreground">{s.email}</p></div>
            <div className="flex flex-wrap gap-1.5">{s.roles.map((r) => {
              const pendingRevoke = data.pending.some((p) => p.action === "REVOKE" && p.role === r && p.email === s.email);
              return (
                <span key={r} className="inline-flex items-center gap-1 rounded-full bg-secondary py-1 pl-2.5 pr-1 text-xs font-medium text-foreground">
                  {ROLE_LABELS[r] || r}
                  {pendingRevoke ? <span className="px-1.5 text-amber-700">retrait en attente</span> : (
                    <button type="button" onClick={() => requestRevoke(s, r)} data-testid={`revoke-${r}-${s.user_id}`} aria-label={`Retirer le rôle ${ROLE_LABELS[r]}`} title="Retirer ce rôle" className="rounded-full p-0.5 text-muted-foreground hover:bg-red-100 hover:text-red-700"><X className="h-3.5 w-3.5" /></button>
                  )}
                </span>
              );
            })}</div>
          </CardContent></Card>
        ))}
      </div>
    </div>
  );
}
