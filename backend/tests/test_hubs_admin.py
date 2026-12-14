"""Hubs : l'admin les modifie et les désactive ; un nouveau client reçoit toujours l'adresse d'un hub en France."""
import os
import uuid

import requests

API = os.environ.get("REACT_APP_BACKEND_URL", "http://127.0.0.1:8000").rstrip("/") + "/api"
ADMIN = (os.environ.get("TEST_ADMIN_EMAIL", "bachabi.bassam@gmail.com"), os.environ.get("TEST_ADMIN_PASSWORD", "Admin#Baobab2026"))


def _h(email, password):
    r = requests.post(f"{API}/auth/login", json={"email": email, "password": password}, timeout=15)
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def _country_id(a, code):
    return next(c["id"] for c in requests.get(f"{API}/countries", headers=a, timeout=15).json() if c["code"] == code)


def test_benin_hub_editable_and_new_clients_get_french_hub():
    a = _h(*ADMIN)
    bj = requests.post(f"{API}/hubs", headers=a, timeout=15, json={
        "country_id": _country_id(a, "BJ"), "name": "Hub Cotonou test", "address_line": "Rue 1", "city": "Cotonou",
    })
    assert bj.status_code == 200, bj.text
    hid = bj.json()["id"]
    try:
        # Modification de l'adresse et de la ville.
        r = requests.put(f"{API}/hubs/{hid}", headers=a, timeout=15, json={"address_line": " Rue 2 ", "city": "Cotonou"})
        assert r.status_code == 200 and r.json()["address_line"] == "Rue 2"

        # Le hub actif au Bénin apparaît sur l'accueil.
        cities = [h["city"] for h in requests.get(f"{API}/public/pricing", timeout=15).json()["hubs"]]
        assert "Cotonou" in cities

        # Un nouveau client reçoit quand même l'adresse d'un hub en France.
        email = f"hub-{uuid.uuid4().hex[:8]}@example.com"
        reg = requests.post(f"{API}/auth/register", timeout=15, json={"email": email, "password": "Client#2026"})
        assert reg.status_code == 200, reg.text
        c = {"Authorization": f"Bearer {reg.json()['access_token']}"}
        fwd = requests.get(f"{API}/me/forwarding-address", headers=c, timeout=15).json()[0]
        assert fwd["hub"]["country_id"] == _country_id(a, "FR")
    finally:
        # Désactivation : le hub disparaît de l'accueil.
        r = requests.put(f"{API}/hubs/{hid}", headers=a, timeout=15, json={"active": False})
        assert r.status_code == 200 and r.json()["active"] is False
    cities = [h["city"] for h in requests.get(f"{API}/public/pricing", timeout=15).json()["hubs"]]
    assert "Cotonou" not in cities


def test_cannot_deactivate_last_active_hub_and_validates_input():
    a = _h(*ADMIN)
    active = [h for h in requests.get(f"{API}/hubs", headers=a, timeout=15).json() if h.get("active") is not False]
    if len(active) == 1:
        r = requests.put(f"{API}/hubs/{active[0]['id']}", headers=a, timeout=15, json={"active": False})
        assert r.status_code == 409
    r = requests.put(f"{API}/hubs/{active[0]['id']}", headers=a, timeout=15, json={"city": ""})
    assert r.status_code == 422
    assert requests.put(f"{API}/hubs/000000000000000000000000", headers=a, timeout=15, json={"city": "X"}).status_code == 404
