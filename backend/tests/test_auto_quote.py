"""Devis automatique à la réception au hub (colis et achat proxy) — tests d'intégration.

Nécessitent le backend lancé avec les comptes de démonstration (SEED_CLIENT_PASSWORD).
Le client Koffi est utilisé pour ne pas interférer avec les autres suites (Awa).
"""
import os

import pytest
import requests

API = os.environ.get("REACT_APP_BACKEND_URL", "http://127.0.0.1:8000").rstrip("/") + "/api"
ADMIN = (os.environ.get("TEST_ADMIN_EMAIL", "bachabi.bassam@gmail.com"), os.environ.get("TEST_ADMIN_PASSWORD", "Admin#Baobab2026"))
CLIENT = ("koffi@example.com", "Client#2026")
PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 64


def _h(email, password):
    r = requests.post(f"{API}/auth/login", json={"email": email, "password": password}, timeout=15)
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


@pytest.fixture(scope="module")
def ctx():
    a, c = _h(*ADMIN), _h(*CLIENT)
    fa = requests.get(f"{API}/me/forwarding-address", headers=c, timeout=15).json()
    fa = fa[0] if isinstance(fa, list) else fa
    return a, c, fa["customer_reference"]


def _open_auto_quotes(c):
    return [s for s in requests.get(f"{API}/me/shipments", headers=c, timeout=15).json()
            if s["status"] == "AWAITING_PAYMENT" and (s.get("tariff_snapshot") or {}).get("delivery_included") is False]


class TestAutoQuote:
    def test_reception_creates_quote_then_groups_parcels(self, ctx):
        a, c, ref = ctx
        before = {s["id"] for s in _open_auto_quotes(c)}
        r = requests.post(f"{API}/admin/packages/receive", headers=a, json={"customer_reference": ref, "weight_kg": "3"}, timeout=15)
        assert r.status_code == 200, r.text
        quotes = _open_auto_quotes(c)
        # Soit un nouveau devis, soit le colis a rejoint un devis déjà ouvert.
        assert quotes, "aucun devis automatique créé"
        ship = quotes[0]
        assert ship["tariff_snapshot"]["delivery_fee_xof"] in ("0", "0.00")
        assert ship["delivery_mode"] == "PICKUP_POINT"
        w1 = float(ship["total_billable_weight_kg"])
        requests.post(f"{API}/admin/packages/receive", headers=a, json={"customer_reference": ref, "weight_kg": "2"}, timeout=15)
        same = requests.get(f"{API}/me/shipments/{ship['id']}", headers=c, timeout=15).json()
        assert float(same["total_billable_weight_kg"]) == pytest.approx(w1 + 2)
        assert len(_open_auto_quotes(c)) == len(quotes)

    def test_home_delivery_keeps_amount_and_locks_after_proof(self, ctx):
        a, c, ref = ctx
        ship = _open_auto_quotes(c)[0]
        r = requests.put(f"{API}/me/shipments/{ship['id']}/delivery-mode", headers=c, json={"delivery_mode": "HOME"}, timeout=15)
        assert r.status_code == 200, r.text
        assert r.json()["delivery_mode"] == "HOME" and r.json()["cost_eur"] == ship["cost_eur"]
        pay = requests.post(f"{API}/me/shipments/{ship['id']}/pay", headers=c, timeout=15).json()
        assert pay["amount"] == ship["cost_xof"]
        r = requests.post(f"{API}/me/payments/{pay['id']}/proof", headers=c, data={"method": "WERO"},
                          files={"file": ("p.png", PNG, "image/png")}, timeout=15)
        assert r.status_code == 200, r.text
        r = requests.put(f"{API}/me/shipments/{ship['id']}/delivery-mode", headers=c, json={"delivery_mode": "PICKUP_POINT"}, timeout=15)
        assert r.status_code == 409
        # Un nouveau colis ne modifie plus ce devis : il en ouvre un autre.
        requests.post(f"{API}/admin/packages/receive", headers=a, json={"customer_reference": ref, "weight_kg": "1"}, timeout=15)
        again = requests.get(f"{API}/me/shipments/{ship['id']}", headers=c, timeout=15).json()
        assert again["total_billable_weight_kg"] == ship["total_billable_weight_kg"]
        assert any(s["id"] != ship["id"] for s in _open_auto_quotes(c))

    def test_proxy_reception_creates_shipping_quote(self, ctx):
        a, c, _ = ctx
        po = requests.post(f"{API}/me/proxy-orders", headers=c, json={"items": [{"name": "Test", "quantity": 1, "unit_price_est": "20"}]}, timeout=15).json()
        assert requests.post(f"{API}/admin/proxy-orders/{po['id']}/quote", headers=a, timeout=15).status_code == 200
        pp = requests.post(f"{API}/me/proxy-orders/{po['id']}/pay", headers=c, timeout=15).json()
        requests.post(f"{API}/me/payments/{pp['id']}/proof", headers=c, data={"method": "PAYPAL"},
                      files={"file": ("p.png", PNG, "image/png")}, timeout=15)
        assert requests.post(f"{API}/admin/payments/{pp['id']}/transition", headers=a, json={"to_status": "PAID"}, timeout=15).status_code == 200
        assert requests.post(f"{API}/admin/proxy-orders/{po['id']}/hub-details", headers=a, json={"weight_kg": "2.5"}, timeout=15).status_code == 200
        assert requests.post(f"{API}/admin/proxy-orders/{po['id']}/receive", headers=a, json={}, timeout=15).status_code == 200
        order = requests.get(f"{API}/me/proxy-orders/{po['id']}", headers=c, timeout=15).json()
        assert order["shipment_id"]
        ship = requests.get(f"{API}/me/shipments/{order['shipment_id']}", headers=c, timeout=15).json()
        assert ship["status"] == "AWAITING_PAYMENT" and ship["auto_quote"] is True
        assert ship["tariff_snapshot"]["delivery_fee_xof"] in ("0", "0.00")
        r = requests.post(f"{API}/me/proxy-orders/{po['id']}/ship", headers=c, json={"delivery_zone_id": ship["delivery_zone_id"]}, timeout=15)
        assert r.status_code == 409
