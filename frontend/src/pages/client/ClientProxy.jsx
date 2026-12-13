import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ShoppingBag, Plus, Trash2, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { api, apiError } from "@/lib/api";
import { PageHeader } from "@/components/common/PageHeader";
import { EmptyState } from "@/components/common/EmptyState";
import { StatusBadge } from "@/components/common/StatusBadge";
import { ListSkeleton } from "@/components/common/ListSkeleton";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const emptyItem = { product_url: "", name: "", variant: "", quantity: 1, unit_price_est: "", notes: "" };

// Le lien suffit : boutique et nom de l'article s'en déduisent quand le client ne les précise pas.
function parseProductUrl(raw) {
  try {
    const url = new URL(/^https?:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`);
    if (!url.hostname.includes(".")) return null;
    const store = url.hostname.replace(/^www\./, "");
    const slug = url.pathname.split("/").filter(Boolean)
      .map((seg) => decodeURIComponent(seg).replace(/\.[a-z0-9]{2,5}$/i, ""))
      .filter((seg) => /[a-z]/i.test(seg) && seg.length > 3)
      .sort((a, b) => b.length - a.length)[0];
    const name = slug ? slug.replace(/[-_+]+/g, " ").trim().slice(0, 120) : `Article ${store}`;
    return { url: url.toString(), store, name };
  } catch { return null; }
}

export default function ClientProxy() {
  const navigate = useNavigate();
  const [list, setList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [items, setItems] = useState([{ ...emptyItem }]);
  const [notes, setNotes] = useState("");

  const load = async () => {
    try { const { data } = await api.get("/me/proxy-orders"); setList(data); }
    catch { toast.error("Erreur de chargement."); } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);

  const setItem = (i, k, v) => setItems((arr) => arr.map((it, idx) => (idx === i ? { ...it, [k]: v } : it)));
  const addItem = () => setItems((arr) => [...arr, { ...emptyItem }]);
  const removeItem = (i) => setItems((arr) => arr.filter((_, idx) => idx !== i));

  const submit = async () => {
    const filled = items.filter((it) => it.product_url.trim() || it.name.trim());
    if (!filled.length) { toast.error("Collez le lien d'au moins un produit."); return; }
    const clean = [];
    for (const it of filled) {
      const parsed = parseProductUrl(it.product_url);
      if (!parsed) { toast.error("Un des liens produit n'est pas valide."); return; }
      clean.push({ ...it, product_url: parsed.url, name: it.name.trim() || parsed.name, store: parsed.store });
    }
    setBusy(true);
    try {
      await api.post("/me/proxy-orders", {
        notes,
        items: clean.map((it) => ({
          product_url: it.product_url, name: it.name, variant: it.variant || null,
          quantity: Number(it.quantity) || 1, unit_price_est: Number(it.unit_price_est) || 0,
          store: it.store || null, notes: it.notes || null,
        })),
      });
      toast.success("Demande envoyée");
      setCreating(false); setItems([{ ...emptyItem }]); setNotes("");
      await load();
    } catch (err) { toast.error(apiError(err.response?.data?.detail) || err.message); } finally { setBusy(false); }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Achats pour moi"
        subtitle="Demandez à ẸrùMi d'acheter vos articles en Europe et de vous les livrer au Bénin."
        action={
          <Button className="rounded-xl bg-accent text-white hover:bg-[#D45A2C]" data-testid="new-proxy-btn" onClick={() => setCreating((v) => !v)}>
            <Plus className="mr-1.5 h-4 w-4" /> Nouvelle demande
          </Button>
        }
      />

      {creating && (
        <Card className="rounded-2xl border-accent/40 bg-accent/5 shadow-none" data-testid="proxy-create-form">
          <CardContent className="space-y-4 p-5">
            <h3 className="text-sm font-semibold">Articles à acheter</h3>
            {items.map((it, i) => (
              <div key={i} className="rounded-xl border border-border bg-card p-4" data-testid={`proxy-item-${i}`}>
                <div className="space-y-1"><Label className="text-xs">Lien du produit *</Label><Input data-testid={`item-url-${i}`} type="url" inputMode="url" value={it.product_url} onChange={(e) => setItem(i, "product_url", e.target.value)} className="h-11 rounded-xl" placeholder="Collez le lien (Amazon, Zara, Shein…)" /></div>
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <div className="space-y-1"><Label className="text-xs">Quantité</Label><Input type="number" min="1" inputMode="numeric" data-testid={`item-qty-${i}`} value={it.quantity} onChange={(e) => setItem(i, "quantity", e.target.value)} className="h-10 rounded-xl" /></div>
                  <div className="space-y-1"><Label className="text-xs">Prix indicatif (€)</Label><Input type="number" step="0.01" inputMode="decimal" data-testid={`item-price-${i}`} value={it.unit_price_est} onChange={(e) => setItem(i, "unit_price_est", e.target.value)} className="h-10 rounded-xl" /></div>
                  <div className="space-y-1"><Label className="text-xs">Taille / couleur</Label><Input value={it.variant} onChange={(e) => setItem(i, "variant", e.target.value)} className="h-10 rounded-xl" /></div>
                  <div className="space-y-1"><Label className="text-xs">Nom (facultatif)</Label><Input data-testid={`item-name-${i}`} value={it.name} onChange={(e) => setItem(i, "name", e.target.value)} className="h-10 rounded-xl" /></div>
                </div>
                {items.length > 1 && (
                  <button onClick={() => removeItem(i)} className="mt-2 inline-flex items-center gap-1 text-xs text-red-600 hover:underline" data-testid={`remove-item-${i}`}><Trash2 className="h-3.5 w-3.5" /> Retirer</button>
                )}
              </div>
            ))}
            <Button onClick={addItem} variant="outline" className="rounded-xl" data-testid="add-item-btn"><Plus className="mr-1.5 h-4 w-4" /> Ajouter un autre produit</Button>
            <div className="space-y-1"><Label className="text-xs">Notes (facultatif)</Label><Input value={notes} onChange={(e) => setNotes(e.target.value)} className="h-10 rounded-xl" /></div>
            <Button onClick={submit} disabled={busy} data-testid="submit-proxy-btn" className="w-full rounded-xl bg-accent text-white hover:bg-[#D45A2C]">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Envoyer la demande"}</Button>
          </CardContent>
        </Card>
      )}

      {loading ? <ListSkeleton rows={3} /> : list.length === 0 ? (
        <EmptyState icon={ShoppingBag} testId="proxy-empty" title="Aucune demande d'achat" description="Créez une demande : nous établissons un devis (articles + commission), vous payez, nous achetons." />
      ) : (
        <div className="space-y-3" data-testid="proxy-list">
          {list.map((o) => (
            <button key={o.id} data-testid={`proxy-${o.reference}`} onClick={() => navigate(`/client/proxy/${o.id}`)} className="w-full rounded-2xl border border-border bg-card p-4 text-left hover:bg-secondary/40">
              <div className="flex items-center justify-between"><span className="font-mono font-semibold">{o.reference}</span><StatusBadge status={o.status} /></div>
              <p className="mt-1 text-sm text-muted-foreground">{o.items?.length || 0} article(s){o.total_eur ? ` · ${o.total_eur} € · ${o.total_xof} FCFA` : ""}</p>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
