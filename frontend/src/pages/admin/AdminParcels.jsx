import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowUpRight, Loader2, PackageCheck, RefreshCw, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { api, apiError } from "@/lib/api";
import { PageHeader } from "@/components/common/PageHeader";
import { EmptyState } from "@/components/common/EmptyState";
import { StatusBadge } from "@/components/common/StatusBadge";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { useAuth } from "@/context/AuthContext";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";

const BLANK = { customer_reference: "", merchant_name: "", tracking_in: "", weight_kg: "", length_cm: "", width_cm: "", height_cm: "", storage_location: "", declared_value: "", content_category: "", notes: "" };
const TABS = [
  { id: "expected", label: "Colis attendus" },
  { id: "all", label: "Tous les colis" },
  { id: "unident", label: "À identifier" },
];

export default function AdminParcels() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const canDelete = user?.roles?.includes("ADMIN");
  const [tab, setTab] = useState("expected");
  const [list, setList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState(BLANK);
  const [unidentified, setUnidentified] = useState(false);
  const [saving, setSaving] = useState(false);
  const [selectedPackage, setSelectedPackage] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = tab === "expected" ? { status: "EXPECTED" } : tab === "unident" ? { unidentified: true } : {};
      const { data } = await api.get("/admin/packages", { params });
      setList(data);
    } catch (err) {
      toast.error(apiError(err.response?.data?.detail) || "Impossible de charger les colis.");
    } finally { setLoading(false); }
  }, [tab]);
  useEffect(() => { load(); }, [load]);

  const removePackage = async () => {
    if (!selectedPackage) return;
    setDeleting(true);
    try {
      await api.delete(`/admin/packages/${selectedPackage.id}`);
      toast.success(`Colis ${selectedPackage.reference} supprimé.`);
      setSelectedPackage(null);
      await load();
    } catch (err) {
      toast.error(apiError(err.response?.data?.detail) || "Impossible de supprimer ce colis.");
    } finally { setDeleting(false); }
  };

  const receive = async (e) => {
    e.preventDefault();
    if (!form.weight_kg) {
      toast.error("Renseignez le poids réel pour enregistrer la réception.");
      return;
    }
    if (!unidentified && !form.customer_reference.trim()) {
      toast.error("Saisissez la référence du client ou choisissez « Colis non identifié ».");
      return;
    }
    const dimensions = [form.length_cm, form.width_cm, form.height_cm];
    if (dimensions.some(Boolean) && !dimensions.every(Boolean)) {
      toast.error("Renseignez les trois dimensions pour calculer le poids volumétrique.");
      return;
    }
    setSaving(true);
    try {
      const payload = { auto_store: true };
      if (!unidentified && form.customer_reference) payload.customer_reference = form.customer_reference;
      ["merchant_name", "tracking_in", "storage_location", "content_category", "notes"].forEach((key) => { if (form[key]) payload[key] = form[key]; });
      ["weight_kg", "length_cm", "width_cm", "height_cm", "declared_value"].forEach((key) => { if (form[key]) payload[key] = Number(form[key]); });
      const { data } = await api.post("/admin/packages/receive", payload);
      toast.success(`Colis ${data.reference} reçu au hub.`);
      setForm(BLANK);
      setTab("all");
      navigate(`/admin/parcels/${data.id}`);
    } catch (err) { toast.error(apiError(err.response?.data?.detail) || err.message); }
    finally { setSaving(false); }
  };

  const empty = tab === "expected"
    ? { title: "Aucun colis attendu", description: "Les colis déclarés par les clients apparaîtront ici. Ouvrez un dossier pour confirmer la réception et la pesée : le devis part automatiquement au client." }
    : tab === "unident"
      ? { title: "Aucun colis à identifier", description: "Les colis reçus sans référence client apparaîtront ici pour être rattachés." }
      : { title: "Aucun colis", description: "Réceptionnez un colis avec le formulaire ci-dessus." };

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Back-office" title="Colis" subtitle="Traitez les colis attendus, confirmez leur réception et suivez leur parcours jusqu’au stockage." />

      <Card className="rounded-2xl border-border shadow-card"><CardContent className="p-5 sm:p-6">
        <div className="mb-4 flex items-center gap-2">
          <PackageCheck className="h-5 w-5 text-accent" />
          <div><h2 className="text-base font-semibold">Réceptionner un colis non déclaré</h2><p className="text-xs text-muted-foreground">Pour les colis attendus d’un client, ouvrez leur dossier dans l’onglet « Colis attendus ».</p></div>
        </div>
        <form onSubmit={receive} className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative min-w-[240px] flex-1">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input data-testid="receive-reference" disabled={unidentified} value={form.customer_reference} onChange={(e) => setForm((f) => ({ ...f, customer_reference: e.target.value.toUpperCase() }))} className="h-11 rounded-xl pl-10" placeholder="Référence client (ERM-XXXXXX)" />
            </div>
            <Button type="button" variant={unidentified ? "default" : "outline"} data-testid="toggle-unidentified" onClick={() => setUnidentified((v) => !v)} className={cn("rounded-xl", unidentified && "bg-accent text-white hover:bg-[#D45A2C]")}>Colis non identifié</Button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5"><Label>Marchand</Label><Input data-testid="receive-merchant" value={form.merchant_name} onChange={(e) => setForm((f) => ({ ...f, merchant_name: e.target.value }))} className="h-11 rounded-xl" /></div>
            <div className="space-y-1.5"><Label>N° de suivi</Label><Input value={form.tracking_in} onChange={(e) => setForm((f) => ({ ...f, tracking_in: e.target.value }))} className="h-11 rounded-xl" /></div>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="space-y-1.5"><Label>Poids (kg)</Label><Input type="number" min="0.01" step="0.01" data-testid="receive-weight" value={form.weight_kg} onChange={(e) => setForm((f) => ({ ...f, weight_kg: e.target.value }))} className="h-11 rounded-xl" /></div>
            <div className="space-y-1.5"><Label>L (cm)</Label><Input type="number" min="0.1" step="0.1" value={form.length_cm} onChange={(e) => setForm((f) => ({ ...f, length_cm: e.target.value }))} className="h-11 rounded-xl" /></div>
            <div className="space-y-1.5"><Label>l (cm)</Label><Input type="number" min="0.1" step="0.1" value={form.width_cm} onChange={(e) => setForm((f) => ({ ...f, width_cm: e.target.value }))} className="h-11 rounded-xl" /></div>
            <div className="space-y-1.5"><Label>H (cm)</Label><Input type="number" min="0.1" step="0.1" value={form.height_cm} onChange={(e) => setForm((f) => ({ ...f, height_cm: e.target.value }))} className="h-11 rounded-xl" /></div>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1.5"><Label>Emplacement</Label><Input value={form.storage_location} onChange={(e) => setForm((f) => ({ ...f, storage_location: e.target.value }))} className="h-11 rounded-xl" placeholder="A-12" /></div>
            <div className="space-y-1.5"><Label>Contenu</Label><Input value={form.content_category} onChange={(e) => setForm((f) => ({ ...f, content_category: e.target.value }))} className="h-11 rounded-xl" /></div>
            <div className="space-y-1.5"><Label>Valeur déclarée (€)</Label><Input type="number" min="0" step="0.01" value={form.declared_value} onChange={(e) => setForm((f) => ({ ...f, declared_value: e.target.value }))} className="h-11 rounded-xl" /></div>
          </div>
          <p className="text-xs text-muted-foreground">Avec une référence client, le colis est mis en stock et le devis d’expédition part automatiquement au client. Sans référence, il passe dans « À identifier ».</p>
          <Button type="submit" disabled={saving || !form.weight_kg} data-testid="receive-submit" className="rounded-xl bg-accent text-white hover:bg-[#D45A2C]">{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : "Enregistrer la réception"}</Button>
        </form>
      </CardContent></Card>

      <div className="flex flex-wrap items-center gap-2">
        {TABS.map((item) => <button key={item.id} type="button" data-testid={`tab-${item.id}`} onClick={() => setTab(item.id)} className={cn("rounded-full border px-4 py-2 text-sm font-medium", tab === item.id ? "border-accent bg-accent text-white" : "border-border text-muted-foreground hover:bg-secondary/60")}>{item.label}</button>)}
        <Button type="button" variant="outline" size="icon" aria-label="Actualiser la liste" onClick={load} disabled={loading} className="ml-auto rounded-full"><RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} /></Button>
      </div>

      {loading ? <div className="h-40 animate-pulse rounded-2xl bg-muted" /> : list.length === 0 ? (
        <EmptyState icon={PackageCheck} testId="admin-parcels-empty" title={empty.title} description={empty.description} />
      ) : (
        <div className="space-y-3" data-testid="admin-parcels-list">
          {list.map((p) => (
            <Card key={p.id} className="rounded-2xl border-border">
              <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2"><span className="font-mono font-semibold">{p.reference}</span><StatusBadge status={p.status} /></div>
                  <p className="mt-1 truncate text-sm text-muted-foreground">{p.merchant_name || "Marchand non renseigné"}{p.tracking_in ? ` · Suivi ${p.tracking_in}` : ""}</p>
                  <p className="text-xs text-muted-foreground">{p.billable_weight_kg ? `${p.billable_weight_kg} kg facturables` : "Poids à vérifier"}{p.storage_location ? ` · Emplacement ${p.storage_location}` : ""}</p>
                </div>
                <div className="flex shrink-0 gap-2">
                  <Button type="button" variant="outline" onClick={() => navigate(`/admin/parcels/${p.id}`)} data-testid={`open-package-${p.reference}`} className="rounded-xl">
                    {p.status === "EXPECTED" ? "Réceptionner et traiter" : "Ouvrir le dossier"}<ArrowUpRight className="ml-2 h-4 w-4" />
                  </Button>
                  {canDelete && <Button type="button" variant="outline" size="icon" aria-label={`Supprimer le colis ${p.reference}`} onClick={() => setSelectedPackage(p)} data-testid={`delete-package-${p.reference}`} className="rounded-xl text-destructive hover:bg-destructive/10 hover:text-destructive">
                    <Trash2 className="h-4 w-4" />
                  </Button>}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <AlertDialog open={Boolean(selectedPackage)} onOpenChange={(open) => !open && !deleting && setSelectedPackage(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Supprimer ce colis ?</AlertDialogTitle>
            <AlertDialogDescription>
              Le colis {selectedPackage?.reference} et ses photos, articles et événements de suivi seront supprimés définitivement. Cette action est irréversible.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Annuler</AlertDialogCancel>
            <AlertDialogAction disabled={deleting} onClick={(event) => { event.preventDefault(); removePackage(); }} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              {deleting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
              Supprimer
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
