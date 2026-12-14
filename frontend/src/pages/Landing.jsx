import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import { api } from "@/lib/api";
import {
  ArrowRight,
  MapPin,
  Scale,
  Plane,
  Package,
  Wallet,
  BellRing,
  Camera,
  Clock,
  FileCheck2,
  Home,
  Calculator,
  CheckCircle2,
  Plus,
  Minus,
  Gift,
  ShoppingBag,
  ArrowLeftRight,
  Warehouse,
  HandHeart,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Logo, LogoMark } from "@/components/brand/Logo";
import { WhatsAppButton } from "@/components/common/WhatsAppButton";
import { ThemeToggle } from "@/components/theme/ThemeToggle";
import { Input } from "@/components/ui/input";
import { HeroCarousel } from "@/components/landing/HeroCarousel";
import { StoreChip, STORES } from "@/components/landing/stores";

// Photos hébergées dans l'app (public/images). À remplacer par vos propres photos (hub, colis, Bénin).
const IMG = {
  hero: "/images/hero.jpg",
  warehouse: "/images/warehouse.jpg",
  boxes: "/images/boxes.jpg",
  phone: "/images/phone.jpg",
  customer: "/images/customer.jpg",
  proxy: "/images/proxy.jpg",
};

const STATS = [
  { value: "2–3 jours", label: "Livraison par avion après envoi" },
  { value: "Relais offert", label: "Retrait au point relais gratuit, ou à domicile" },
  { value: "Temps réel", label: "Suivi de chaque colis + notifications" },
  { value: "EUR & FCFA", label: "Devis transparent dans les deux devises" },
];

const FEATURES = [
  { icon: MapPin, title: "Une adresse en Europe", text: "Recevez une adresse de réception avec votre référence client unique et faites-y livrer tous vos achats." },
  { icon: Calculator, title: "Tarif transparent", text: "Coût calculé au poids facturable (réel ou volumétrique), affiché en euros et en francs CFA avant paiement." },
  { icon: BellRing, title: "Suivi & notifications", text: "Frise de suivi en temps réel, e-mails et notifications push à chaque étape jusqu'à la livraison." },
  { icon: Camera, title: "Sécurité & photos", text: "Photos de vos colis au hub, pesée officielle et historique complet des statuts, isolés et privés." },
];

const STEPS = [
  { icon: MapPin, title: "Créez votre espace", text: "Obtenez votre adresse de réception et votre référence client unique." },
  { icon: Package, title: "Faites livrer vos achats", text: "Ajoutez la référence client au nom ou au complément d’adresse de votre commande." },
  { icon: Scale, title: "Recevez le devis", text: "Au hub, le colis est enregistré, pesé et photographié. Le prix tient compte du poids facturable." },
  { icon: FileCheck2, title: "Validez et suivez", text: "Choisissez le mode de livraison, transmettez votre justificatif, puis suivez chaque étape." },
];

const SERVICES = [
  {
    img: IMG.boxes,
    eyebrow: "Consolidation",
    title: "Regroupez vos achats en un seul envoi",
    text: "Faites livrer plusieurs commandes à votre adresse de réception : nous les regroupons pour optimiser le poids et réduire vos frais d'expédition vers le Bénin.",
    points: ["Achats multi-boutiques", "Poids facturable optimisé", "Un seul règlement"],
  },
  {
    img: IMG.warehouse,
    eyebrow: "Réception & pesée",
    title: "Un hub qui prend soin de vos colis",
    text: "Chaque colis est enregistré, pesé (poids réel et volumétrique) et photographié. Vous savez exactement ce qui est arrivé et ce que vous payez.",
    points: ["Pesée officielle", "Photos privées au hub", "Historique des statuts"],
    reverse: true,
  },
  {
    img: IMG.phone,
    eyebrow: "Suivi en temps réel",
    title: "Suivez tout depuis votre téléphone",
    text: "Application installable (PWA) : suivez vos colis et expéditions, recevez des notifications push et retrouvez l'essentiel même hors connexion.",
    points: ["Notifications push", "Devis EUR / FCFA", "Installable sur mobile"],
  },
];

