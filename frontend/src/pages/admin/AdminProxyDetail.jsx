import { useCallback, useEffect, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { ArrowLeft, Loader2, Calculator, PackageCheck, Ban, ExternalLink, Scale } from "lucide-react";
import { toast } from "sonner";
import { api, apiError } from "@/lib/api";
import { StatusBadge, STATUS_LABELS } from "@/components/common/StatusBadge";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export default function AdminProxyDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [order, setOrder] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [weight, setWeight] = useState("");
  const [photoData, setPhotoData] = useState(null);

  const load = useCallback(async () => {
    try {
      const { data } = await api.get(`/admin/proxy-orders/${id}`);
      setOrder(data);
      setWeight(data.received_weight_kg || "");
      setPhotoData(data.received_photo || null);
    }
    catch { toast.error("Introuvable."); navigate("/admin/proxy"); } finally { setLoading(false); }
  }, [id, navigate]);
  useEffect(() => { load(); }, [load]);

  const act = async (fn, ok) => {
    setBusy(true);
    try { await fn(); toast.success(ok); await load(); }
    catch (err) { toast.error(apiError(err.response?.data?.detail) || err.message); } finally { setBusy(false); }
  };
  const onPhoto = (e) => { const f = e.target.files?.[0]; if (!f) return; const r = new FileReader(); r.onload = () => setPhotoData(r.result); r.readAsDataURL(f); };
  const saveHub = async () => {
    setBusy(true);
    try {
      await api.post(`/admin/proxy-orders/${id}/hub-details`, { weight_kg: Number(weight), photo: photoData || undefined });
      await api.post(`/admin/proxy-orders/${id}/receive`, {});
      toast.success("Réception confirmée. Le devis d’expédition a été envoyé au client.");
      await load();
    }
    catch (err) { toast.error(apiError(err.response?.data?.detail) || err.message); } finally { setBusy(false); }
  };
  const openPaymentProof = async (paymentId) => {
    try { const { data } = await api.get(`/admin/payments/${paymentId}/proof`, { responseType: "blob" }); const url = URL.createObjectURL(data); window.open(url, "_blank", "noopener,noreferrer"); setTimeout(() => URL.revokeObjectURL(url), 60_000); }
    catch (err) { toast.error(apiError(err.response?.data?.detail) || "Impossible d'ouvrir le justificatif."); }
  };

  if (loading) return <div className="h-40 animate-pulse rounded-2xl bg-muted" />;
  if (!order) return null;
  const q = order.quote || {};

  return (
    <div className="space-y-6">
      <button onClick={() => navigate("/admin/proxy")} className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" /> Achats proxy</button>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-mono text-2xl font-bold">{order.reference}</h1>
          <p className="text-sm text-muted-foreground">{order.client ? `${order.client.first_name} ${order.client.last_name}` : "—"}{order.customer_reference ? ` · ${order.customer_reference}` : ""}</p>
        </div>
        <StatusBadge status={order.status} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="rounded-2xl border-border"><CardContent className="p-5">
          <h3 className="mb-3 text-sm font-semibold">Articles demandés</h3>
          {(order.items || []).map((it, i) => (
            <div key={i} className="border-t border-border py-2 text-sm first:border-0">
              <p className="font-medium">{it.name} {it.variant ? <span className="text-muted-foreground">· {it.variant}</span> : null}</p>
              <p className="text-xs text-muted-foreground">{it.store ? `${it.store} · ` : ""}Qté {it.quantity} · {it.unit_price_est} € / u
                {it.product_url ? <a href={it.product_url} target="_blank" rel="noreferrer" className="ml-2 inline-flex items-center gap-1 text-accent hover:underline">lien <ExternalLink className="h-3 w-3" /></a> : null}</p>
              {it.notes ? <p className="text-xs text-muted-foreground">Note : {it.notes}</p> : null}
            </div>
          ))}
          {order.notes ? <p className="mt-3 rounded-lg bg-secondary/50 p-2 text-xs text-muted-foreground">Note client : {order.notes}</p> : null}
        </CardContent></Card>

        <Card className="rounded-2xl border-border"><CardContent className="space-y-4 p-5">
          <h3 className="text-sm font-semibold">Devis & actions</h3>
          {order.quote ? (
            <div className="space-y-1.5 text-sm">
              <div className="flex justify-between"><span className="text-muted-foreground">Articles</span><span>{q.items_total_eur} €</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Commission ({q.commission_percent}% · min {q.commission_min_eur} €)</span><span>{q.commission_eur} €</span></div>
              <div className="my-1 h-px bg-border" />
              <div className="flex justify-between text-base font-bold"><span>Total</span><span>{q.total_eur} € · {q.total_xof} FCFA</span></div>
            </div>
          ) : <p className="text-sm text-muted-foreground">Aucun devis. Calculez le devis (articles + commission).</p>}

          <div className="flex flex-wrap gap-2">
            {["REQUESTED", "QUOTED"].includes(order.status) && (
              <Button onClick={() => act(() => api.post(`/admin/proxy-orders/${id}/quote`), "Devis établi")} disabled={busy} data-testid="proxy-quote-btn" className="rounded-xl bg-accent text-white hover:bg-[#D45A2C]">
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <><Calculator className="mr-1.5 h-4 w-4" /> {order.quote ? "Recalculer" : "Calculer le devis"}</>}
              </Button>
            )}
            {!["RECEIVED", "CANCELLED"].includes(order.status) && (
              <Button onClick={() => act(() => api.post(`/admin/proxy-orders/${id}/cancel`), "Annulée")} disabled={busy} data-testid="proxy-cancel-btn" variant="outline" className="rounded-xl text-red-600">
                <Ban className="mr-1.5 h-4 w-4" /> Annuler
              </Button>
            )}
          </div>
          {(order.payments || []).length > 0 && <div className="space-y-3 border-t border-border pt-4"><h4 className="text-sm font-semibold">Paiements</h4>{order.payments.map((p) => <div key={p.id} className="space-y-2 rounded-xl border border-border p-3"><div className="flex items-center justify-between text-sm"><span>{p.amount} {p.currency} · {p.payment_method || "Mode non choisi"}</span><StatusBadge status={p.status} /></div>{p.proof_submitted_at && <Button variant="outline" size="sm" onClick={() => openPaymentProof(p.id)}>Voir le justificatif</Button>}{p.status === "SUBMITTED" && <div className="flex gap-2"><Button size="sm" onClick={() => act(() => api.post(`/admin/payments/${p.id}/transition`, { to_status: "PAID", reason: "Justificatif vérifié" }), "Paiement confirmé")}>Confirmer</Button><Button size="sm" variant="outline" onClick={() => act(() => api.post(`/admin/payments/${p.id}/transition`, { to_status: "FAILED", reason: "Justificatif refusé" }), "Justificatif refusé")}>Refuser</Button></div>}</div>)}</div>}
        </CardContent></Card>
      </div>

      {order.status === "PAID" && (
        <Card className="rounded-2xl border-border" data-testid="proxy-hub-form"><CardContent className="space-y-4 p-5">
          <h3 className="text-sm font-semibold flex items-center gap-2"><Scale className="h-4 w-4 text-accent" /> Confirmer la réception au hub</h3>
          <p className="text-xs text-muted-foreground">Indiquez le poids de la commande reçue (photo facultative). Le devis d’expédition part automatiquement au client.</p>
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1"><Label className="text-xs">Poids reçu (kg) *</Label><Input type="number" step="0.01" data-testid="hub-weight" value={weight} onChange={(e) => setWeight(e.target.value)} className="h-11 w-32 rounded-xl" /></div>
            <div className="space-y-1"><Label className="text-xs">Photo</Label><Input type="file" accept="image/*" data-testid="hub-photo" onChange={onPhoto} className="h-11 rounded-xl" /></div>
            <Button onClick={saveHub} disabled={busy || !(Number(weight) > 0)} data-testid="proxy-receive-btn" className="h-11 rounded-xl bg-accent text-white hover:bg-[#D45A2C]">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <><PackageCheck className="mr-1.5 h-4 w-4" /> Confirmer la réception</>}
            </Button>
          </div>
          {photoData && <img src={photoData} alt="Commande reçue" className="max-h-56 rounded-xl border border-border object-cover" />}
        </CardContent></Card>
      )}

      {order.status === "RECEIVED" && (
        <Card className="rounded-2xl border-border" data-testid="proxy-hub-summary"><CardContent className="space-y-3 p-5">
          <h3 className="text-sm font-semibold flex items-center gap-2"><Scale className="h-4 w-4 text-accent" /> Reçu au hub</h3>
          <p className="text-sm">Poids reçu : <span className="font-medium">{order.received_weight_kg} kg</span></p>
          {order.shipment ? (
            <button type="button" onClick={() => navigate(`/admin/shipments/${order.shipment.id}`)} data-testid="proxy-shipment-link" className="flex w-full items-center justify-between rounded-xl border border-border p-3 text-left hover:bg-secondary/50">
              <span><span className="font-mono text-sm font-semibold">{order.shipment.reference}</span><span className="ml-2 text-xs text-muted-foreground">{order.shipment.cost_eur} € · {order.shipment.cost_xof} FCFA</span></span>
              <span className="flex items-center gap-2"><StatusBadge status={order.shipment.status} /><ExternalLink className="h-4 w-4 text-muted-foreground" /></span>
            </button>
          ) : <p className="text-xs text-muted-foreground">Aucun devis d’expédition n’a pu être créé (vérifiez qu’une zone point relais est active).</p>}
          {order.received_photo && <img src={order.received_photo} alt="Commande reçue" className="max-h-56 rounded-xl border border-border object-cover" />}
        </CardContent></Card>
      )}

      <Card className="rounded-2xl border-border"><CardContent className="p-5">
        <h3 className="mb-4 text-sm font-semibold">Suivi</h3>
        <ol className="relative space-y-3 border-l-2 border-border pl-5">
          {(order.history || []).map((e, i) => (<li key={i} className="relative"><span className="absolute -left-[27px] top-1 h-3 w-3 rounded-full bg-accent" /><p className="text-sm font-medium">{STATUS_LABELS[e.to_status] || e.to_status}</p><p className="text-xs text-muted-foreground">{new Date(e.created_at).toLocaleString("fr-FR")}</p></li>))}
        </ol>
      </CardContent></Card>
    </div>
  );
}
