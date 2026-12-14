// Icônes officielles des boutiques (public/stores), aussi utilisées sur la page Achats du client.
export const STORES = {
  sephora: { name: "Sephora", icon: "/stores/sephora.png" },
  shein: { name: "Shein", icon: "/stores/shein.png" },
  zara: { name: "Zara", icon: "/stores/zara.png" },
  hm: { name: "H&M", icon: "/stores/hm.png" },
  zalando: { name: "Zalando", icon: "/stores/zalando.png" },
  kiabi: { name: "Kiabi", icon: "/stores/kiabi.png" },
  amazon: { name: "Amazon", icon: "/stores/amazon.png" },
  decathlon: { name: "Decathlon", icon: "/stores/decathlon.png" },
};

export function StoreChip({ id, className = "" }) {
  const s = STORES[id];
  if (!s) return null;
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full bg-white px-2.5 py-1 text-xs font-semibold text-[#0B2046] shadow-sm ${className}`}>
      <img src={s.icon} alt="" className="h-4 w-4 rounded-sm object-contain" loading="lazy" />
      {s.name}
    </span>
  );
}