const FAQ = [
  { q: "Comment obtenir mon adresse de réception en Europe ?", a: "Créez votre espace client : une adresse de réception et une référence client unique vous sont attribuées immédiatement. Ajoutez cette référence au nom du destinataire lors de vos achats." },
  { q: "Puis-je envoyer un colis du Bénin vers l'Europe ?", a: "Oui. Nous acheminons aussi les colis du Bénin vers la France et l'Europe. Le tarif est établi sur devis : écrivez-nous depuis le support de votre espace client en indiquant le contenu, le poids approximatif et la destination." },
  { q: "Puis-je déposer mon colis directement au hub ?", a: "Oui, vous pouvez nous remettre vos colis en main propre dans nos hubs. Prévenez-nous avant de passer via le support de votre espace client : nous vous communiquons l'adresse et les horaires." },
  { q: "Comment le coût d'expédition est-il calculé ?", a: "Nous appliquons le poids facturable, c'est-à-dire le plus élevé entre le poids réel et le poids volumétrique (L×l×H ÷ diviseur). Le devis s'affiche en euros et en francs CFA avant tout paiement, et reste figé une fois validé." },
  { q: "Quels sont les délais de livraison ?", a: "L'acheminement se fait principalement par avion : comptez 2 à 3 jours après l'envoi depuis notre hub, puis la livraison au point relais ou à domicile au Bénin." },
  { q: "Comment se passe le paiement ?", a: "Réglez par Wero, PayPal ou virement IBAN, puis transmettez votre justificatif depuis votre espace client. L’équipe vérifie le paiement avant de confirmer l’expédition." },
  { q: "Quels formats sont acceptés pour le justificatif ?", a: "Vous pouvez transmettre une image JPG, PNG ou WebP, ou un PDF de 4 Mo maximum depuis votre espace client. Les photos sont réduites automatiquement." },
  { q: "Puis-je regrouper plusieurs colis ?", a: "Oui. Les colis reçus à votre adresse peuvent être rassemblés dans une même demande d’expédition. Le devis est calculé sur leur poids facturable total." },
  { q: "Mes colis et mes données sont-ils protégés ?", a: "Oui. Chaque client ne voit que ses propres colis et expéditions. Les photos et informations sont privées, et l'accès est strictement contrôlé côté serveur." },
];

function formatEUR(amount) {
  return new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 2 }).format(amount);
}

function formatXOF(amount) {
  return new Intl.NumberFormat("fr-FR", { style: "currency", currency: "XOF", maximumFractionDigits: 0 }).format(amount);
}

