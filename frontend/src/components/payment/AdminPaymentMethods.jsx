import { useEffect, useState } from "react";
import { MailCheck, ShieldCheck, Loader2, X } from "lucide-react";
import { toast } from "sonner";
import { api, apiError } from "@/lib/api";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";

const SECTIONS = [
  { key: "wero", title: "Wero", fields: [
    { name: "holder_name", label: "Bénéficiaire (nom affiché)" },
    { name: "phone", label: "Téléphone Wero", placeholder: "+33 6 12 34 56 78" },
    { name: "email", label: "ou e-mail Wero" },
  ] },
  { key: "paypal", title: "PayPal", fields: [
    { name: "holder_name", label: "Bénéficiaire (nom affiché)" },
    { name: "paypal_me", label: "Identifiant paypal.me", placeholder: "erumi", hint: "Recommandé : le QR code ouvrira PayPal avec le montant pré-rempli." },
    { name: "email", label: "E-mail PayPal" },
  ] },
  { key: "iban", title: "Virement IBAN", fields: [
    { name: "holder_name", label: "Titulaire du compte" },
    { name: "iban", label: "IBAN", placeholder: "FR76 …" },
    { name: "bic", label: "BIC" },
    { name: "bank_name", label: "Banque" },
  ] },
];

const EMPTY = Object.fromEntries(SECTIONS.map((s) => [s.key, { enabled: false, ...Object.fromEntries(s.fields.map((f) => [f.name, ""])) }]));
const merge = (cfg) => Object.fromEntries(SECTIONS.map((s) => [s.key, { ...EMPTY[s.key], ...(cfg?.[s.key] || {}) }]));

export function AdminPaymentMethods() {
  const [data, setData] = useState(null);
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);

  const load = async () => {
    try {
      const { data } = await api.get("/admin/payment-methods");
      setData(data); setForm(merge(data.active));
    } catch (err) { toast.error(apiError(err.response?.data?.detail) || "Erreur de chargement."); }
  };
  useEffect(() => { load(); }, []);

  const set = (section, name, value) => setForm((f) => ({ ...f, [section]: { ...f[section], [name]: value } }));

  const submit = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      const { data: res } = await api.put("/admin/payment-methods", form);
      toast.success(res.email_sent
        ? `E-mail de confirmation envoyé à ${res.confirmation_email}.`
        : "Demande enregistrée. E-mail non configuré : le lien de confirmation est dans les logs du backend.");
      await load();
    } catch (err) { toast.error(apiError(err.response?.data?.detail) || err.message); } finally { setSaving(false); }
  };

  const cancelPending = async () => {
    try { await api.delete("/admin/payment-methods/pending"); toast.success("Demande annulée"); await load(); }
    catch (err) { toast.error(apiError(err.response?.data?.detail) || err.message); }
  };

  if (!data) return <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Chargement…</div>;

  return (
    <form onSubmit={submit} className="space-y-4" data-testid="admin-payment-methods">
      <div className="flex items-start gap-3 rounded-2xl border border-border bg-secondary/30 p-4 text-sm">
        <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-accent" />
        <p className="text-muted-foreground">
          Par sécurité, une modification n'est visible des clients qu'après confirmation par le lien envoyé à{" "}
          <strong className="text-foreground">{data.confirmation_email || "l'adresse de confirmation (non configurée)"}</strong>.
          {!data.confirmation_email && " Renseignez ADMIN_CONFIRMATION_EMAIL dans backend/.env."}
        </p>
      </div>

      {data.pending && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900" data-testid="payment-pending">
          <span className="flex items-center gap-2"><MailCheck className="h-4 w-4" />
            Modification en attente de confirmation (demandée par {data.pending.requested_by_email || "un admin"}, expire le {new Date(data.pending.expires_at).toLocaleString("fr-FR")}).
          </span>
          <Button type="button" variant="outline" onClick={cancelPending} className="h-9 rounded-xl border-amber-400 bg-transparent text-amber-900"><X className="mr-1 h-4 w-4" />Annuler</Button>
        </div>
      )}

      {SECTIONS.map((s) => (
        <Card key={s.key} className="rounded-2xl border-border"><CardContent className="space-y-3 p-4">
          <label className="flex items-center justify-between gap-3">
            <span className="text-sm font-semibold text-foreground">{s.title}</span>
            <span className="flex items-center gap-2 text-sm text-muted-foreground">
              Proposé aux clients
              <input type="checkbox" data-testid={`pm-${s.key}-enabled`} checked={!!form[s.key].enabled} onChange={(e) => set(s.key, "enabled", e.target.checked)} className="h-4 w-4 accent-[#E56B3D]" />
            </span>
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            {s.fields.map((f) => (
              <div key={f.name} className="space-y-1">
                <Label className="text-xs">{f.label}</Label>
                <Input data-testid={`pm-${s.key}-${f.name}`} value={form[s.key][f.name] || ""} placeholder={f.placeholder} onChange={(e) => set(s.key, f.name, e.target.value)} className="h-11 rounded-xl" />
                {f.hint && <p className="text-[11px] text-muted-foreground">{f.hint}</p>}
              </div>
            ))}
          </div>
        </CardContent></Card>
      ))}

      <Button type="submit" disabled={saving || !data.confirmation_email} data-testid="pm-submit" className="h-11 w-full rounded-xl bg-accent text-white hover:bg-[#D45A2C] sm:w-auto">
        {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : "Enregistrer et demander la confirmation"}
      </Button>
    </form>
  );
}
