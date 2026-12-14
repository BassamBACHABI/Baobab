"""L'accueil affiche les hubs actifs où déposer un colis en main propre (ville et pays, sans adresse)."""
import os
import requests

BASE = os.environ.get("REACT_APP_BACKEND_URL", "http://127.0.0.1:8765").rstrip("/") + "/api"


def test_public_pricing_lists_active_hubs_without_address():
    data = requests.get(f"{BASE}/public/pricing", timeout=30).json()
    hubs = data.get("hubs")
    assert isinstance(hubs, list) and hubs, "au moins un hub actif attendu (seed)"
    for h in hubs:
        assert set(h) == {"name", "city", "country"}
        assert h["city"]
