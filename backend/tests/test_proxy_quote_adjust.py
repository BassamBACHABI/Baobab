"""Devis d'achat : l'admin corrige les prix réels et ajoute les frais de livraison du site."""
import os
from decimal import Decimal

import requests

API = os.environ.get("REACT_APP_BACKEND_URL", "http://127.0.0.1:8000").rstrip("/") + "/api"
ADMIN = (os.environ.get("TEST_ADMIN_EMAIL", "bachabi.bassam@gmail.com"), os.environ.get("TEST_ADMIN_PASSWORD", "Admin#Baobab2026"))
CLIENT = ("koffi@example.com", os.environ.get("SEED_CLIENT_PASSWORD", "Client#2026"))


def _h(email, password):
    r = requests.post(f"{API}/auth/login", json={"email": email, "password": password}, timeout=15)
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def _new_order(c):
    r = requests.post(f"{API}/me/proxy-orders", headers=c, timeout=15, json={"items": [
        {"product_url": "https://www.example.com/a", "name": "Robe", "quantity": 1, "unit_price_est": "20"},
        {"product_url": "https://www.example.com/b", "name": "Sac", "quantity": 2, "unit_price_est": "10"},
    ]})
    assert r.status_code == 200, r.text
    return r.json()["id"]


def test_admin_adjusts_prices_and_shipping_fee():
    a, c = _h(*ADMIN), _h(*CLIENT)
    pid = _new_order(c)
    # Devis sans ajustement : prix indicatifs du client (20 + 2×10 = 40 €), sans commission.
    d = requests.post(f"{API}/admin/proxy-orders/{pid}/quote", headers=a, timeout=15).json()
    assert d["quote"]["items_total_eur"] == "40.00" and d["total_eur"] == "40.00"
    # Le client ouvre son paiement (montant initial).
    pay = requests.post(f"{API}/me/proxy-orders/{pid}/pay", headers=c, timeout=15).json()
    # L'admin corrige : robe à 25 €, 3 sacs à 12 €, 4,99 € de livraison.
    r = requests.post(f"{API}/admin/proxy-orders/{pid}/quote", headers=a, timeout=15, json={
        "items": [{"index": 0, "unit_price": "25"}, {"index": 1, "unit_price": "12", "quantity": 3}],
        "shipping_fee_eur": "4.99", "note": "Prix mis à jour sur le site",
    })
    assert r.status_code == 200, r.text
    d = r.json()
    q = d["quote"]
    assert q["items_total_eur"] == "61.00"
    assert q["shipping_fee_eur"] == "4.99"
    assert q["commission_eur"] == "0.00"  # aucune commission sur les achats
    assert d["total_eur"] == "65.99"
    assert d["items"][1]["quantity"] == 3 and Decimal(str(d["items"][0]["unit_price_est"])) == Decimal("20")
    assert q["note"] == "Prix mis à jour sur le site"
    # Le paiement ouvert suit le nouveau montant, identique au devis (plus d'écart d'arrondi).
    p = [x for x in requests.get(f"{API}/admin/proxy-orders/{pid}", headers=a, timeout=15).json()["payments"] if x["id"] == pay["id"]][0]
    assert Decimal(str(p["amount"])) == Decimal(d["total_xof"])
    # Simple recalcul : les frais déjà saisis sont conservés.
    d2 = requests.post(f"{API}/admin/proxy-orders/{pid}/quote", headers=a, timeout=15).json()
    assert d2["total_eur"] == "65.99"


def test_quote_locked_once_proof_sent():
    a, c = _h(*ADMIN), _h(*CLIENT)
    pid = _new_order(c)
    requests.post(f"{API}/admin/proxy-orders/{pid}/quote", headers=a, timeout=15)
    pay = requests.post(f"{API}/me/proxy-orders/{pid}/pay", headers=c, timeout=15).json()
    r = requests.post(f"{API}/me/payments/{pay['id']}/proof", headers=c, timeout=15,
                      files={"file": ("p.pdf", b"%PDF-1.4\n%%EOF", "application/pdf")}, data={"method": "WERO"})
    assert r.status_code == 200, r.text
    r = requests.post(f"{API}/admin/proxy-orders/{pid}/quote", headers=a, timeout=15, json={"shipping_fee_eur": "3"})
    assert r.status_code == 409


def test_rejects_negative_or_unknown_item():
    a, c = _h(*ADMIN), _h(*CLIENT)
    pid = _new_order(c)
    assert requests.post(f"{API}/admin/proxy-orders/{pid}/quote", headers=a, timeout=15,
                         json={"shipping_fee_eur": "-1"}).status_code == 422
    assert requests.post(f"{API}/admin/proxy-orders/{pid}/quote", headers=a, timeout=15,
                         json={"items": [{"index": 9, "unit_price": "5"}]}).status_code == 422
