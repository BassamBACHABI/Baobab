import { useEffect, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { ArrowLeft, CheckCircle2, Clock3 } from "lucide-react";
import { toast } from "sonner";
import { api, apiError } from "@/lib/api";
import { StatusBadge, STATUS_LABELS } from "@/components/common/StatusBadge";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { PaymentProofForm } from "@/components/payment/PaymentProofForm";

export default function ClientShipmentDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [ship, setShip] = useState(null);
  const [tracking, setTracking] = useState([]);
  const [payment, setPayment] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      const [s, t, p] = await Promise.all([api.get(`/me/shipments/${id}`), api.get(`/me/shipments/${id}/tracking`), api.get("/me/payments")]);
      const pay = (p.data || []).find((x) => x.shipment_id === id) || null;
      setShip(s.data); setTracking(t.data); setPayment(pay);
      // Paiement enchaîné : si l'expédition attend un paiement, on ouvre directement le formulaire
      // (l'endpoint /pay est idempotent côté serveur).
      if (s.data.status === "AWAITING_PAYMENT" && !pay) {
        try { const { data } = await api.post(`/me/shipments/${id}/pay`); setPayment(data); } catch { /* le bouton reste disponible */ }
      }
    } catch { toast.error("Expédition introuvable."); navigate("/client/shipments"); } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, [id]);

  const setDeliveryMode = async (mode) => {
    if (mode === ship.delivery_mode) return;
    setBusy(true);
    try { const { data } = await api.put(`/me/shipments/${id}/delivery-mode`, { delivery_mode: mode }); setShip(data); }
    catch (err) { toast.error(apiError(err.response?.data?.detail) || err.message); } finally { setBusy(false); }
  };

  const startPay = async () => {
    setBusy(true);
    try { const { data } = await api.post(`/me/shipments/${id}/pay`); setPayment(data); }
    catch (err) { toast.error(apiError(err.response?.data?.detail) || err.message); } finally { setBusy(false); }
  };


  if (loading) return <div className="space-y-4"><Skeleton className="h-8 w-40" /><Skeleton className="h-40 w-full rounded-2xl" /></div>;
  if (!ship) return null;
  const snap = ship.tariff_snapshot || {};
  // Devis automatique : livraison point relais offerte, domicile en option (frais réglés à part).
  const autoQuote = snap.delivery_included === false;
  const quoteOpen = ship.status === "AWAITING_PAYMENT" && (!payment || payment.status === "PENDING");

  return (
    <div className="space-y-6">
      <button onClick={() => navigate("/client/shipments")} className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" /> Expéditions</button>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h1 className="font-mono text-2xl font-bold text-foreground">{ship.reference}</h1><p className="text-sm text-muted-foreground">{ship.destination_city} · {ship.transport_mode === "AIR" ? "Aérien" : "Maritime"}</p></div>
        <StatusBadge status={ship.status} />
      </div>

      <Card className="rounded-2xl border-border shadow-card"><CardContent className="p-5">
        <h3 className="mb-3 text-sm font-semibold">{autoQuote && ship.status === "AWAITING_PAYMENT" ? "Votre devis" : "Montant"}</h3>
        <div className="space-y-1.5 text-sm">
          <div className="flex justify-between"><span className="text-muted-foreground">Transport{snap.total_billable_weight_kg ? ` (${snap.total_billable_weight_kg} kg)` : ""}</span><span>{snap.transport_eur} €</span></div>
          {autoQuote ? (
            <div className="flex justify-between"><span className="text-muted-foreground">Livraison</span><span>{ship.delivery_mode === "HOME" ? "À domicile · frais à votre charge" : "Point relais · offerte"}</span></div>
          ) : (
            <div className="flex justify-between"><span className="text-muted-foreground">Livraison locale</span><span>{snap.delivery_fee_xof} FCFA</span></div>
          )}
          <div className="my-2 h-px bg-border" />
          <div className="flex justify-between text-base font-bold"><span>Total</span><span>{ship.cost_eur} € · {ship.cost_xof} FCFA</span></div>
        </div>
        {autoQuote && quoteOpen && (
          <fieldset className="mt-4 space-y-2" data-testid="delivery-mode-choice" disabled={busy}>
            <legend className="mb-1 text-sm font-semibold text-foreground">Mode de livraison au Bénin</legend>
            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-border p-3 text-sm has-[:checked]:border-accent has-[:checked]:bg-accent/5">
              <input type="radio" name="delivery_mode" className="mt-1" checked={ship.delivery_mode !== "HOME"} onChange={() => setDeliveryMode("PICKUP_POINT")} data-testid="delivery-pickup" />
              <span><span className="font-medium">Point relais</span> <span className="text-muted-foreground">· {ship.destination_city} · offerte</span></span>
            </label>
            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-border p-3 text-sm has-[:checked]:border-accent has-[:checked]:bg-accent/5">
              <input type="radio" name="delivery_mode" className="mt-1" checked={ship.delivery_mode === "HOME"} onChange={() => setDeliveryMode("HOME")} data-testid="delivery-home" />
              <span><span className="font-medium">À domicile</span> <span className="block text-muted-foreground">Les frais de livraison à domicile sont à votre charge, en plus de ce devis.</span></span>
            </label>
          </fieldset>
        )}
        {ship.status === "AWAITING_PAYMENT" && payment?.status === "PENDING" && <p className="mt-4 text-sm font-semibold text-foreground" data-testid="pay-step">{autoQuote ? "Validez votre devis en envoyant votre preuve de paiement" : "Dernière étape : réglez votre envoi"}</p>}
        {ship.status === "AWAITING_PAYMENT" && !payment && <Button onClick={startPay} disabled={busy} data-testid="pay-btn" className="mt-4 w-full rounded-xl bg-accent text-white hover:bg-[#D45A2C]">Continuer vers le paiement</Button>}
        {payment?.status === "PENDING" && <PaymentProofForm payment={payment} amountEur={ship.cost_eur} reference={ship.reference} onSubmitted={async (data) => { setPayment(data); await load(); }} />}
        {payment?.status === "SUBMITTED" && <p className="mt-4 flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900"><Clock3 className="h-4 w-4" />Justificatif reçu ({payment.payment_method}). En attente de vérification par l’équipe.</p>}
        {payment?.status === "PAID" && <p className="mt-4 flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 p-4 text-sm text-emerald-900"><CheckCircle2 className="h-4 w-4" />Paiement confirmé.</p>}
      </CardContent></Card>

      <Card className="rounded-2xl border-border shadow-card"><CardContent className="p-5">
        <h3 className="mb-4 text-sm font-semibold">Suivi</h3>
        {tracking.length === 0 ? <p className="text-sm text-muted-foreground">Aucun événement de suivi pour l'instant.</p> : (
          <ol className="relative space-y-4 border-l-2 border-border pl-5" data-testid="tracking-timeline">
            {tracking.map((e, i) => (<li key={i} className="relative"><span className="absolute -left-[27px] top-1 h-3 w-3 rounded-full bg-accent" /><p className="text-sm font-medium text-foreground">{STATUS_LABELS[e.status] || e.message || e.status}</p><p className="text-xs text-muted-foreground">{new Date(e.occurred_at).toLocaleString("fr-FR")}</p></li>))}
          </ol>
        )}
      </CardContent></Card>
    </div>
  );
}
