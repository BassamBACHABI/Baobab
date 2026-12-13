import { useCallback, useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Camera, Loader2, PackageCheck, Scale, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { api, apiError } from "@/lib/api";
import { prepareUpload } from "@/lib/upload";
import { PageHeader } from "@/components/common/PageHeader";
import { StatusBadge, STATUS_LABELS } from "@/components/common/StatusBadge";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/context/AuthContext";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";

const NEXT = {
  RECEIVED: ["INSPECTED"],
  INSPECTED: ["STORED"],
  DAMAGED: ["STORED", "REFUSED", "RETURNED"],
  REFUSED: ["RETURNED"],
};
const ACTION_LABELS = {
  INSPECTED: "Inspection terminée",
  STORED: "Mettre en stock",
  REFUSED: "Refuser le colis",
  RETURNED: "Marquer comme retourné",
};

const EMPTY_RECEIVE = {
  weight_kg: "", length_cm: "", width_cm: "", height_cm: "",
  storage_location: "", merchant_name: "", tracking_in: "", content_category: "",
};

export default function AdminPackageDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const canDelete = user?.roles?.includes("ADMIN");
  const [pkg, setPkg] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [receiveForm, setReceiveForm] = useState(EMPTY_RECEIVE);
  const [customerReference, setCustomerReference] = useState("");
  const [reason, setReason] = useState("");
  const [photo, setPhoto] = useState(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    try {
      const { data } = await api.get(`/admin/packages/${id}`);
      setPkg(data);
      setReceiveForm((current) => ({
        ...current,
        merchant_name: data.merchant_name || "",
        tracking_in: data.tracking_in || "",
      }));
    } catch (err) {
      toast.error(apiError(err.response?.data?.detail) || "Impossible de charger ce colis.");
      navigate("/admin/parcels");
    } finally { setLoading(false); }
  }, [id, navigate]);
  useEffect(() => { load(); }, [load]);

  const setReceive = (key) => (event) => setReceiveForm((current) => ({ ...current, [key]: event.target.value }));

  const receive = async (event) => {
    event.preventDefault();
    const dimensions = [receiveForm.length_cm, receiveForm.width_cm, receiveForm.height_cm];
    if (dimensions.some(Boolean) && !dimensions.every(Boolean)) {
      toast.error("Renseignez les trois dimensions pour calculer le poids volumétrique.");
      return;
    }
    setBusy(true);
    try {
      const payload = { expected_package_id: id, weight_kg: Number(receiveForm.weight_kg), auto_store: true };
      ["length_cm", "width_cm", "height_cm"].forEach((key) => { if (receiveForm[key]) payload[key] = Number(receiveForm[key]); });
      ["storage_location", "merchant_name", "tracking_in", "content_category"].forEach((key) => { if (receiveForm[key]) payload[key] = receiveForm[key]; });
      await api.post("/admin/packages/receive", payload);
      toast.success("Colis réceptionné et mis en stock. Le devis d’expédition a été envoyé au client.");
      await load();
    } catch (err) { toast.error(apiError(err.response?.data?.detail) || err.message); }
    finally { setBusy(false); }
  };

  const attach = async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      await api.post(`/admin/packages/${id}/attach`, { customer_reference: customerReference.trim().toUpperCase() });
      toast.success("Colis rattaché, mis en stock et devis envoyé au client.");
      await load();
    } catch (err) { toast.error(apiError(err.response?.data?.detail) || err.message); }
    finally { setBusy(false); }
  };

  const transition = async (toStatus) => {
    setBusy(true);
    try {
      await api.post(`/admin/packages/${id}/transition`, { to_status: toStatus, reason: reason || undefined });
      toast.success(`Colis : ${STATUS_LABELS[toStatus] || toStatus}.`);
      setReason("");
      await load();
    } catch (err) { toast.error(apiError(err.response?.data?.detail) || err.message); }
    finally { setBusy(false); }
  };

  const uploadPhoto = async (event) => {
    event.preventDefault();
    if (!photo) return;
    setBusy(true);
    try {
      const { file, error } = await prepareUpload(photo);
      if (error) { toast.error(error); return; }
      const body = new FormData();
      body.append("file", file);
      await api.post(`/admin/packages/${id}/photos`, body);
      setPhoto(null);
      event.target.reset();
      toast.success("Photo ajoutée au dossier.");
      await load();
    } catch (err) { toast.error(apiError(err.response?.data?.detail) || err.message); }
    finally { setBusy(false); }
  };

  const deletePackage = async () => {
    setDeleting(true);
    try {
      await api.delete(`/admin/packages/${id}`);
      toast.success(`Colis ${pkg.reference} supprimé.`);
      navigate("/admin/parcels");
    } catch (err) {
      toast.error(apiError(err.response?.data?.detail) || "Impossible de supprimer ce colis.");
    } finally { setDeleting(false); }
  };

  if (loading) return <div className="h-40 animate-pulse rounded-2xl bg-muted" />;
  if (!pkg) return null;

  const clientName = [pkg.client?.first_name, pkg.client?.last_name].filter(Boolean).join(" ");
  const actions = NEXT[pkg.status] || [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button onClick={() => navigate("/admin/parcels")} className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-4 w-4" /> Retour aux colis
        </button>
        {canDelete && <Button variant="outline" onClick={() => setDeleteOpen(true)} className="rounded-xl text-destructive hover:bg-destructive/10 hover:text-destructive"><Trash2 className="h-4 w-4" />Supprimer le colis</Button>}
      </div>
      <PageHeader eyebrow="Dossier colis" title={pkg.reference} subtitle={pkg.merchant_name || "Marchand non renseigné"} />

      <div className="grid gap-4 lg:grid-cols-[1.2fr_0.8fr]">
        <Card className="rounded-2xl border-border"><CardContent className="space-y-4 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-semibold">Suivi du colis</h2>
            <StatusBadge status={pkg.status} />
          </div>
          <div className="grid gap-3 text-sm sm:grid-cols-2">
            <Info label="Client" value={clientName || "Non identifié"} />
            <Info label="Référence client" value={pkg.customer_reference || "—"} />
            <Info label="Suivi marchand" value={pkg.tracking_in || "—"} />
            <Info label="Emplacement" value={pkg.storage_location || "À définir"} />
            <Info label="Poids réel" value={pkg.weight_kg ? `${pkg.weight_kg} kg` : "Non pesé"} />
            <Info label="Poids facturable" value={pkg.billable_weight_kg ? `${pkg.billable_weight_kg} kg` : "À calculer"} />
          </div>
          {pkg.status === "STORED" && (
            <p className="rounded-xl bg-secondary/60 p-3 text-sm text-muted-foreground">
              {pkg.billable_weight_kg
                ? "Le colis est en stock. Son devis d’expédition a été envoyé automatiquement au client."
                : "Le colis est en stock. Dès qu’il est pesé, son devis d’expédition est envoyé automatiquement au client."}
            </p>
          )}
          {pkg.status === "EXPECTED" && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">Ce colis a été déclaré par le client. À son arrivée, confirmez sa réception et sa pesée ci-dessous : il sera mis en stock et le devis d’expédition partira automatiquement au client.</p>}
          {pkg.status === "UNIDENTIFIED" && (
            <form onSubmit={attach} className="flex flex-col gap-2 border-t border-border pt-4 sm:flex-row">
              <Input required value={customerReference} onChange={(e) => setCustomerReference(e.target.value.toUpperCase())} placeholder="Référence client (ERM-XXXXXX)" className="h-10 rounded-xl" />
              <Button disabled={busy} type="submit" className="rounded-xl bg-accent text-white hover:bg-[#D45A2C]">Rattacher au client</Button>
            </form>
          )}
          {actions.length > 0 && (
            <div className="space-y-3 border-t border-border pt-4">
              <Label htmlFor="transition-reason">Note de suivi (facultative)</Label>
              <Input id="transition-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ex. emballage vérifié" className="h-10 rounded-xl" />
              <div className="flex flex-wrap gap-2">
                {actions.map((status) => <Button key={status} disabled={busy} onClick={() => transition(status)} className="rounded-xl bg-accent text-white hover:bg-[#D45A2C]">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : ACTION_LABELS[status]}</Button>)}
              </div>
            </div>
          )}
        </CardContent></Card>

        {pkg.status === "EXPECTED" && (
          <Card className="rounded-2xl border-border"><CardContent className="p-5">
            <h2 className="mb-1 flex items-center gap-2 text-base font-semibold"><Scale className="h-4 w-4 text-accent" /> Confirmer la réception</h2>
            <p className="mb-4 text-xs text-muted-foreground">Renseignez le poids réel. Les trois dimensions sont nécessaires pour comparer le poids volumétrique.</p>
            <form onSubmit={receive} className="space-y-3">
              <Field label="Poids réel (kg)" required><Input required min="0.01" step="0.01" type="number" value={receiveForm.weight_kg} onChange={setReceive("weight_kg")} className="h-10 rounded-xl" /></Field>
              <div className="grid grid-cols-3 gap-2">
                {[["length_cm", "Longueur"], ["width_cm", "Largeur"], ["height_cm", "Hauteur"]].map(([key, label]) => <Field key={key} label={`${label} (cm)`}><Input min="0.1" step="0.1" type="number" value={receiveForm[key]} onChange={setReceive(key)} className="h-10 rounded-xl" /></Field>)}
              </div>
              <Field label="Emplacement en stock"><Input value={receiveForm.storage_location} onChange={setReceive("storage_location")} placeholder="A-12" className="h-10 rounded-xl" /></Field>
              <Button disabled={busy || !receiveForm.weight_kg} type="submit" className="w-full rounded-xl bg-accent text-white hover:bg-[#D45A2C]">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Confirmer la réception"}</Button>
            </form>
          </CardContent></Card>
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="rounded-2xl border-border"><CardContent className="p-5">
          <h2 className="mb-3 text-sm font-semibold">Contenu déclaré</h2>
          {(pkg.items || []).length === 0 ? <p className="text-sm text-muted-foreground">Aucun article déclaré.</p> : <div className="space-y-2">{pkg.items.map((item) => <div key={item.id} className="flex justify-between gap-3 border-t border-border pt-2 text-sm first:border-0"><span>{item.name} × {item.quantity}</span><span>{item.declared_unit_value} €</span></div>)}</div>}
        </CardContent></Card>
        <Card className="rounded-2xl border-border"><CardContent className="p-5">
          <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold"><Camera className="h-4 w-4 text-accent" /> Photos</h2>
          <form onSubmit={uploadPhoto} className="mb-4 flex flex-wrap items-center gap-2">
            <Input required type="file" accept="image/*" onChange={(e) => setPhoto(e.target.files?.[0] || null)} className="min-w-0 flex-1 rounded-xl" />
            <Button disabled={busy || !photo} type="submit" variant="outline" className="rounded-xl">Ajouter</Button>
          </form>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{(pkg.photos || []).map((image) => <a key={image.id} href={image.url} target="_blank" rel="noreferrer"><img src={image.url} alt={`Photo du colis ${pkg.reference}`} className="h-28 w-full rounded-lg border border-border object-cover" /></a>)}</div>
          {(pkg.photos || []).length === 0 && <p className="text-sm text-muted-foreground">Aucune photo pour le moment.</p>}
        </CardContent></Card>
      </div>

      <Card className="rounded-2xl border-border"><CardContent className="p-5">
        <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold"><PackageCheck className="h-4 w-4 text-accent" /> Historique</h2>
        {(pkg.history || []).length === 0 ? <p className="text-sm text-muted-foreground">Aucun événement enregistré.</p> : <ol className="space-y-3">{pkg.history.map((entry) => <li key={entry.id} className="flex flex-wrap items-start justify-between gap-2 border-l-2 border-accent/40 pl-3 text-sm"><div><p className="font-medium">{STATUS_LABELS[entry.to_status] || entry.to_status}</p>{entry.reason && <p className="text-muted-foreground">{entry.reason}</p>}</div><time className="text-xs text-muted-foreground">{entry.created_at ? new Date(entry.created_at).toLocaleString("fr-FR") : ""}</time></li>)}</ol>}
      </CardContent></Card>

      <AlertDialog open={deleteOpen} onOpenChange={(open) => !open && !deleting && setDeleteOpen(false)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Supprimer ce colis ?</AlertDialogTitle>
            <AlertDialogDescription>
              Le colis {pkg.reference} et ses photos, articles et événements de suivi seront supprimés définitivement. Un colis lié à une expédition ne peut pas être supprimé.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Annuler</AlertDialogCancel>
            <AlertDialogAction disabled={deleting} onClick={(event) => { event.preventDefault(); deletePackage(); }} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              {deleting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
              Supprimer
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function Field({ label, required, children }) {
  return <div className="space-y-1"><Label>{label}{required ? " *" : ""}</Label>{children}</div>;
}

function Info({ label, value }) {
  return <div className="rounded-lg bg-secondary/40 p-3"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 break-words font-medium">{value}</p></div>;
}
