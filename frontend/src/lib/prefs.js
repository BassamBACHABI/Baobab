// Préférences client mémorisées localement (confort uniquement, jamais critique).
const ZONE_KEY = "baobab.delivery_zone_id";

export function getSavedZoneId() {
  try { return window.localStorage.getItem(ZONE_KEY) || ""; } catch { return ""; }
}

export function saveZoneId(id) {
  try {
    if (id) window.localStorage.setItem(ZONE_KEY, id);
    else window.localStorage.removeItem(ZONE_KEY);
  } catch { /* stockage indisponible : on ignore */ }
}

// Zone à présélectionner : la zone mémorisée si elle existe encore, sinon la seule zone disponible.
export function pickDefaultZoneId(zones) {
  const saved = getSavedZoneId();
  if (saved && zones.some((z) => z.id === saved)) return saved;
  return zones.length === 1 ? zones[0].id : "";
}

export const zoneLabel = (z) => `${z.name} (${z.delivery_mode === "HOME" ? "Domicile" : "Point relais"})`;