function FaqItem({ item, open, onToggle, index }) {
  return (
    <div className="border-b border-border" data-testid={`faq-item-${index}`}>
      <button
        onClick={onToggle}
        className="flex w-full items-center justify-between gap-4 py-5 text-left"
        data-testid={`faq-toggle-${index}`}
      >
        <span className="text-base font-semibold text-foreground">{item.q}</span>
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent/10 text-accent">
          {open ? <Minus className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
        </span>
      </button>
      {open && (
        <p className="pb-5 pr-10 text-sm leading-relaxed text-muted-foreground">{item.a}</p>
      )}
    </div>
  );
}

// Le retrait au point relais est offert ; la livraison à domicile est à la charge du client (montant non affiché).
const zoneFeeLabel = (zone) => (zone.delivery_mode === "HOME" ? "À votre charge" : "Offert");

export default function Landing() {
  const [openFaq, setOpenFaq] = useState(0);
  const [pricing, setPricing] = useState({ tariffs: [], delivery_zones: [], eur_xof_rate: "655.957", volumetric_divisor: 5000 });
  const [pricingLoading, setPricingLoading] = useState(true);
  const [pricingError, setPricingError] = useState(false);
  const [weight, setWeight] = useState("2");
  const [dimensions, setDimensions] = useState({ length: "", width: "", height: "" });

  useEffect(() => {
    // Quelques nouvelles tentatives discrètes si l'API est momentanément indisponible.
    let cancelled = false;
    const load = (attempt) => api.get("/public/pricing")
      .then(({ data }) => { if (!cancelled) { setPricing(data); setPricingLoading(false); } })
      .catch(() => {
        if (cancelled) return;
        if (attempt < 3) setTimeout(() => load(attempt + 1), 1500 * attempt);
        else { setPricingError(true); setPricingLoading(false); }
      });
    load(1);
    return () => { cancelled = true; };
  }, []);

  const tariffs = pricing.tariffs || [];
  const deliveryZones = pricing.delivery_zones || [];
  const hubs = pricing.hubs || [];
  const eurXofRate = Number(pricing.eur_xof_rate) || 655.957;
  const divisor = Number(pricing.volumetric_divisor) || 5000;
  const realWeight = Number(weight) || 0;
  const hasDimensions = Object.values(dimensions).every((value) => Number(value) > 0);
  const volumetricWeight = hasDimensions
    ? (Number(dimensions.length) * Number(dimensions.width) * Number(dimensions.height)) / divisor
    : 0;
  const billableWeight = Math.max(realWeight, volumetricWeight);
  const selectedTariff = billableWeight > 0 ? tariffs.find((tariff) =>
    billableWeight >= Number(tariff.min_weight_kg) && billableWeight <= Number(tariff.max_weight_kg)
  ) : null;
  const transportCost = selectedTariff
    ? billableWeight * Number(selectedTariff.price_per_kg) + Number(selectedTariff.fixed_fee || 0)
    : null;
  const totalCostXof = transportCost !== null ? transportCost * eurXofRate : null;
  const totalCostEur = totalCostXof !== null ? totalCostXof / eurXofRate : null;

  return (
    <div className="min-h-screen bg-background">
      <div className="bg-accent px-4 py-2 text-center text-xs font-semibold text-white sm:text-sm" data-testid="landing-promo-bar">
        <Gift className="mr-1.5 inline h-4 w-4 align-[-3px]" />
        Retrait au point relais offert · Achats en Europe sans commission
      </div>
      <header className="sticky top-0 z-40 border-b border-border bg-background/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 sm:px-6">
          <Logo />
          <a href="#tarifs" className="text-sm font-semibold text-accent md:hidden">Tarifs</a>
          <nav className="hidden items-center gap-7 text-sm font-medium text-muted-foreground md:flex" aria-label="Navigation principale">
            <a href="#services" className="transition-colors hover:text-foreground">Services</a>
            <a href="#deux-sens" className="transition-colors hover:text-foreground">Bénin → Europe</a>
            <a href="#tarifs" className="transition-colors hover:text-foreground">Tarifs</a>
            <a href="#livraison" className="transition-colors hover:text-foreground">Livraison</a>
            <a href="#paiement" className="transition-colors hover:text-foreground">Paiement</a>
            <a href="#comment-ca-marche" className="transition-colors hover:text-foreground">Comment ça marche</a>
          </nav>
          <div className="flex items-center gap-2">
            <ThemeToggle />
            <Button asChild className="rounded-xl bg-accent text-white hover:bg-[#D45A2C]" data-testid="landing-client-cta">
              <Link to="/login">Espace client</Link>
            </Button>
          </div>
        </div>
      </header>

      <main>
        {/* Hero */}
        <section className="mx-auto max-w-6xl px-4 pb-8 pt-14 sm:px-6 sm:pt-20">
          <div className="grid items-center gap-10 lg:grid-cols-2">
            <div className="animate-fade-up">
              <p className="text-xs font-bold uppercase tracking-widest text-accent">
                Transit de colis · Europe ⇄ Bénin
              </p>
              <h1 className="mt-3 text-3xl font-extrabold leading-tight tracking-tight text-foreground sm:text-4xl lg:text-5xl">
                Faites venir vos achats d'Europe
                <span className="text-accent"> jusqu'au Bénin</span>, en toute confiance.
              </h1>
              <p className="mt-5 max-w-xl text-base leading-relaxed text-muted-foreground">
                Achetez où vous voulez en Europe, livrez à votre adresse de réception, et
                laissez-nous acheminer vos colis
                <span className="font-semibold text-foreground"> par avion, en 2 à 3 jours</span>.
                Réception, pesée, expédition et suivi — tout au même endroit.
              </p>
              <div className="mt-8 flex flex-col gap-3 sm:flex-row">
                <Button asChild size="lg" className="h-12 rounded-xl bg-accent px-7 text-base text-white shadow-cta hover:bg-[#D45A2C]" data-testid="hero-client-cta">
                  <Link to="/login">Commencer <ArrowRight className="ml-1.5 h-5 w-5" /></Link>
                </Button>
                <Button asChild size="lg" variant="outline" className="h-12 rounded-xl px-7 text-base" data-testid="hero-proxy-cta">
                  <Link to="/login"><ShoppingBag className="mr-1.5 h-5 w-5" /> On achète pour vous</Link>
                </Button>
              </div>
              <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-muted-foreground">
                <span className="flex items-center gap-2"><Camera className="h-4 w-4 text-accent" /> Colis photographiés à réception</span>
                <span className="flex items-center gap-2"><Clock className="h-4 w-4 text-accent" /> 2–3 jours par avion</span>
                <span className="flex items-center gap-2"><Wallet className="h-4 w-4 text-accent" /> Tarifs EUR & FCFA</span>
              </div>
            </div>

            <div className="relative animate-fade-up">
              <HeroCarousel />
            </div>
          </div>
        </section>

        {/* Stats band */}
        <section className="mx-auto mt-10 max-w-6xl px-4 sm:px-6">
          <div className="grid grid-cols-2 gap-px overflow-hidden rounded-3xl border border-border bg-border md:grid-cols-4">
            {STATS.map((s) => (
              <div key={s.label} className="bg-card p-6 text-center">
                <p className="text-2xl font-extrabold tracking-tight text-accent sm:text-3xl">{s.value}</p>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{s.label}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Dans les deux sens + dépôt en main propre */}
        <section id="deux-sens" className="scroll-mt-24 mx-auto max-w-6xl px-4 pt-14 sm:px-6 sm:pt-20" data-testid="landing-two-ways">
          <div className="max-w-2xl">
            <p className="text-xs font-bold uppercase tracking-widest text-accent">Dans les deux sens</p>
            <h2 className="mt-2 text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
              De l’Europe au Bénin, et du Bénin vers l’Europe
            </h2>
          </div>
          <div className="mt-8 grid gap-5 md:grid-cols-2">
            <article className="rounded-2xl border border-border bg-card p-6 shadow-card" data-testid="landing-way-eu-bj">
              <div className="flex items-center gap-3">
                <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-accent/10 text-accent"><Plane className="h-6 w-6" /></div>
                <h3 className="text-lg font-bold text-foreground">Europe → Bénin</h3>
              </div>
              <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                Faites livrer vos achats à votre adresse de réception, ou confiez-nous vos colis. Envoi par avion en 2 à 3 jours, retrait au point relais offert.
              </p>
              <a href="#tarifs" className="mt-4 inline-flex items-center text-sm font-semibold text-accent hover:underline">Voir les tarifs <ArrowRight className="ml-1 h-4 w-4" /></a>
            </article>
            <article className="rounded-2xl border border-border bg-card p-6 shadow-card" data-testid="landing-way-bj-eu">
              <div className="flex items-center gap-3">
                <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-accent/10 text-accent"><ArrowLeftRight className="h-6 w-6" /></div>
                <h3 className="text-lg font-bold text-foreground">Bénin → Europe</h3>
              </div>
              <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                Envoyez aussi vos colis du Bénin vers la France et l’Europe : produits locaux, tissus, documents, cadeaux pour vos proches. Tarif sur devis.
              </p>
              <Link to="/login" className="mt-4 inline-flex items-center text-sm font-semibold text-accent hover:underline" data-testid="landing-bj-eu-cta">Demander un devis <ArrowRight className="ml-1 h-4 w-4" /></Link>
            </article>
          </div>
          <div className="mt-5 flex flex-col gap-4 rounded-2xl bg-primary p-6 text-white sm:flex-row sm:items-center" data-testid="landing-hand-drop">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-white/10 text-accent"><HandHeart className="h-6 w-6" /></div>
            <div className="flex-1">
              <h3 className="text-base font-bold">Déposez vos colis en main propre</h3>
              <p className="mt-1 text-sm leading-relaxed text-white/75">
                Vous pouvez nous remettre vos colis directement dans nos hubs. Prévenez-nous via le support de votre espace client : nous vous communiquons l’adresse et les horaires.
              </p>
            </div>
            {hubs.length > 0 && (
              <div className="flex flex-wrap gap-2 sm:max-w-[45%] sm:justify-end">
                {hubs.map((h) => (
                  <span key={`${h.country}-${h.city}-${h.name}`} className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-sm font-semibold">
                    <Warehouse className="h-4 w-4 text-accent" /> {h.city}{h.country ? ` · ${h.country}` : ""}
                  </span>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Le nom */}
        <section className="mx-auto mt-10 max-w-6xl px-4 sm:px-6" data-testid="landing-name">
          <div className="flex flex-col items-start gap-4 rounded-3xl bg-primary px-6 py-7 text-white sm:flex-row sm:items-center sm:px-8">
            <LogoMark className="h-12 w-12 shrink-0 ring-1 ring-white/20 rounded-[11px]" />
            <p className="text-base leading-relaxed text-white/85 sm:text-lg">
              <span className="font-bold text-white">Pourquoi « ẸrùMi » ?</span> En yoruba, <em className="font-semibold not-italic text-accent">ẹrù mi</em> veut dire
              « mes bagages ». Vos colis ne sont pas de simples numéros : nous en prenons soin comme s'ils étaient les nôtres, de l'Europe jusqu'au Bénin.
            </p>
          </div>
        </section>

        {/* Pourquoi */}
        <section className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20">
          <div className="max-w-2xl">
            <p className="text-xs font-bold uppercase tracking-widest text-accent">Pourquoi ẸrùMi</p>
            <h2 className="mt-2 text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
              Tout pour recevoir vos colis sereinement
            </h2>
          </div>
          <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {FEATURES.map((f) => (
              <div key={f.title} data-testid={`landing-feature-${f.title}`} className="rounded-2xl border border-border bg-card p-6 shadow-card transition-transform hover:-translate-y-1">
                <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-accent/10 text-accent">
                  <f.icon className="h-6 w-6" />
                </div>
                <h3 className="mt-4 text-base font-semibold text-foreground">{f.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{f.text}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Comment ça marche */}
        <section id="comment-ca-marche" className="scroll-mt-24 border-y border-border bg-secondary/40">
          <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20">
            <div className="max-w-2xl">
              <p className="text-xs font-bold uppercase tracking-widest text-accent">Comment ça marche</p>
              <h2 className="mt-2 text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
                Quatre étapes simples, de l'Europe à votre porte
              </h2>
            </div>
            <div className="mt-10 grid gap-5 sm:gap-6 sm:grid-cols-2 xl:grid-cols-4">
              {STEPS.map((step, i) => (
                <div key={step.title} data-testid={`landing-step-${i}`} className="rounded-2xl border border-border bg-card p-6 shadow-card">
                  <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-accent/10 text-accent">
                    <step.icon className="h-6 w-6" />
                  </div>
                  <div className="mt-4 flex items-center gap-2">
                    <span className="text-xs font-bold text-accent">0{i + 1}</span>
                    <h3 className="text-lg font-semibold text-foreground">{step.title}</h3>
                  </div>
                  <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{step.text}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Services illustrés (image + texte) */}
        <section id="services" className="scroll-mt-24 mx-auto max-w-6xl space-y-16 px-4 py-14 sm:px-6 sm:py-20">
          {SERVICES.map((s) => (
            <div key={s.title} className="grid items-center gap-8 lg:grid-cols-2" data-testid={`landing-service-${s.eyebrow}`}>
              <div className={`overflow-hidden rounded-3xl border border-border shadow-card ${s.reverse ? "lg:order-2" : ""}`}>
                <img src={s.img} alt={s.title} className="h-full max-h-[380px] w-full object-cover" loading="lazy" />
              </div>
              <div className={s.reverse ? "lg:order-1" : ""}>
                <p className="text-xs font-bold uppercase tracking-widest text-accent">{s.eyebrow}</p>
                <h3 className="mt-2 text-2xl font-bold tracking-tight text-foreground sm:text-3xl">{s.title}</h3>
                <p className="mt-3 text-base leading-relaxed text-muted-foreground">{s.text}</p>
                <ul className="mt-5 space-y-2">
                  {s.points.map((p) => (
                    <li key={p} className="flex items-center gap-2 text-sm text-foreground">
                      <CheckCircle2 className="h-4 w-4 text-accent" /> {p}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          ))}
        </section>

        {/* Service Achats pour moi (Proxy Shopping) */}
        <section className="border-y border-border bg-[#0B2046] text-white" data-testid="landing-proxy-section">
          <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20">
            <div className="grid items-center gap-8 lg:grid-cols-2">
              <div className="overflow-hidden rounded-3xl border border-white/10 shadow-card">
                <img src={IMG.proxy} alt="Achats en ligne en Europe livrés au Bénin" className="h-full max-h-[400px] w-full object-cover" loading="lazy" />
              </div>
              <div>
                <p className="text-xs font-bold uppercase tracking-widest text-accent">Nouveau service</p>
                <h2 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">Achats pour moi : nous achetons en Europe pour vous</h2>
                <p className="mt-3 text-base leading-relaxed text-white/70">
                  Pas de carte bancaire européenne ? Un vendeur qui ne livre qu'en Europe ? Envoyez-nous les
                  liens de vos articles : <span className="font-semibold text-white">ẸrùMi</span> les achète,
                  les réceptionne à son hub, puis vous les expédie au Bénin.
                </p>
                <ul className="mt-5 space-y-2">
                  {["Envoyez simplement les liens produits", "Devis clair : prix des articles, sans commission", "Wero, PayPal ou virement avec justificatif", "Réception, photo et expédition vers le Bénin"].map((p) => (
                    <li key={p} className="flex items-center gap-2 text-sm"><CheckCircle2 className="h-4 w-4 text-accent" /> {p}</li>
                  ))}
                </ul>
                <p className="mt-6 text-xs font-semibold uppercase tracking-widest text-white/60">Vos boutiques préférées, et toutes les autres</p>
                <div className="mt-2 flex flex-wrap gap-2" data-testid="landing-proxy-stores">
                  {Object.keys(STORES).map((id) => <StoreChip key={id} id={id} className="px-3 py-1.5 text-sm" />)}
                </div>
                <Button asChild size="lg" className="mt-6 h-12 rounded-xl bg-accent px-7 text-base text-white shadow-cta hover:bg-[#D45A2C]" data-testid="landing-proxy-cta">
                  <Link to="/login">Demander un achat <ArrowRight className="ml-1.5 h-5 w-5" /></Link>
                </Button>
              </div>
            </div>
          </div>
        </section>

        {/* Tarifs */}
        <section id="tarifs" className="scroll-mt-16 border-y border-border bg-secondary/40">
          <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20">
            <div className="flex flex-col gap-5 md:flex-row md:items-end md:justify-between">
              <div className="max-w-2xl">
                <p className="text-xs font-bold uppercase tracking-widest text-accent">Tarifs France → Bénin</p>
                <h2 className="mt-2 text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
                  Estimez le coût de votre envoi
                </h2>
                <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                  Le tarif dépend du poids facturable de votre colis. Le retrait au point relais est offert. Les montants sont affichés en euros et en francs CFA. Pour un envoi du Bénin vers l’Europe, demandez un devis.
                </p>
              </div>
              <div className="flex w-fit items-center gap-2 rounded-full border border-border bg-card px-4 py-2 text-sm font-semibold text-foreground">
                <Plane className="h-4 w-4 text-accent" />
                Transport aérien
                <span className="text-muted-foreground">·</span>
                France → Bénin
              </div>
            </div>

            <div className="mt-9 grid items-start gap-6 lg:grid-cols-[1.05fr_0.95fr]">
              <div className="rounded-3xl border border-border bg-card p-5 shadow-card sm:p-7" data-testid="tariff-estimator">
                <div className="flex items-start gap-4">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-accent/10 text-accent">
                    <Calculator className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="text-lg font-bold text-foreground">Calculer une estimation</h3>
                    <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                      Saisissez le poids et, si vous les connaissez, les dimensions du colis.
                    </p>
                  </div>
                </div>

                <div className="mt-6 grid gap-4">
                  <div className="space-y-2">
                    <label htmlFor="estimate-weight" className="text-sm font-semibold text-foreground">Poids réel (kg)</label>
                    <Input
                      id="estimate-weight"
                      type="number"
                      min="0"
                      step="0.1"
                      inputMode="decimal"
                      value={weight}
                      onChange={(event) => setWeight(event.target.value)}
                      className="h-12 rounded-xl bg-background"
                      placeholder="Ex. 2,5"
                    />
                  </div>
                </div>

                <div className="mt-5">
                  <p className="text-sm font-semibold text-foreground">Dimensions (facultatif)</p>
                  <div className="mt-2 grid grid-cols-3 gap-3">
                    {[
                      ["length", "Longueur (cm)"],
                      ["width", "Largeur (cm)"],
                      ["height", "Hauteur (cm)"],
                    ].map(([field, label]) => (
                      <label key={field} className="space-y-2">
                        <span className="text-xs text-muted-foreground">{label}</span>
                        <Input
                          type="number"
                          min="0"
                          step="1"
                          inputMode="decimal"
                          value={dimensions[field]}
                          onChange={(event) => setDimensions((current) => ({ ...current, [field]: event.target.value }))}
                          className="h-11 rounded-xl bg-background"
                          aria-label={label}
                        />
                      </label>
                    ))}
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                    Poids volumétrique = longueur × largeur × hauteur ÷ {divisor}. Le poids facturable retient le plus élevé entre le poids réel et le poids volumétrique.
                  </p>
                </div>

                {pricingLoading ? (
                  <div className="mt-6 rounded-2xl bg-secondary/60 p-4 text-sm text-muted-foreground" role="status">Chargement des tarifs…</div>
                ) : pricingError ? (
                  <div className="mt-6 flex flex-col gap-3 rounded-2xl border border-border bg-secondary/50 p-4 text-sm text-foreground sm:flex-row sm:items-center sm:justify-between">
                    <span>Obtenez votre prix exact en quelques secondes depuis votre espace client.</span>
                    <Button asChild size="sm" className="w-fit rounded-xl bg-accent text-white hover:bg-[#D45A2C]">
                      <Link to="/login">Voir mon prix <ArrowRight className="ml-1 h-4 w-4" /></Link>
                    </Button>
                  </div>
                ) : selectedTariff && totalCostXof !== null ? (
                  <div className="mt-6 rounded-2xl bg-[#0B2046] p-5 text-white sm:p-6" aria-live="polite">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="text-xs font-semibold uppercase tracking-widest text-white/65">Estimation totale</p>
                        <p className="mt-2 text-3xl font-extrabold tracking-tight">{formatEUR(totalCostEur)}</p>
                        <p className="mt-1 text-sm font-semibold text-white/75">{formatXOF(totalCostXof)}</p>
                      </div>
                      <span className="rounded-full bg-white/10 px-3 py-1.5 text-xs font-semibold">
                        {billableWeight.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} kg facturables
                      </span>
                    </div>
                    <div className="mt-5 grid gap-2 border-t border-white/15 pt-4 text-sm sm:grid-cols-2">
                      <div className="flex justify-between gap-3"><span className="text-white/70">Transport</span><span className="font-semibold">{formatEUR(transportCost)}</span></div>
                      <div className="flex justify-between gap-3"><span className="text-white/70">Retrait au point relais</span><span className="font-semibold">Offert</span></div>
                    </div>
                    <p className="mt-4 text-xs leading-relaxed text-white/60">
                      Estimation indicative du transport, retrait au point relais offert. Le montant définitif est confirmé après réception et pesée au hub.
                    </p>
                  </div>
                ) : (
                  <div className="mt-6 rounded-2xl border border-border bg-secondary/50 p-4 text-sm text-muted-foreground" aria-live="polite">
                    {billableWeight <= 0
                      ? "Indiquez un poids pour afficher une estimation."
                      : "Aucune tranche tarifaire ne couvre ce poids. Contactez notre équipe pour un devis personnalisé."}
                  </div>
                )}
              </div>

              <div className="rounded-3xl border border-border bg-card p-5 shadow-card sm:p-7" data-testid="landing-tariffs">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-widest text-accent">Grille tarifaire</p>
                    <h3 className="mt-1 text-lg font-bold text-foreground">Prix du transport par poids</h3>
                  </div>
                  <Scale className="h-5 w-5 shrink-0 text-accent" />
                </div>

                <div className="mt-5 overflow-hidden rounded-2xl border border-border">
                  <div className="grid grid-cols-[1.1fr_0.9fr_0.9fr] gap-2 bg-secondary/70 px-3 py-3 text-[11px] font-bold uppercase tracking-wide text-muted-foreground sm:px-4">
                    <span>Poids</span>
                    <span className="text-right">€/kg</span>
                    <span className="text-right">FCFA/kg</span>
                  </div>
                  {pricingLoading ? (
                    <p className="px-4 py-5 text-sm text-muted-foreground">Chargement…</p>
                  ) : tariffs.length ? tariffs.map((tariff) => (
                    <div key={String(tariff.min_weight_kg) + "-" + String(tariff.max_weight_kg)} className="grid grid-cols-[1.1fr_0.9fr_0.9fr] items-center gap-2 border-t border-border px-3 py-4 sm:px-4">
                      <div>
                        <p className="text-sm font-bold text-foreground">
                          {Number(tariff.min_weight_kg) === 0
                            ? "Jusqu’à " + Number(tariff.max_weight_kg).toLocaleString("fr-FR") + " kg"
                            : "Plus de " + Number(tariff.min_weight_kg).toLocaleString("fr-FR") + " à " + Number(tariff.max_weight_kg).toLocaleString("fr-FR") + " kg"}
                        </p>
                        {Number(tariff.fixed_fee) > 0 && (
                          <p className="mt-1 text-[11px] text-muted-foreground">+ {formatEUR(Number(tariff.fixed_fee))} de frais fixes</p>
                        )}
                      </div>
                      <span className="text-right text-sm font-semibold text-foreground">{formatEUR(Number(tariff.price_per_kg))}</span>
                      <span className="text-right text-sm font-semibold text-foreground">{formatXOF(Number(tariff.price_per_kg) * eurXofRate)}</span>
                    </div>
                  )) : (
                    <p className="px-4 py-5 text-sm text-muted-foreground">
                      {pricingError ? "Consultez la grille dans votre espace client." : "Aucun tarif publié pour le moment."}
                    </p>
                  )}
                </div>

                <div className="mt-4 space-y-3 rounded-2xl bg-secondary/55 p-4">
                  <div className="flex gap-3">
                    <Scale className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      Le poids facturable est le plus élevé entre le poids réel et le poids volumétrique. Les dimensions sont calculées en centimètres.
                    </p>
                  </div>
                  <div className="flex gap-3">
                    <Wallet className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      Le montant couvre le transport jusqu’au point relais, où le retrait est offert. La livraison à domicile est en option, à votre charge. Le devis de votre espace client reste la référence avant paiement.
                    </p>
                  </div>
                </div>

                <Button asChild className="mt-5 w-full rounded-xl bg-accent text-white hover:bg-[#D45A2C]" data-testid="tariff-account-cta">
                  <Link to="/login">Créer mon envoi <ArrowRight className="ml-1.5 h-4 w-4" /></Link>
                </Button>
              </div>
            </div>
          </div>
        </section>

        {/* Livraison locale */}
        <section id="livraison" className="scroll-mt-24 border-y border-border">
          <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20">
            <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
              <div className="max-w-2xl">
                <p className="text-xs font-bold uppercase tracking-widest text-accent">À l’arrivée au Bénin</p>
                <h2 className="mt-2 text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
                  Choisissez comment recevoir votre colis
                </h2>
                <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                  Le retrait au point relais est offert. La livraison à domicile est en option, à la charge du client. Voici les options actuellement proposées à Cotonou.
                </p>
              </div>
              <Button asChild variant="outline" className="w-fit rounded-xl" data-testid="delivery-options-cta">
                <Link to="/login">Choisir dans mon espace <ArrowRight className="ml-1.5 h-4 w-4" /></Link>
              </Button>
            </div>

            <div className="mt-8 grid gap-4 sm:grid-cols-2" data-testid="delivery-options">
              {deliveryZones.length ? deliveryZones.map((zone) => {
                const Icon = zone.delivery_mode === "HOME" ? Home : MapPin;
                return (
                  <article key={zone.id} className="flex items-center gap-4 rounded-2xl border border-border bg-card p-5 shadow-card sm:p-6">
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-accent/10 text-accent">
                      <Icon className="h-5 w-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{zone.city}</p>
                      <h3 className="mt-1 text-base font-bold text-foreground">
                        {zone.delivery_mode === "HOME" ? "Livraison à domicile" : "Retrait au point relais"}
                      </h3>
                    </div>
                    <p className="shrink-0 text-right text-base font-extrabold text-foreground">{zoneFeeLabel(zone)}</p>
                  </article>
                );
              }) : (
                <p className="rounded-2xl border border-border bg-card p-5 text-sm text-muted-foreground">
                  Les options de livraison seront affichées ici dès qu’elles seront disponibles.
                </p>
              )}
            </div>
            <p className="mt-4 text-xs leading-relaxed text-muted-foreground">
              Le montant définitif figure sur votre devis.
            </p>
          </div>
        </section>

        {/* Paiement */}
        <section id="paiement" className="scroll-mt-24 border-y border-border bg-secondary/40">
          <div className="mx-auto grid max-w-6xl items-center gap-8 px-4 py-14 sm:px-6 sm:py-20 lg:grid-cols-[1.05fr_0.95fr]">
            <div>
              <p className="text-xs font-bold uppercase tracking-widest text-accent">Paiement avec justificatif</p>
              <h2 className="mt-2 text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
                Une preuve transmise, puis vérifiée par l’équipe
              </h2>
              <p className="mt-3 max-w-xl text-sm leading-relaxed text-muted-foreground">
                Après réception du devis, choisissez Wero, PayPal ou un virement IBAN. Joignez le justificatif depuis votre espace client ; l’expédition est confirmée après vérification.
              </p>

              <div className="mt-7 space-y-4">
                <div className="flex gap-4 rounded-2xl border border-border bg-card p-4">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent/10 text-accent"><Wallet className="h-5 w-5" /></span>
                  <div>
                    <h3 className="text-sm font-bold text-foreground">Wero, PayPal ou virement IBAN</h3>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">Les moyens de paiement proposés sont indiqués dans le parcours de règlement.</p>
                  </div>
                </div>
                <div className="flex gap-4 rounded-2xl border border-border bg-card p-4">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent/10 text-accent"><FileCheck2 className="h-5 w-5" /></span>
                  <div>
                    <h3 className="text-sm font-bold text-foreground">Image ou PDF</h3>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">Formats acceptés : JPG, PNG, WebP ou PDF (4 Mo maximum pour un PDF).</p>
                  </div>
                </div>
                <div className="flex gap-4 rounded-2xl border border-border bg-card p-4">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent/10 text-accent"><CheckCircle2 className="h-5 w-5" /></span>
                  <div>
                    <h3 className="text-sm font-bold text-foreground">Confirmation par l’équipe</h3>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">Le justificatif passe en vérification avant que le paiement soit confirmé et l’envoi préparé.</p>
                  </div>
                </div>
              </div>

              <Button asChild className="mt-6 rounded-xl bg-accent text-white hover:bg-[#D45A2C]" data-testid="payment-guide-cta">
                <Link to="/login">Accéder à mon espace client <ArrowRight className="ml-1.5 h-4 w-4" /></Link>
              </Button>
            </div>

            <div className="relative overflow-hidden rounded-3xl bg-[#0B2046] p-6 text-white shadow-card sm:p-8" aria-label="Illustration du trajet France vers le Bénin">
              <div className="absolute -right-14 -top-14 h-48 w-48 rounded-full border border-white/10" />
              <div className="absolute -right-5 -top-5 h-28 w-28 rounded-full border border-white/10" />
              <p className="text-xs font-bold uppercase tracking-widest text-white/60">France → Bénin</p>
              <div className="mt-8 flex items-center justify-between gap-3">
                <div className="text-center">
                  <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-white/10"><Package className="h-5 w-5 text-white" /></span>
                  <p className="mt-2 text-xs font-semibold">Votre colis</p>
                </div>
                <div className="flex flex-1 items-center px-2">
                  <span className="h-px flex-1 border-t border-dashed border-white/40" />
                  <Plane className="mx-2 h-5 w-5 shrink-0 text-accent" />
                  <span className="h-px flex-1 border-t border-dashed border-white/40" />
                </div>
                <div className="text-center">
                  <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-white/10"><MapPin className="h-5 w-5 text-white" /></span>
                  <p className="mt-2 text-xs font-semibold">Bénin</p>
                </div>
              </div>
              <div className="mt-8 rounded-2xl border border-white/10 bg-white/10 p-4">
                <div className="flex items-center gap-3">
                  <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-400/15"><FileCheck2 className="h-5 w-5 text-emerald-300" /></span>
                  <div>
                    <p className="text-sm font-bold">Justificatif transmis</p>
                    <p className="mt-0.5 text-xs text-white/65">En attente de vérification</p>
                  </div>
                </div>
              </div>
              <p className="mt-4 text-xs leading-relaxed text-white/60">
                Cette illustration résume le parcours de paiement ; le statut réel de votre dossier est visible dans votre espace client.
              </p>
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section className="border-t border-border bg-secondary/40">
          <div className="mx-auto max-w-3xl px-4 py-14 sm:px-6 sm:py-20">
            <div className="text-center">
              <p className="text-xs font-bold uppercase tracking-widest text-accent">Questions fréquentes</p>
              <h2 className="mt-2 text-2xl font-bold tracking-tight text-foreground sm:text-3xl">On répond à vos questions</h2>
            </div>
            <div className="mt-8" data-testid="landing-faq">
              {FAQ.map((item, i) => (
                <FaqItem key={i} item={item} index={i} open={openFaq === i} onToggle={() => setOpenFaq(openFaq === i ? -1 : i)} />
              ))}
            </div>
          </div>
        </section>

        {/* CTA band */}
        <section className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <div className="overflow-hidden rounded-3xl bg-[#0B2046] p-8 text-white sm:p-12">
            <div className="flex flex-col items-start justify-between gap-6 md:flex-row md:items-center">
              <div className="max-w-xl">
                <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">Prêt à recevoir vos colis au Bénin ?</h2>
                <p className="mt-2 text-sm leading-relaxed text-white/70">
                  Créez votre espace client et obtenez votre adresse de réception en Europe en quelques secondes.
                </p>
              </div>
              <Button asChild size="lg" className="h-12 rounded-xl bg-accent px-8 text-base text-white shadow-cta hover:bg-[#D45A2C]" data-testid="cta-band-client">
                <Link to="/login"><Package className="mr-1.5 h-5 w-5" /> Accéder à mon espace</Link>
              </Button>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-border">
        <div className="mx-auto grid max-w-6xl gap-6 px-4 py-10 sm:grid-cols-2 sm:px-6">
          <div>
            <Logo />
            <p className="mt-3 max-w-sm text-sm leading-relaxed text-muted-foreground">
              Service de transit de colis entre l’Europe et le Bénin, dans les deux sens : adresse de réception, dépôt en main propre dans nos hubs, pesée, expédition par avion et suivi.
            </p>
          </div>
          <div className="flex flex-col gap-2 sm:items-end">
            <div className="flex flex-wrap gap-x-5 gap-y-2 sm:justify-end">
              <a href="#tarifs" className="text-sm text-muted-foreground hover:text-accent">Tarifs</a>
              <a href="#livraison" className="text-sm text-muted-foreground hover:text-accent">Livraison</a>
              <a href="#paiement" className="text-sm text-muted-foreground hover:text-accent">Paiement</a>
              <Link to="/login" className="text-sm text-muted-foreground hover:text-accent">Espace client</Link>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">© {new Date().getFullYear()} ẸrùMi · Transit Europe ⇄ Bénin</p>
          </div>
        </div>
      </footer>
      <WhatsAppButton message="Bonjour ẸrùMi, j'ai une question sur l'envoi de colis vers le Bénin." className="bottom-5 sm:right-6" />
    </div>
  );
}
