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
  const [prices, setPrices] = useState([]);
  const [qtys, setQtys] = useState([]);
  const [shippingFee, setShippingFee] = useState("");
  const [quoteNote, setQuoteNote] = useState("");

  const load = useCallback(async () => {
    try {
      const { data } = await api.get(`/admin/proxy-orders/${id}`);
      setOrder(data);
      setWeight(data.received_weight_kg || "");
      setPhotoData(data.received_photo || null);
      setPrices((data.items || []).map((it) => String(it.unit_price ?? it.unit_price_est ?? "")));
      setQtys((data.items || []).map((it) => String(it.quantity || 1)));
      setShippingFee(data.quote?.shipping_fee_eur && Number(data.quote.shipping_fee_eur) > 0 ? String(data.quote.shipping_fee_eur) : "");
      setQuoteNote(data.quote?.note || "");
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

  const sendQuote = () => {
    const bad = prices.some((p) => p === "" || Number(p) < 0) || qtys.some((x) => !(Number(x) >= 1)) || Number(shippingFee || 0) < 0;
    if (bad) { toast.error("Vérifiez les prix, quantités et frais de livraison."); return; }
    const body = {
      items: prices.map((p, index) => ({ index, unit_price: Number(p), quantity: Number(qtys[index]) })),
      shipping_fee_eur: Number(shippingFee || 0),
      note: quoteNote.trim() || undefined,
    };
    act(() => api.post(`/admin/proxy-orders/${id}/quote`, body), order.quote ? "Devis mis à jour et envoyé au client" : "Devis envoyé au client");
  };

  if (loading) return <div className="h-40 animate-pulse rounded-2xl bg-muted" />;
  if (!order) return null;
  const q = order.quote || {};
  const editable = ["REQUESTED", "QUOTED"].includes(order.status)
    && !(order.payments || []).some((p) => ["SUBMITTED", "AUTHORIZED", "PAID"].includes(p.status));
  const draftItems = prices.reduce((sum, p, i) => sum + (Number(p) || 0) * (Number(qtys[i]) || 0), 0);
  const draftTotal = draftItems + (Number(shippingFee) || 0);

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
              <p className="text-xs text-muted-foreground">{it.store ? `${it.store} · ` : ""}Qté {it.quantity} · {it.unit_price ?? it.unit_price_est} € / u
                {it.unit_price != null && it.unit_price !== it.unit_price_est ? <span> (indiqué par le client : {it.unit_price_est} €)</span> : null}
                {it.product_url ? <a href={it.product_url} target="_blank" rel="noreferrer" className="ml-2 inline-flex items-center gap-1 text-accent hover:underline">lien <ExternalLink className="h-3 w-3" /></a> : null}</p>
              {editable && (
                <div className="mt-2 flex flex-wrap items-end gap-2" data-testid={`quote-item-${i}`}>
                  <div className="space-y-1"><Label className="text-xs">Prix réel (€ / u)</Label><Input type="number" step="0.01" min="0" inputMode="decimal" data-testid={`quote-price-${i}`} value={prices[i] ?? ""} onChange={(e) => setPrices((arr) => arr.map((v, k) => (k === i ? e.target.value : v)))} className="h-9 w-28 rounded-lg" /></div>
                  <div className="space-y-1"><Label className="text-xs">Qté</Label><Input type="number" min="1" inputMode="numeric" data-testid={`quote-qty-${i}`} value={qtys[i] ?? ""} onChange={(e) => setQtys((arr) => arr.map((v, k) => (k === i ? e.target.value : v)))} className="h-9 w-16 rounded-lg" /></div>
                </div>
              )}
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
              {Number(q.shipping_fee_eur) > 0 && <div className="flex justify-between"><span className="text-muted-foreground">Frais de livraison du site</span><span>{q.shipping_fee_eur} €</span></div>}
              {Number(q.commission_eur) > 0 && <div className="flex justify-between"><span className="text-muted-foreground">Commission</span><span>{q.commission_eur} €</span></div>}
              <div className="my-1 h-px bg-border" />
              <div className="flex justify-between text-base font-bold"><span>Total</span><span>{q.total_eur} € · {q.total_xof} FCFA</span></div>
            </div>
          ) : <p className="text-sm text-muted-foreground">Aucun devis. Vérifiez les prix sur les sites, ajoutez les frais de livraison s’il y en a, puis envoyez le devis.</p>}
          {q.note && <p className="rounded-lg bg-secondary/50 p-2 text-xs text-muted-foreground">Message au client : {q.note}</p>}

          {editable && (
            <div className="space-y-3 rounded-xl border border-dashed border-accent/50 p-3" data-testid="quote-editor">
              <div className="flex flex-wrap items-end gap-3">
                <div className="space-y-1"><Label className="text-xs">Frais de livraison du site (€)</Label><Input type="number" step="0.01" min="0" inputMode="decimal" data-testid="quote-shipping-fee" value={shippingFee} onChange={(e) => setShippingFee(e.target.value)} placeholder="0" className="h-9 w-32 rounded-lg" /></div>
                <p className="pb-2 text-xs text-muted-foreground">Total du devis : <span className="font-semibold text-foreground">{draftTotal.toFixed(2)} €</span> (articles + livraison, sans commission)</p>
              </div>
              <div className="space-y-1"><Label className="text-xs">Message au client (facultatif)</Label><Input data-testid="quote-note" value={quoteNote} onChange={(e) => setQuoteNote(e.target.value)} maxLength={500} placeholder="Ex. prix augmenté sur le site, livraison offerte dès 50 €…" className="h-9 rounded-lg" /></div>
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            {editable && (
              <Button onClick={sendQuote} disabled={busy || !editable} data-testid="proxy-quote-btn" className="rounded-xl bg-accent text-white hover:bg-[#D45A2C]">
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <><Calculator className="mr-1.5 h-4 w-4" /> {order.quote ? "Mettre à jour le devis" : "Envoyer le devis"}</>}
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
