import { useCallback, useEffect, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { ArrowLeft, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { api, apiError } from "@/lib/api";
import { StatusBadge, STATUS_LABELS } from "@/components/common/StatusBadge";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

const SHIPMENT_NEXT = {
  DRAFT: ["AWAITING_PAYMENT", "INCIDENT"],
  AWAITING_PAYMENT: ["PAID", "INCIDENT"],
  PAID: ["PREPARING", "INCIDENT"],
  PREPARING: ["SHIPPED", "INCIDENT"],
  SHIPPED: ["IN_TRANSIT", "INCIDENT"],
  IN_TRANSIT: ["ARRIVED_BENIN", "INCIDENT"],
  ARRIVED_BENIN: ["OUT_FOR_DELIVERY", "INCIDENT"],
  OUT_FOR_DELIVERY: ["DELIVERED", "INCIDENT"],
  INCIDENT: ["IN_TRANSIT", "ARRIVED_BENIN", "OUT_FOR_DELIVERY", "DELIVERED"],
};

export default function AdminShipmentDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [ship, setShip] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [target, setTarget] = useState("PREPARING");

  const load = useCallback(async () => {
    try {
      const s = await api.get(`/admin/shipments/${id}`);
      setShip(s.data);
      setTarget((SHIPMENT_NEXT[s.data.status] || [])[0] || "");
    } catch { toast.error("Introuvable."); navigate("/admin/shipments"); } finally { setLoading(false); }
  }, [id, navigate]);
  useEffect(() => { load(); }, [load]);

  const doTransition = async () => {
    setBusy(true);
    try { await api.post(`/admin/shipments/${id}/transition`, { to_status: target }); toast.success(`Statut → ${STATUS_LABELS.SHIPMENT?.[target] || target}`); await load(); }
    catch (err) { toast.error(apiError(err.response?.data?.detail) || err.message); } finally { setBusy(false); }
  };
  const act = async (fn, ok) => { setBusy(true); try { await fn(); toast.success(ok); await load(); } catch (err) { toast.error(apiError(err.response?.data?.detail) || err.message); } finally { setBusy(false); } };
  const openPaymentProof = async (paymentId) => {
    try { const { data } = await api.get(`/admin/payments/${paymentId}/proof`, { responseType: "blob" }); const url = URL.createObjectURL(data); window.open(url, "_blank", "noopener,noreferrer"); setTimeout(() => URL.revokeObjectURL(url), 60_000); }
    catch (err) { toast.error(apiError(err.response?.data?.detail) || "Impossible d'ouvrir le justificatif."); }
  };
  if (loading) return <div className="h-40 animate-pulse rounded-2xl bg-muted" />;
  if (!ship) return null;
  const allowedTransitions = SHIPMENT_NEXT[ship.status] || [];

  return (
    <div className="space-y-6">
      <button onClick={() => navigate("/admin/shipments")} className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" /> Expéditions</button>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h1 className="font-mono text-2xl font-bold">{ship.reference}</h1><p className="text-sm text-muted-foreground">{ship.client ? `${ship.client.first_name} ${ship.client.last_name}` : "—"} · {ship.cost_eur} € · {ship.cost_xof} FCFA</p><p className="text-sm text-muted-foreground">{ship.transport_mode === "SEA" ? "Maritime" : "Aérien"} · {ship.delivery_mode === "HOME" ? "Livraison à domicile" : "Point relais"}{ship.destination_city ? ` · ${ship.destination_city}` : ""}</p></div>
        <StatusBadge status={ship.status} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="rounded-2xl border-border"><CardContent className="p-5">
          <h3 className="mb-3 text-sm font-semibold">Colis inclus</h3>
          {(ship.packages || []).map((p) => (<div key={p.id} className="flex items-center justify-between border-t border-border py-2 text-sm first:border-0"><span className="font-mono">{p.reference}</span><StatusBadge status={p.status} /></div>))}
          {(ship.payments || []).length > 0 && (<><h3 className="mb-2 mt-4 text-sm font-semibold">Paiements</h3>{ship.payments.map((p) => (<div key={p.id} className="space-y-2 border-t border-border py-3 first:border-0"><div className="flex items-center justify-between text-sm"><span>{p.amount} {p.currency} · {p.payment_method || "Mode non choisi"}</span><StatusBadge status={p.status} /></div>{p.proof_submitted_at && <Button variant="outline" size="sm" onClick={() => openPaymentProof(p.id)}>Voir le justificatif</Button>}{p.status === "SUBMITTED" && <div className="flex gap-2"><Button size="sm" onClick={() => act(() => api.post(`/admin/payments/${p.id}/transition`, { to_status: "PAID", reason: "Justificatif vérifié" }), "Paiement confirmé")}>Confirmer</Button><Button size="sm" variant="outline" onClick={() => act(() => api.post(`/admin/payments/${p.id}/transition`, { to_status: "FAILED", reason: "Justificatif refusé" }), "Justificatif refusé")}>Refuser</Button></div>}</div>))}</>)}
        </CardContent></Card>

        <Card className="rounded-2xl border-border"><CardContent className="space-y-4 p-5">
          <h3 className="text-sm font-semibold">Faire évoluer le statut</h3>
          {allowedTransitions.length === 0 ? <p className="text-sm text-muted-foreground">Aucune action de statut disponible à cette étape.</p> : (
            <div className="flex gap-2">
              <select data-testid="transition-select" value={target} onChange={(e) => setTarget(e.target.value)} className="h-11 flex-1 rounded-xl border border-input bg-background px-3 text-sm">
                {allowedTransitions.map((s) => (<option key={s} value={s}>{STATUS_LABELS.SHIPMENT?.[s] || s}</option>))}
              </select>
              <Button onClick={doTransition} disabled={busy || !target} data-testid="apply-transition" className="rounded-xl bg-accent text-white hover:bg-[#D45A2C]">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Appliquer"}</Button>
            </div>
          )}
        </CardContent></Card>
      </div>

      <Card className="rounded-2xl border-border"><CardContent className="p-5">
        <h3 className="mb-4 text-sm font-semibold">Suivi</h3>
        <ol className="relative space-y-3 border-l-2 border-border pl-5">
          {(ship.tracking || []).map((e, i) => (<li key={i} className="relative"><span className="absolute -left-[27px] top-1 h-3 w-3 rounded-full bg-accent" /><p className="text-sm font-medium">{STATUS_LABELS.SHIPMENT?.[e.status] || e.status}</p><p className="text-xs text-muted-foreground">{new Date(e.occurred_at).toLocaleString("fr-FR")}</p></li>))}
        </ol>
      </CardContent></Card>
    </div>
  );
}
