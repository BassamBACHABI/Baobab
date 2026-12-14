import { useEffect, useState } from "react";
import { Coins, Warehouse, Truck, MapPin, Boxes, Plus, Trash2, Wallet, UserCog } from "lucide-react";
import { toast } from "sonner";
import { api, apiError } from "@/lib/api";
import { PageHeader } from "@/components/common/PageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { AdminPaymentMethods } from "@/components/payment/AdminPaymentMethods";
import { AdminTeam } from "@/components/admin/AdminTeam";

// Réglages qui ne servent plus (pas de commission sur les achats) : masqués.
const HIDDEN_SETTINGS = new Set(["proxy_commission_percent", "proxy_commission_min_eur"]);

const SETTING_LABELS = {
  eur_xof_rate: "Taux de change EUR → XOF",
  volumetric_divisor: "Diviseur volumétrique",
  storage_free_days: "Franchise de stockage (jours)",
  air_delivery_days_min: "Délai aérien min (jours)",
  air_delivery_days_max: "Délai aérien max (jours)",
  default_transport_mode: "Mode de transport par défaut",
  support_whatsapp: "Numéro WhatsApp du support (format international, ex. +229 01 97 00 00 00) — vide = bouton masqué",
};

export default function AdminSettings() {
  const [settings, setSettings] = useState([]);
  const [hubs, setHubs] = useState([]);
  const [carriers, setCarriers] = useState([]);
  const [zones, setZones] = useState([]);
  const [tariffs, setTariffs] = useState([]);
  const [countries, setCountries] = useState([]);
  const [drafts, setDrafts] = useState({});

  const load = async () => {
    try {
      const [s, h, c, z, t, co] = await Promise.all([
        api.get("/settings"), api.get("/hubs"), api.get("/carriers"),
        api.get("/delivery-zones"), api.get("/tariffs"), api.get("/countries"),
      ]);
      setSettings(s.data); setHubs(h.data); setCarriers(c.data);
      setZones(z.data); setTariffs(t.data); setCountries(co.data);
      setDrafts(Object.fromEntries(s.data.map((x) => [x.key, String(x.value)])));
    } catch {
      toast.error("Erreur de chargement des paramètres.");
    }
  };
  useEffect(() => { load(); }, []);

  const saveSetting = async (key) => {
    try {
      const { data } = await api.put(`/settings/${key}`, { value: drafts[key] });
      setSettings((prev) => prev.map((s) => (s.key === key ? data : s)));
      toast.success("Paramètre enregistré");
    } catch (err) { toast.error(apiError(err.response?.data?.detail) || err.message); }
  };

  const patchTariff = async (tid, changes) => {
    try { const { data } = await api.put(`/tariffs/${tid}`, changes); setTariffs((p) => p.map((x) => (x.id === tid ? data : x))); toast.success("Tarif mis à jour"); }
    catch (err) { toast.error(apiError(err.response?.data?.detail) || err.message); }
  };
  const removeTariff = async (tid) => {
    try { await api.delete(`/tariffs/${tid}`); setTariffs((p) => p.filter((x) => x.id !== tid)); toast.success("Tarif supprimé"); }
    catch (err) { toast.error(apiError(err.response?.data?.detail) || err.message); }
  };

  return (
    <div className="space-y-8" data-testid="admin-settings">
      <PageHeader eyebrow="Configuration" title="Paramètres"
        subtitle="Taux de change, diviseur volumétrique, hubs, transporteurs, zones et tarifs. Chaque modification est journalisée." />

      <Tabs defaultValue="general">
        <TabsList className="flex flex-wrap gap-1 rounded-xl">
          <TabsTrigger value="general" data-testid="tab-general"><Coins className="mr-1.5 h-4 w-4" />Général</TabsTrigger>
          <TabsTrigger value="hubs" data-testid="tab-hubs"><Warehouse className="mr-1.5 h-4 w-4" />Hubs</TabsTrigger>
          <TabsTrigger value="carriers" data-testid="tab-carriers"><Truck className="mr-1.5 h-4 w-4" />Transporteurs</TabsTrigger>
          <TabsTrigger value="zones" data-testid="tab-zones"><MapPin className="mr-1.5 h-4 w-4" />Zones</TabsTrigger>
          <TabsTrigger value="tariffs" data-testid="tab-tariffs"><Boxes className="mr-1.5 h-4 w-4" />Tarifs</TabsTrigger>
          <TabsTrigger value="payments" data-testid="tab-payments"><Wallet className="mr-1.5 h-4 w-4" />Paiements</TabsTrigger>
          <TabsTrigger value="team" data-testid="tab-team"><UserCog className="mr-1.5 h-4 w-4" />Équipe</TabsTrigger>
        </TabsList>

        {/* Général — réglages */}
        <TabsContent value="general" className="mt-4 space-y-3">
          {settings.filter((s) => !HIDDEN_SETTINGS.has(s.key)).map((s) => (
            <Card key={s.key} className="rounded-2xl border-border">
              <CardContent className="flex flex-wrap items-end justify-between gap-3 p-4">
                <div className="min-w-[220px] flex-1">
                  <Label className="text-xs text-muted-foreground">{SETTING_LABELS[s.key] || s.key}</Label>
                  <Input data-testid={`setting-${s.key}`} value={drafts[s.key] ?? ""} onChange={(e) => setDrafts((d) => ({ ...d, [s.key]: e.target.value }))} className="mt-1 h-11 rounded-xl" />
                </div>
                <Button onClick={() => saveSetting(s.key)} data-testid={`save-setting-${s.key}`} className="h-11 rounded-xl bg-accent text-white hover:bg-[#D45A2C]">Enregistrer</Button>
              </CardContent>
            </Card>
          ))}
        </TabsContent>

        {/* Hubs */}
        <TabsContent value="hubs" className="mt-4 space-y-4">
          <p className="text-sm text-muted-foreground">
            Les hubs actifs s’affichent sur l’accueil (ville et pays) pour le dépôt en main propre. L’adresse de réception
            des nouveaux clients est celle du plus ancien hub actif en France.
          </p>
          <div className="space-y-2" data-testid="hubs-list">
            {hubs.map((h) => (
              <HubRow key={h.id} h={h} country={countries.find((c) => c.id === h.country_id)?.name}
                onSaved={(data) => setHubs((p) => p.map((x) => (x.id === data.id ? data : x)))} />
            ))}
          </div>
          <CreateForm title="Nouveau hub" testId="hub"
            fields={[
              { name: "country_id", label: "Pays", type: "select", options: countries.map((c) => ({ value: c.id, label: c.name })) },
              { name: "name", label: "Nom" }, { name: "address_line", label: "Adresse" },
              { name: "city", label: "Ville" }, { name: "postal_code", label: "Code postal" },
            ]}
            onSubmit={async (v) => { const { data } = await api.post("/hubs", v); setHubs((p) => [...p, data]); }} />
        </TabsContent>

        {/* Transporteurs */}
        <TabsContent value="carriers" className="mt-4 space-y-4">
          <ListCards items={carriers} render={(c) => <p className="font-semibold">{c.name}</p>} testId="carriers-list" />
          <CreateForm title="Nouveau transporteur" testId="carrier"
            fields={[{ name: "name", label: "Nom" }]}
            onSubmit={async (v) => { const { data } = await api.post("/carriers", v); setCarriers((p) => [...p, data]); }} />
        </TabsContent>

        {/* Zones */}
        <TabsContent value="zones" className="mt-4 space-y-4">
          <ListCards items={zones} render={(z) => <><p className="font-semibold">{z.name}</p><p className="text-sm text-muted-foreground">{z.city} · {z.delivery_mode === "HOME" ? "Domicile" : "Point relais"} · {z.fee_xof} FCFA</p></>} testId="zones-list" />
          <CreateForm title="Nouvelle zone de livraison" testId="zone"
            fields={[
              { name: "name", label: "Nom" }, { name: "city", label: "Ville" },
              { name: "delivery_mode", label: "Mode", type: "select", options: [{ value: "PICKUP_POINT", label: "Point relais" }, { value: "HOME", label: "Domicile" }] },
              { name: "fee_xof", label: "Frais (XOF)", type: "number" },
            ]}
            onSubmit={async (v) => { const { data } = await api.post("/delivery-zones", v); setZones((p) => [...p, data]); }} />
        </TabsContent>

        {/* Paiements — coordonnées affichées aux clients (confirmation par e-mail) */}
        <TabsContent value="payments" className="mt-4">
          <AdminPaymentMethods />
        </TabsContent>

        {/* Équipe — attribution des rôles (confirmation par e-mail) */}
        <TabsContent value="team" className="mt-4">
          <AdminTeam />
        </TabsContent>

        {/* Tarifs */}
        <TabsContent value="tariffs" className="mt-4 space-y-4">
          <div className="space-y-2" data-testid="tariffs-list">
            {tariffs.length === 0 ? <p className="text-sm text-muted-foreground">Aucun tarif.</p> : tariffs.map((t) => (
              <TariffRow key={t.id} t={t} onSave={patchTariff} onDelete={removeTariff} />
            ))}
          </div>
          <CreateForm title="Nouvelle tranche tarifaire" testId="tariff"
            fields={[
              { name: "origin_country_id", label: "Pays d'origine", type: "select", options: countries.map((c) => ({ value: c.id, label: c.name })) },
              { name: "destination_country_code", label: "Destination (code)", default: "BJ" },
              { name: "transport_mode", label: "Mode", type: "select", options: [{ value: "AIR", label: "Aérien" }, { value: "SEA", label: "Maritime" }] },
              { name: "min_weight_kg", label: "Poids min (kg)", type: "number" },
              { name: "max_weight_kg", label: "Poids max (kg)", type: "number" },
              { name: "price_per_kg", label: "Prix / kg (€)", type: "number" },
              { name: "fixed_fee", label: "Frais fixes (€)", type: "number", default: "0" },
            ]}
            onSubmit={async (v) => { const { data } = await api.post("/tariffs", v); setTariffs((p) => [...p, data]); }} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function HubRow({ h, country, onSaved }) {
  const [form, setForm] = useState({ name: h.name || "", address_line: h.address_line || "", city: h.city || "", postal_code: h.postal_code || "" });
  const [busy, setBusy] = useState(false);
  const active = h.active !== false;
  const save = async (changes, okMsg) => {
    setBusy(true);
    try { const { data } = await api.put(`/hubs/${h.id}`, changes); onSaved(data); toast.success(okMsg); }
    catch (err) { toast.error(apiError(err.response?.data?.detail) || err.message); }
    finally { setBusy(false); }
  };
  const field = (name, label, cls = "") => (
    <div className={`space-y-1 ${cls}`}>
      <Label className="text-[10px]">{label}</Label>
      <Input value={form[name]} onChange={(e) => setForm((s) => ({ ...s, [name]: e.target.value }))} data-testid={`hub-${name}-${h.id}`} className="h-9 rounded-xl" />
    </div>
  );
  return (
    <Card className={`rounded-xl border-border ${active ? "" : "opacity-60"}`} data-testid={`hub-row-${h.id}`}><CardContent className="space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold text-foreground">{h.name} <span className="font-normal text-muted-foreground">· {country || "Pays ?"}</span></p>
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${active ? "bg-emerald-500/10 text-emerald-700" : "bg-muted text-muted-foreground"}`}>{active ? "Actif" : "Désactivé"}</span>
      </div>
      <div className="grid gap-3 sm:grid-cols-[1fr_2fr_1fr_0.7fr]">
        {field("name", "Nom")}{field("address_line", "Adresse")}{field("city", "Ville")}{field("postal_code", "Code postal")}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy} onClick={() => save({ ...form, postal_code: form.postal_code }, "Hub mis à jour")} data-testid={`save-hub-${h.id}`} className="h-9 rounded-xl bg-accent text-white hover:bg-[#D45A2C]">Enregistrer</Button>
        <Button disabled={busy} variant="outline" onClick={() => save({ active: !active }, active ? "Hub désactivé" : "Hub réactivé")} data-testid={`toggle-hub-${h.id}`} className="h-9 rounded-xl">
          {active ? "Désactiver" : "Réactiver"}
        </Button>
      </div>
    </CardContent></Card>
  );
}

function TariffRow({ t, onSave, onDelete }) {
  const [price, setPrice] = useState(String(t.price_per_kg));
  const [fixed, setFixed] = useState(String(t.fixed_fee));
  return (
    <Card className="rounded-xl border-border"><CardContent className="flex flex-wrap items-end gap-3 p-4">
      <div className="min-w-[90px]">
        <p className="text-sm font-semibold text-foreground">{t.min_weight_kg}–{t.max_weight_kg} kg</p>
        <p className="text-[10px] uppercase text-muted-foreground">{t.transport_mode} · {t.destination_country_code}</p>
      </div>
      <div className="space-y-1"><Label className="text-[10px]">€/kg</Label><Input type="number" step="0.01" data-testid={`tariff-price-${t.id}`} value={price} onChange={(e) => setPrice(e.target.value)} className="h-9 w-24 rounded-xl" /></div>
      <div className="space-y-1"><Label className="text-[10px]">Frais fixes €</Label><Input type="number" step="0.01" data-testid={`tariff-fixed-${t.id}`} value={fixed} onChange={(e) => setFixed(e.target.value)} className="h-9 w-24 rounded-xl" /></div>
      <Button onClick={() => onSave(t.id, { price_per_kg: Number(price), fixed_fee: Number(fixed) })} data-testid={`save-tariff-${t.id}`} className="h-9 rounded-xl bg-accent text-white hover:bg-[#D45A2C]">Enregistrer</Button>
      <Button onClick={() => onDelete(t.id)} variant="outline" data-testid={`delete-tariff-${t.id}`} className="h-9 rounded-xl text-red-600"><Trash2 className="h-4 w-4" /></Button>
    </CardContent></Card>
  );
}

function ListCards({ items, render, testId }) {
  if (!items || items.length === 0)
    return <p className="text-sm text-muted-foreground" data-testid={`${testId}-empty`}>Aucun élément.</p>;
  return (
    <div className="space-y-2" data-testid={testId}>
      {items.map((it) => (
        <Card key={it.id} className="rounded-xl border-border"><CardContent className="p-4">{render(it)}</CardContent></Card>
      ))}
    </div>
  );
}

function CreateForm({ title, fields, onSubmit, testId }) {
  const init = Object.fromEntries(fields.map((f) => [f.name, f.default || (f.type === "select" ? (f.options?.[0]?.value || "") : "")]));
  const [form, setForm] = useState(init);
  const [saving, setSaving] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSubmit(form);
      setForm(init);
      toast.success("Ajouté");
    } catch (err) {
      toast.error(apiError(err.response?.data?.detail) || err.message);
    } finally { setSaving(false); }
  };

  return (
    <form onSubmit={submit} className="rounded-2xl border border-dashed border-border bg-secondary/30 p-4" data-testid={`create-${testId}-form`}>
      <p className="mb-3 text-sm font-semibold text-foreground">{title}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {fields.map((f) => (
          <div key={f.name} className="space-y-1">
            <Label className="text-xs">{f.label}</Label>
            {f.type === "select" ? (
              <select value={form[f.name]} data-testid={`${testId}-${f.name}`} onChange={(e) => setForm((s) => ({ ...s, [f.name]: e.target.value }))} className="h-11 w-full rounded-xl border border-input bg-background px-3 text-sm">
                {f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            ) : (
              <Input type={f.type === "number" ? "number" : "text"} step="any" value={form[f.name]} data-testid={`${testId}-${f.name}`} onChange={(e) => setForm((s) => ({ ...s, [f.name]: e.target.value }))} className="h-11 rounded-xl bg-background" />
            )}
          </div>
        ))}
      </div>
      <Button type="submit" disabled={saving} data-testid={`submit-${testId}`} className="mt-4 rounded-xl bg-accent text-white hover:bg-[#D45A2C]">
        <Plus className="mr-1.5 h-4 w-4" /> Ajouter
      </Button>
    </form>
  );
}
