import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ShoppingBag, Plus, Trash2, Loader2, ExternalLink, ListPlus } from "lucide-react";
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
import { Textarea } from "@/components/ui/textarea";

const emptyItem = { product_url: "", name: "", variant: "", quantity: 1, unit_price_est: "", notes: "" };

// Boutiques les plus demandées : le client y choisit ses articles puis colle les liens ici.
const STORES = [
  { name: "Shein", url: "https://fr.shein.com", icon: "/stores/shein.png" },
  { name: "Zara", url: "https://www.zara.com/fr/", icon: "/stores/zara.png" },
  { name: "H&M", url: "https://www2.hm.com/fr_fr/", icon: "/stores/hm.png" },
  { name: "Amazon", url: "https://www.amazon.fr", icon: "/stores/amazon.png" },
  { name: "Zalando", url: "https://www.zalando.fr", icon: "/stores/zalando.png" },
  { name: "Kiabi", url: "https://www.kiabi.com", icon: "/stores/kiabi.png" },
  { name: "Decathlon", url: "https://www.decathlon.fr", icon: "/stores/decathlon.png" },
  { name: "Sephora", url: "https://www.sephora.fr", icon: "/stores/sephora.png" },
];

// Extrait tous les liens d'un texte collé (un par ligne, séparés par des espaces, ou mêlés à du texte).
function extractUrls(text) {
  // Un champ d'une ligne colle les liens bout à bout : on coupe aussi devant chaque « http ».
  const found = text.match(/https?:\/\/.+?(?=https?:\/\/|[\s<>"']|$)/gi);
  if (found) return found;
  return text.split(/\s+/).map((t) => t.trim()).filter((t) => /^[\w-]+(\.[\w-]+)+\/\S*/.test(t));
}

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
  const [bulk, setBulk] = useState("");

  // Ajoute un article par lien, en remplaçant les lignes encore vides.
  const addLinks = (urls) => {
    if (!urls.length) return 0;
    setItems((arr) => {
      const kept = arr.filter((it) => it.product_url.trim() || it.name.trim());
      return [...kept, ...urls.map((u) => ({ ...emptyItem, product_url: u }))];
    });
    return urls.length;
  };
  const addBulk = () => {
    const n = addLinks(extractUrls(bulk));
    if (!n) { toast.error("Aucun lien trouvé. Collez les liens des produits, un par ligne."); return; }
    toast.success(n > 1 ? `${n} articles ajoutés` : "1 article ajouté");
    setBulk("");
  };
  // Plusieurs liens collés dans un seul champ : on les répartit automatiquement.
  const onUrlChange = (i, value) => {
    const urls = extractUrls(value);
    if (urls.length > 1) {
      setItems((arr) => {
        const before = arr.slice(0, i), after = arr.slice(i + 1);
        return [...before, { ...arr[i], product_url: urls[0] }, ...urls.slice(1).map((u) => ({ ...emptyItem, product_url: u })), ...after];
      });
      toast.success(`${urls.length} articles ajoutés`);
      return;
    }
    setItem(i, "product_url", value);
  };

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

      <Card className="rounded-2xl border-border" data-testid="proxy-stores"><CardContent className="space-y-3 p-5">
        <div>
          <h3 className="text-sm font-semibold">Faites votre shopping</h3>
          <p className="text-xs text-muted-foreground">Ouvrez une boutique, choisissez vos articles, copiez leurs liens puis collez-les dans votre demande.</p>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {STORES.map((st) => (
            <a key={st.name} href={st.url} target="_blank" rel="noopener noreferrer" data-testid={`store-${st.name}`}
               onClick={() => setCreating(true)}
               title={`Ouvrir ${st.name} dans un nouvel onglet`}
               className="group flex h-14 items-center gap-2.5 rounded-xl border border-border bg-card px-3 text-sm font-semibold transition hover:border-accent/60 hover:shadow-sm">
              <img src={st.icon} alt="" width={32} height={32} loading="lazy" className="h-8 w-8 shrink-0 rounded-lg border border-border bg-white object-contain" />
              <span className="flex-1 truncate">{st.name}</span>
              <ExternalLink className="h-3.5 w-3.5 text-muted-foreground opacity-60 group-hover:opacity-100" />
            </a>
          ))}
        </div>
        <p className="rounded-xl bg-accent/10 px-3 py-2 text-xs text-foreground" data-testid="proxy-any-store">
          <span className="font-semibold">Vous n’êtes pas limité à ces boutiques :</span> commandez sur n’importe quel site qui livre en Europe, il suffit de coller le lien de l’article.
        </p>
      </CardContent></Card>

      {creating && (
        <Card className="rounded-2xl border-accent/40 bg-accent/5 shadow-none" data-testid="proxy-create-form">
          <CardContent className="space-y-4 p-5">
            <h3 className="text-sm font-semibold">Articles à acheter</h3>
            <div className="space-y-2 rounded-xl border border-dashed border-accent/50 bg-card p-4">
              <Label className="text-xs">Plusieurs articles ? Collez tous les liens d'un coup (un par ligne)</Label>
              <Textarea data-testid="bulk-links" value={bulk} onChange={(e) => setBulk(e.target.value)} rows={3} className="rounded-xl text-sm" placeholder={"https://fr.shein.com/…\nhttps://www.zara.com/fr/…"} />
              <Button type="button" onClick={addBulk} disabled={!bulk.trim()} variant="outline" className="rounded-xl" data-testid="bulk-add-btn"><ListPlus className="mr-1.5 h-4 w-4" /> Ajouter ces liens</Button>
            </div>
            {items.map((it, i) => (
              <div key={i} className="rounded-xl border border-border bg-card p-4" data-testid={`proxy-item-${i}`}>
                <div className="space-y-1"><Label className="text-xs">Lien du produit *</Label><Input data-testid={`item-url-${i}`} inputMode="url" value={it.product_url} onChange={(e) => onUrlChange(i, e.target.value)} className="h-11 rounded-xl" placeholder="Collez le lien de l’article (n’importe quel site)" /></div>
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
        <EmptyState icon={ShoppingBag} testId="proxy-empty" title="Aucune demande d'achat" description="Créez une demande : nous établissons un devis (prix des articles et frais de livraison du site, sans commission), vous payez, nous achetons." />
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
