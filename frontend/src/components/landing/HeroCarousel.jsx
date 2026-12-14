import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, ChevronLeft, ChevronRight } from "lucide-react";
import { StoreChip } from "@/components/landing/stores";

// Photos des slides « achats » : Unsplash (licence libre, affichage direct autorisé).
const unsplash = (id) => `https://images.unsplash.com/${id}?auto=format&fit=crop&w=1100&q=70`;

const SLIDES = [
  {
    img: "/images/hero.jpg",
    alt: "Avion cargo en cours de chargement sur le tarmac",
    tag: "Transport",
    title: "France → Bénin par avion, en 2 à 3 jours",
    text: "Et dans l’autre sens aussi : du Bénin vers l’Europe, sur devis.",
    cta: "Envoyer un colis",
  },
  {
    img: unsplash("photo-1631730486572-226d1f595b68"),
    alt: "Flacons de fond de teint, crèmes et produits de maquillage",
    tag: "Beauté",
    title: "Maquillage et soins de Sephora, Nocibé et d’autres",
    text: "Envoyez-nous les liens, on achète pour vous et on vous livre au Bénin.",
    cta: "Commander mes produits",
    brands: ["sephora", "amazon"],
  },
  {
    img: unsplash("photo-1757866332992-723bf8d6169c"),
    alt: "Mains tressant des cheveux noirs",
    tag: "Cheveux",
    title: "Mèches, perruques et soins capillaires",
    text: "Les marques et les longueurs que vous ne trouvez pas sur place.",
    cta: "Commander mes mèches",
    brands: ["amazon"],
  },
  {
    img: unsplash("photo-1490481651871-ab68de25d43d"),
    alt: "Vêtements suspendus à un portant",
    tag: "Mode",
    title: "Vêtements et chaussures de Shein, Zara, H&M…",
    text: "Commandez sur n’importe quel site, nous nous occupons du reste.",
    cta: "Commander mes vêtements",
    brands: ["shein", "zara", "hm", "zalando", "kiabi"],
  },
];

const DELAY_MS = 6000;

export function HeroCarousel() {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const count = SLIDES.length;
  const go = useCallback((i) => setIndex((i + count) % count), [count]);
  const touchX = useRef(null);
  const onTouchStart = (e) => { touchX.current = e.touches[0].clientX; setPaused(true); };
  const onTouchEnd = (e) => {
    const dx = e.changedTouches[0].clientX - (touchX.current ?? e.changedTouches[0].clientX);
    if (Math.abs(dx) > 40) go(index + (dx < 0 ? 1 : -1));
    touchX.current = null;
    setPaused(false);
  };

  useEffect(() => {
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (paused || reduce) return undefined;
    const t = setTimeout(() => go(index + 1), DELAY_MS);
    return () => clearTimeout(t);
  }, [index, paused, go]);

  return (
    <div
      className="relative overflow-hidden rounded-3xl border border-border shadow-card"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
      role="region"
      aria-roledescription="carrousel"
      aria-label="Nos services"
      data-testid="hero-carousel"
    >
      <div className="relative aspect-square max-h-[440px] w-full sm:aspect-[4/3]">
        {SLIDES.map((s, i) => (
          <div
            key={s.tag}
            className={`absolute inset-0 transition-opacity duration-700 ${i === index ? "opacity-100" : "pointer-events-none opacity-0"}`}
            aria-hidden={i !== index}
            role="group"
            aria-roledescription="slide"
            aria-label={`${i + 1} sur ${count}`}
          >
            <img
              src={s.img}
              alt={s.alt}
              className="h-full w-full object-cover"
              loading={i === 0 ? "eager" : "lazy"}
            />
            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#0B2046]/90 via-[#0B2046]/55 to-transparent p-5 pt-16 text-white sm:p-6 sm:pt-20">
              <span className="rounded-full bg-accent px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider">{s.tag}</span>
              <p className="mt-2 text-lg font-extrabold leading-snug sm:text-xl">{s.title}</p>
              {s.text && <p className="mt-1 text-sm text-white/80">{s.text}</p>}
              {s.brands && (
                <div className="mt-3 flex flex-wrap gap-1.5" aria-label="Exemples de boutiques">
                  {s.brands.map((b) => <StoreChip key={b} id={b} />)}
                  <span className="inline-flex items-center rounded-full bg-white/15 px-2.5 py-1 text-xs font-semibold text-white">+ tous les sites</span>
                </div>
              )}
              <Link
                to="/login"
                tabIndex={i === index ? 0 : -1}
                className="mt-3 inline-flex items-center text-sm font-semibold text-white underline-offset-4 hover:underline"
                data-testid={`hero-slide-cta-${i}`}
              >
                {s.cta} <ArrowRight className="ml-1 h-4 w-4" />
              </Link>
            </div>
          </div>
        ))}
      </div>

      <div className="absolute right-3 top-3 flex items-center gap-2 rounded-full bg-black/25 px-1.5 py-1 backdrop-blur-sm">
        <button
          type="button"
          onClick={() => go(index - 1)}
          className="hidden h-7 w-7 items-center justify-center rounded-full bg-white/85 text-[#0B2046] hover:bg-white sm:flex"
          aria-label="Slide précédente"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
        <div className="flex gap-1.5 px-1">
          {SLIDES.map((s, i) => (
            <button
              key={s.tag}
              type="button"
              onClick={() => go(i)}
              className={`h-2 rounded-full transition-all ${i === index ? "w-6 bg-white" : "w-2 bg-white/55 hover:bg-white/80"}`}
              aria-label={`Afficher : ${s.tag}`}
              aria-current={i === index}
            />
          ))}
        </div>
        <button
          type="button"
          onClick={() => go(index + 1)}
          className="hidden h-7 w-7 items-center justify-center rounded-full bg-white/85 text-[#0B2046] hover:bg-white sm:flex"
          aria-label="Slide suivante"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
