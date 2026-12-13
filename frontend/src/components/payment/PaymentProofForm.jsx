import { useEffect, useMemo, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { Copy, Upload, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { api, apiError } from "@/lib/api";
import { prepareUpload, UPLOAD_LIMIT_LABEL } from "@/lib/upload";
import { Button } from "@/components/ui/button";

const METHOD_LABELS = { WERO: "Wero", PAYPAL: "PayPal", IBAN: "Virement IBAN" };
const METHOD_KEYS = { WERO: "wero", PAYPAL: "paypal", IBAN: "iban" };

const eur = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n.toFixed(2) : null;
};

// Contenu du QR code pour chaque moyen. PayPal : lien paypal.me avec le montant pré-rempli.
function qrValue(method, info, amountEur, reference) {
  const amount = eur(amountEur);
  if (method === "PAYPAL" && info.paypal_me) {
    return `https://paypal.me/${encodeURIComponent(info.paypal_me)}${amount ? `/${amount}EUR` : ""}`;
  }
  const lines = [METHOD_LABELS[method]];
  if (info.holder_name) lines.push(`Bénéficiaire : ${info.holder_name}`);
  if (info.phone) lines.push(`Téléphone : ${info.phone}`);
  if (info.email) lines.push(`E-mail : ${info.email}`);
  if (amount) lines.push(`Montant : ${amount} €`);
  if (reference) lines.push(`Référence : ${reference}`);
  return lines.join("\n");
}

function CopyRow({ label, value, testId }) {
  if (!value) return null;
  const copy = async () => {
    try { await navigator.clipboard.writeText(value); toast.success(`${label} copié`); }
    catch { toast.error("Copie impossible, sélectionnez le texte."); }
  };
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg bg-secondary/50 px-3 py-2">
      <div className="min-w-0">
        <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</p>
        <p className="break-all font-mono text-sm font-medium text-foreground" data-testid={testId}>{value}</p>
      </div>
      <button type="button" onClick={copy} aria-label={`Copier ${label}`} className="shrink-0 rounded-md p-2 text-muted-foreground hover:bg-secondary hover:text-foreground"><Copy className="h-4 w-4" /></button>
    </div>
  );
}

export function PaymentProofForm({ payment, amountEur, reference, onSubmitted, testId = "payment-proof-form" }) {
  const [methods, setMethods] = useState(null);
  const [method, setMethod] = useState("");
  const [proof, setProof] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get("/payment-methods")
      .then(({ data }) => {
        setMethods(data || {});
        const first = Object.keys(METHOD_KEYS).find((m) => data?.[METHOD_KEYS[m]]);
        setMethod(first || "");
      })
      .catch(() => setMethods({}));
  }, []);

  const available = useMemo(() => Object.keys(METHOD_KEYS).filter((m) => methods?.[METHOD_KEYS[m]]), [methods]);
  const info = method ? methods?.[METHOD_KEYS[method]] || {} : {};
  const amount = eur(amountEur);

  const submit = async () => {
    if (!proof) { toast.error("Choisissez un justificatif de paiement."); return; }
    setBusy(true);
    try {
      const { file, error } = await prepareUpload(proof);
      if (error) { toast.error(error); return; }
      const form = new FormData(); form.append("method", method); form.append("file", file);
      const { data } = await api.post(`/me/payments/${payment.id}/proof`, form);
      setProof(null); toast.success("Justificatif transmis pour vérification.");
      await onSubmitted?.(data);
    } catch (err) { toast.error(apiError(err.response?.data?.detail) || err.message); } finally { setBusy(false); }
  };

  if (methods === null) return <div className="mt-4 flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Chargement des moyens de paiement…</div>;

  if (!available.length) {
    return (
      <div className="mt-4 rounded-xl border border-border p-4 text-sm" data-testid={testId}>
        Les coordonnées de paiement ne sont pas encore disponibles. Contactez l'équipe via le Support pour régler {amount ? `${amount} €` : "votre commande"}.
      </div>
    );
  }

  return (
    <div className="mt-4 space-y-4 rounded-xl border border-border bg-card p-4" data-testid={testId}>
      <div>
        <p className="text-sm font-semibold text-foreground">Montant à payer : {amount ? `${amount} €` : ""}{payment.amount ? ` · ${payment.amount} FCFA` : ""}</p>
        <p className="text-xs text-muted-foreground">Choisissez un moyen de paiement, payez, puis envoyez votre justificatif.</p>
      </div>

      <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Mode de paiement">
        {available.map((m) => (
          <button key={m} type="button" role="radio" aria-checked={method === m} data-testid={`pay-method-${m}`} onClick={() => setMethod(m)}
            className={`h-11 rounded-xl border text-sm font-medium ${method === m ? "border-accent bg-accent/10 text-foreground" : "border-border text-muted-foreground hover:bg-secondary/50"}`}>
            {METHOD_LABELS[m]}
          </button>
        ))}
      </div>

      <div className="space-y-3" data-testid={`pay-info-${method}`}>
        {(method === "WERO" || method === "PAYPAL") && (
          <div className="flex flex-col items-center gap-2 rounded-xl border border-border bg-white p-4">
            <QRCodeSVG value={qrValue(method, info, amountEur, reference)} size={184} level="M" marginSize={1} data-testid="pay-qr" />
            <p className="text-center text-xs text-neutral-600">
              {method === "PAYPAL" && info.paypal_me ? "Scannez avec l'appareil photo pour ouvrir PayPal, montant pré-rempli." : "Scannez pour retrouver les coordonnées de paiement."}
            </p>
          </div>
        )}
        <CopyRow label={method === "IBAN" ? "Titulaire" : "Bénéficiaire"} value={info.holder_name} />
        {method === "WERO" && <><CopyRow label="Téléphone Wero" value={info.phone} testId="pay-wero-phone" /><CopyRow label="E-mail Wero" value={info.email} /></>}
        {method === "PAYPAL" && <><CopyRow label="Lien PayPal" value={info.paypal_me ? `paypal.me/${info.paypal_me}` : ""} /><CopyRow label="E-mail PayPal" value={info.email} /></>}
        {method === "IBAN" && <><CopyRow label="IBAN" value={info.iban} testId="pay-iban" /><CopyRow label="BIC" value={info.bic} /><CopyRow label="Banque" value={info.bank_name} /></>}
        {amount && <CopyRow label="Montant (€)" value={amount} />}
        {reference && <CopyRow label="Référence à indiquer dans le message" value={reference} testId="pay-reference" />}
      </div>

      <div className="space-y-2 border-t border-border pt-4">
        <p className="text-sm font-medium text-foreground">Après le paiement, envoyez votre justificatif</p>
        <input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(e) => setProof(e.target.files?.[0] || null)} className="block w-full text-sm" />
        <p className="text-xs text-muted-foreground">Capture d'écran ou PDF · photos réduites automatiquement · PDF : {UPLOAD_LIMIT_LABEL} maximum</p>
        <Button onClick={submit} disabled={busy || !proof || !method} className="w-full rounded-xl bg-accent text-white hover:bg-[#D45A2C]">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <><Upload className="mr-2 h-4 w-4" />Envoyer le justificatif</>}
        </Button>
      </div>
    </div>
  );
}
