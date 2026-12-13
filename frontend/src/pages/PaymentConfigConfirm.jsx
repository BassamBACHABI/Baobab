import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { CheckCircle2, Loader2, ShieldCheck, XCircle } from "lucide-react";
import { api, apiError } from "@/lib/api";
import { Logo } from "@/components/brand/Logo";
import { Button } from "@/components/ui/button";

// Page ouverte depuis l'e-mail de confirmation. Le clic est volontaire : un antivirus de
// messagerie qui ouvre le lien ne doit pas suffire à valider la modification.
const KINDS = {
  payment: {
    endpoint: "/payment-methods/confirm",
    title: "Confirmer les coordonnées de paiement",
    intro: "Vérifiez dans l'e-mail que les nouvelles coordonnées (Wero, PayPal, IBAN) sont bien les vôtres. Si vous n'êtes pas à l'origine de cette demande, fermez cette page : rien ne sera modifié.",
    button: "Je confirme ces coordonnées",
    doneTitle: "Coordonnées confirmées",
    done: () => "Les nouvelles coordonnées de paiement sont maintenant affichées aux clients.",
  },
  role: {
    endpoint: "/admin-access/confirm",
    title: "Confirmer le changement de droits",
    intro: "Vérifiez dans l'e-mail la personne, le rôle et l'action demandés (ajout ou retrait). Si vous n'êtes pas à l'origine de cette demande, fermez cette page : rien ne sera modifié.",
    button: "Je confirme",
    doneTitle: "Droits mis à jour",
    done: (r) => r?.action === "REVOKE"
      ? `${r?.name || r?.email || "Le compte"} n'a plus le rôle ${r?.role || "demandé"}.`
      : `${r?.name || r?.email || "Le compte"} a maintenant le rôle ${r?.role || "demandé"}.`,
  },
};

export default function PaymentConfigConfirm({ kind = "payment" }) {
  const k = KINDS[kind];
  const [params] = useSearchParams();
  const token = params.get("token") || "";
  const [state, setState] = useState("idle"); // idle | busy | done | error
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);

  const confirm = async () => {
    setState("busy");
    try { const { data } = await api.post(k.endpoint, { token }); setResult(data); setState("done"); }
    catch (err) { setError(apiError(err.response?.data?.detail) || err.message); setState("error"); }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 py-10">
      <div className="w-full max-w-md rounded-2xl border border-border bg-card p-6 text-center shadow-card sm:p-8" data-testid="payment-config-confirm">
        <Logo showText={false} className="mx-auto mb-5" />
        {state === "done" ? (
          <>
            <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-600" />
            <h1 className="mt-3 text-xl font-bold text-foreground">{k.doneTitle}</h1>
            <p className="mt-2 text-sm text-muted-foreground">{k.done(result)}</p>
          </>
        ) : state === "error" ? (
          <>
            <XCircle className="mx-auto h-10 w-10 text-red-600" />
            <h1 className="mt-3 text-xl font-bold text-foreground">Confirmation impossible</h1>
            <p className="mt-2 text-sm text-muted-foreground">{error}</p>
          </>
        ) : (
          <>
            <ShieldCheck className="mx-auto h-10 w-10 text-accent" />
            <h1 className="mt-3 text-xl font-bold text-foreground">{k.title}</h1>
            <p className="mt-2 text-sm text-muted-foreground">{k.intro}</p>
            <Button onClick={confirm} disabled={!token || state === "busy"} data-testid="confirm-payment-config" className="mt-6 h-11 w-full rounded-xl bg-accent text-white hover:bg-[#D45A2C]">
              {state === "busy" ? <Loader2 className="h-4 w-4 animate-spin" /> : k.button}
            </Button>
            {!token && <p className="mt-3 text-xs text-red-600">Lien incomplet : jeton manquant.</p>}
          </>
        )}
        <Link to="/" className="mt-6 inline-block text-sm text-muted-foreground hover:text-foreground">Retour à l'accueil</Link>
      </div>
    </div>
  );
}
