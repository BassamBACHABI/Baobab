import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, Loader2, Plane, Ship } from "lucide-react";
import { toast } from "sonner";
import { api, apiError } from "@/lib/api";
import { pickDefaultZoneId, saveZoneId, zoneLabel } from "@/lib/prefs";
import { PageHeader } from "@/components/common/PageHeader";
import { EmptyState } from "@/components/common/EmptyState";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

// Seul l'aérien est proposé pour le moment.
const TRANSPORT = "AIR";

export default function ClientShipmentNew() {
  const navigate = useNavigate();
  const [stored, setStored] = useState([]);
  const [zones, setZones] = useState([]);
  const [selected, setSelected] = useState([]);
  const [zoneId, setZoneId] = useState("");
  const [quote, setQuote] = useState(null);
  const [quoting, setQuoting] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const [p, z] = await Promise.all([api.get("/me/packages"), api.get("/delivery-zones")]);
        const ready = p.data.filter((x) => x.status === "STORED");
        const activeZones = z.data.filter((x) => x.active !== false);
        setStored(ready);
        setSelected(ready.map((x) => x.id)); // tous les colis cochés d'office
        setZones(activeZones);
        setZoneId(pickDefaultZoneId(activeZones));
      } finally { setLoading(false); }
    })();
  }, []);

  const zone = useMemo(() => zones.find((z) => z.id === zoneId), [zones, zoneId]);
  const payload = useMemo(() => ({ package_ids: selected, delivery_zone_id: zoneId, delivery_mode: zone?.delivery_mode || "PICKUP_POINT", transport_mode: TRANSPORT }), [selected, zoneId, zone]);

  // Devis recalculé automatiquement dès que la sélection ou la zone change.
  useEffect(() => {
    setQuote(null);
    if (!selected.length || !zoneId) return;
    let cancelled = false;
    setQuoting(true);
    api.post("/me/shipments/quote", payload)
      .then(({ data }) => { if (!cancelled) setQuote(data); })
      .catch((err) => { if (!cancelled) toast.error(apiError(err.response?.data?.detail) || err.message); })
      .finally(() => { if (!cancelled) setQuoting(false); });
    return () => { cancelled = true; };
  }, [payload, selected.length, zoneId]);

  const toggle = (id) => setSelected((s) => s.includes(id) ? s.filter((x) => x !== id) : [...s, id]);
  const chooseZone = (id) => { setZoneId(id); saveZoneId(id); };

  const confirm = async () => {
    setBusy(true);
    try {
      const { data } = await api.post("/me/shipments", payload);
      saveZoneId(zoneId);
      toast.success("Expédition créée");
      navigate(`/client/shipments/${data.id}`);
    } catch (err) { toast.error(apiError(err.response?.data?.detail) || err.message); } finally { setBusy(false); }
  };

  return (
    <div className="space-y-6">
      <button onClick={() => navigate("/client/shipments")} className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" /> Expéditions</button>
      <PageHeader title="Demander une expédition" subtitle="Vérifiez vos colis et votre zone de livraison, puis confirmez." />

      {loading ? <div className="h-40 animate-pulse rounded-2xl bg-muted" /> : stored.length === 0 ? (
        <EmptyState icon={Ship} testId="no-stored" title="Aucun colis prêt" description="Vous n'avez pas de colis au statut STOCKÉ à expédier pour le moment." />
      ) : (
        <>
          <Card className="rounded-2xl border-border shadow-card"><CardContent className="p-5">
            <h3 className="mb-3 text-sm font-semibold">Colis à expédier</h3>
            <div className="space-y-2" data-testid="stored-list">
              {stored.map((p) => (
                <label key={p.id} data-testid={`select-${p.reference}`} className={cn("flex cursor-pointer items-center justify-between rounded-xl border p-3", selected.includes(p.id) ? "border-accent bg-accent/5" : "border-border")}>
                  <span className="flex items-center gap-3"><input type="checkbox" checked={selected.includes(p.id)} onChange={() => toggle(p.id)} className="h-4 w-4 accent-[#E56B3D]" /><span className="font-mono text-sm font-semibold">{p.reference}</span><span className="text-sm text-muted-foreground">{p.merchant_name}</span></span>
                  <span className="text-sm text-muted-foreground">{p.billable_weight_kg ? `${p.billable_weight_kg} kg` : "—"}</span>
                </label>
              ))}
            </div>
            <div className="mt-4 space-y-1.5"><Label>Zone de livraison</Label>
              <select data-testid="zone-select" value={zoneId} onChange={(e) => chooseZone(e.target.value)} className="h-11 w-full rounded-xl border border-input bg-background px-3 text-sm">
                <option value="">Choisir…</option>
                {zones.map((z) => (<option key={z.id} value={z.id}>{zoneLabel(z)}</option>))}
              </select>
            </div>
            <p className="mt-3 flex items-center gap-2 text-sm text-muted-foreground"><Plane className="h-4 w-4" /> Transport aérien · 2 à 3 jours</p>
          </CardContent></Card>

          {quoting && <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Calcul du prix…</div>}
          {!quoting && !quote && (!selected.length || !zoneId) && (
            <p className="text-sm text-muted-foreground">{!selected.length ? "Cochez au moins un colis." : "Choisissez votre zone de livraison."}</p>
          )}

          {quote && (
            <Card className="rounded-2xl border-accent/40 bg-accent/5 shadow-none" data-testid="quote-result"><CardContent className="p-5">
              <h3 className="mb-3 text-sm font-semibold">Prix de l'envoi</h3>
              <div className="space-y-2 text-sm">
                <Row k="Poids facturable total" v={`${quote.total_billable_weight_kg} kg`} />
                <Row k="Transport" v={`${quote.transport_eur} €`} />
                <Row k="Livraison locale" v={`${quote.delivery_fee_xof} FCFA (${quote.delivery_fee_eur} €)`} />
                <div className="my-2 h-px bg-border" />
                <div className="flex items-center justify-between text-base font-bold"><span>Total</span><span>{quote.total_eur} € · {quote.total_xof} FCFA</span></div>
                <p className="text-xs text-muted-foreground">Taux figé : 1 € = {quote.eur_xof_rate} FCFA</p>
              </div>
              <Button onClick={confirm} disabled={busy} data-testid="confirm-shipment-btn" className="mt-4 w-full rounded-xl bg-accent text-white hover:bg-[#D45A2C]">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Confirmer et payer"}</Button>
            </CardContent></Card>
          )}
        </>
      )}
    </div>
  );
}

const Row = ({ k, v }) => (<div className="flex items-center justify-between"><span className="text-muted-foreground">{k}</span><span className="font-medium text-foreground">{v}</span></div>);
