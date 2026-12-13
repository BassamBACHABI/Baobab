"""Coordonnées de paiement (Wero, PayPal, virement IBAN) affichées aux clients.

Sécurité : une modification faite depuis l'admin reste EN ATTENTE tant qu'elle n'a pas
été confirmée par le lien envoyé à une adresse distincte (ADMIN_CONFIRMATION_EMAIL).
Un compte admin compromis ne peut donc pas, à lui seul, détourner les paiements.

Stockage : deux documents de `app_settings`, masqués des endpoints génériques /settings :
- payment_methods          → coordonnées actives (lues par les clients)
- payment_methods_pending  → modification en attente (+ empreinte du jeton, jamais le jeton)
"""
import hashlib
import hmac
import logging
import os
import re
import secrets
from datetime import timedelta, timezone
from html import escape

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator

from core import now_utc
from db import db
from emailer import EmailNotConfigured, payment_config_email, send_email
from security import get_current_user, require_roles
from statemachine import write_audit

logger = logging.getLogger("erumi.payment_config")
router = APIRouter(prefix="/api")

ACTIVE_KEY = "payment_methods"
PENDING_KEY = "payment_methods_pending"
ROLE_REQUESTS_KEY = "role_requests_pending"  # utilisé par role_requests.py
PROTECTED_SETTING_KEYS = {ACTIVE_KEY, PENDING_KEY, ROLE_REQUESTS_KEY}
TOKEN_TTL = timedelta(hours=24)
FRONTEND_URL = os.environ.get("FRONTEND_URL", "")


# ============ Modèles ============
def _clean(v):
    return (v or "").strip()


class WeroIn(BaseModel):
    enabled: bool = False
    holder_name: str = Field("", max_length=120)
    phone: str = Field("", max_length=30)
    email: str = Field("", max_length=160)

    @field_validator("holder_name", "phone", "email", mode="before")
    @classmethod
    def _strip_fields(cls, v):
        return _clean(v)


class PaypalIn(BaseModel):
    enabled: bool = False
    holder_name: str = Field("", max_length=120)
    paypal_me: str = Field("", max_length=120)
    email: str = Field("", max_length=160)

    @field_validator("holder_name", "email", mode="before")
    @classmethod
    def _strip_fields(cls, v):
        return _clean(v)

    @field_validator("paypal_me", mode="before")
    @classmethod
    def _username(cls, v):
        v = _clean(v)
        v = re.sub(r"^(https?://)?(www\.)?paypal\.me/", "", v, flags=re.I).strip("/")
        return v.split("/")[0]


class IbanIn(BaseModel):
    enabled: bool = False
    holder_name: str = Field("", max_length=120)
    iban: str = Field("", max_length=50)
    bic: str = Field("", max_length=20)
    bank_name: str = Field("", max_length=120)

    @field_validator("holder_name", "bank_name", mode="before")
    @classmethod
    def _strip_fields(cls, v):
        return _clean(v)

    @field_validator("iban", "bic", mode="before")
    @classmethod
    def _compact(cls, v):
        return re.sub(r"\s+", "", _clean(v)).upper()


class PaymentMethodsIn(BaseModel):
    wero: WeroIn = WeroIn()
    paypal: PaypalIn = PaypalIn()
    iban: IbanIn = IbanIn()


class ConfirmIn(BaseModel):
    token: str = Field(..., min_length=20, max_length=200)


EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _iban_valid(iban: str) -> bool:
    if not re.fullmatch(r"[A-Z]{2}\d{2}[A-Z0-9]{10,30}", iban):
        return False
    digits = "".join(str(int(c, 36)) for c in iban[4:] + iban[:4])
    return int(digits) % 97 == 1


def _validate(cfg: PaymentMethodsIn) -> None:
    errors = []
    w, p, b = cfg.wero, cfg.paypal, cfg.iban
    for label, email in (("Wero", w.email), ("PayPal", p.email)):
        if email and not EMAIL_RE.match(email):
            errors.append(f"{label} : adresse e-mail invalide.")
    if w.enabled and (not w.holder_name or not (w.phone or w.email)):
        errors.append("Wero : indiquez le bénéficiaire et un numéro de téléphone ou un e-mail.")
    if w.phone and not re.fullmatch(r"\+?[0-9 .-]{6,20}", w.phone):
        errors.append("Wero : numéro de téléphone invalide.")
    if p.paypal_me and not re.fullmatch(r"[A-Za-z0-9]{1,30}", p.paypal_me):
        errors.append("PayPal : identifiant paypal.me invalide.")
    if p.enabled and not (p.paypal_me or p.email):
        errors.append("PayPal : indiquez un identifiant paypal.me ou un e-mail.")
    if b.iban and not _iban_valid(b.iban):
        errors.append("Virement : IBAN invalide.")
    if b.bic and not re.fullmatch(r"[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?", b.bic):
        errors.append("Virement : BIC invalide.")
    if b.enabled and (not b.holder_name or not b.iban):
        errors.append("Virement : indiquez le titulaire et l'IBAN.")
    if errors:
        raise HTTPException(status_code=400, detail=" ".join(errors))


# ============ Stockage ============
async def _get(key):
    doc = await db.app_settings.find_one({"key": key})
    return doc.get("value") if doc else None


async def _put(key, value):
    if await db.app_settings.find_one({"key": key}):
        await db.app_settings.update_one({"key": key}, {"$set": {"value": value, "updated_at": now_utc()}})
    else:
        await db.app_settings.insert_one({"key": key, "value": value, "kind": "json", "updated_at": now_utc()})


async def _delete(key):
    await db.app_settings.delete_one({"key": key})


def _aware(dt):
    return dt.replace(tzinfo=timezone.utc) if dt and dt.tzinfo is None else dt


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _mask_email(email: str) -> str:
    name, _, domain = email.partition("@")
    return f"{name[:2]}***@{domain}" if domain else "***"


def _confirmation_email() -> str:
    return os.environ.get("ADMIN_CONFIRMATION_EMAIL", "").strip()


def _public(cfg: dict | None) -> dict:
    """Seulement les moyens activés, sans champ interne."""
    cfg = cfg or {}
    return {k: v for k, v in cfg.items() if isinstance(v, dict) and v.get("enabled")}


def _summary_lines(cfg: dict) -> list[str]:
    def line(title, m, fields):
        if not m.get("enabled"):
            return f"<strong>{title}</strong> : désactivé"
        parts = [f"{label} : {escape(str(m.get(k)))}" for k, label in fields if m.get(k)]
        return f"<strong>{title}</strong> — " + " · ".join(parts)
    return [
        line("Wero", cfg.get("wero", {}), [("holder_name", "bénéficiaire"), ("phone", "téléphone"), ("email", "e-mail")]),
        line("PayPal", cfg.get("paypal", {}), [("holder_name", "bénéficiaire"), ("paypal_me", "paypal.me"), ("email", "e-mail")]),
        line("Virement", cfg.get("iban", {}), [("holder_name", "titulaire"), ("iban", "IBAN"), ("bic", "BIC"), ("bank_name", "banque")]),
    ]


# ============ Endpoints ============
@router.get("/payment-methods")
async def client_payment_methods(user=Depends(get_current_user)):
    return _public(await _get(ACTIVE_KEY))


@router.get("/admin/payment-methods")
async def admin_payment_methods(user=Depends(require_roles("ADMIN"))):
    pending = await _get(PENDING_KEY)
    if pending and _aware(pending.get("expires_at")) and _aware(pending["expires_at"]) < now_utc():
        await _delete(PENDING_KEY)
        pending = None
    conf = _confirmation_email()
    return {
        "active": await _get(ACTIVE_KEY) or PaymentMethodsIn().model_dump(),
        "pending": {k: pending[k] for k in ("config", "requested_at", "expires_at", "requested_by_email")} if pending else None,
        "confirmation_email": _mask_email(conf) if conf else None,
    }


@router.put("/admin/payment-methods")
async def request_payment_methods_change(body: PaymentMethodsIn, user=Depends(require_roles("ADMIN"))):
    _validate(body)
    to = _confirmation_email()
    if not to:
        raise HTTPException(status_code=503, detail="Adresse de confirmation non configurée (ADMIN_CONFIRMATION_EMAIL dans backend/.env).")
    cfg = body.model_dump()
    token = secrets.token_urlsafe(32)
    pending = {
        "config": cfg, "token_hash": _hash(token), "requested_at": now_utc(),
        "expires_at": now_utc() + TOKEN_TTL, "requested_by": user["id"], "requested_by_email": user.get("email"),
    }
    await _put(PENDING_KEY, pending)  # remplace toute demande précédente (l'ancien lien devient invalide)
    await write_audit(user["id"], "PAYMENT_METHODS_CHANGE_REQUESTED", "SETTING", ACTIVE_KEY, None, {"config": cfg})

    path = f"/payment-config/confirm?token={token}"
    subject, html = payment_config_email(path, _summary_lines(cfg), user.get("email") or "un administrateur")
    email_sent = True
    try:
        await send_email(to=to, subject=subject, html=html)
    except EmailNotConfigured:
        email_sent = False
        logger.warning("E-mail non configuré. LIEN DE CONFIRMATION des coordonnées de paiement : %s%s", FRONTEND_URL, path)
    except Exception as e:  # noqa: BLE001 — on annule la demande si l'e-mail ne part pas
        await _delete(PENDING_KEY)
        logger.error("Échec de l'e-mail de confirmation des coordonnées de paiement : %s", e)
        raise HTTPException(status_code=502, detail="L'e-mail de confirmation n'a pas pu être envoyé. Modification annulée.")
    return {"status": "PENDING", "email_sent": email_sent, "confirmation_email": _mask_email(to)}


@router.delete("/admin/payment-methods/pending")
async def cancel_payment_methods_change(user=Depends(require_roles("ADMIN"))):
    await _delete(PENDING_KEY)
    await write_audit(user["id"], "PAYMENT_METHODS_CHANGE_CANCELLED", "SETTING", ACTIVE_KEY, None, None)
    return {"ok": True}


@router.post("/payment-methods/confirm")
async def confirm_payment_methods_change(body: ConfirmIn):
    """Public : le jeton à usage unique reçu par e-mail fait office d'autorisation."""
    pending = await _get(PENDING_KEY)
    if not pending or not hmac.compare_digest(pending.get("token_hash", ""), _hash(body.token)):
        raise HTTPException(status_code=400, detail="Lien invalide, déjà utilisé ou remplacé par une demande plus récente.")
    if _aware(pending["expires_at"]) < now_utc():
        await _delete(PENDING_KEY)
        raise HTTPException(status_code=400, detail="Lien expiré. Refaites la modification depuis l'administration.")
    before = await _get(ACTIVE_KEY)
    await _put(ACTIVE_KEY, pending["config"])
    await _delete(PENDING_KEY)
    await write_audit(pending.get("requested_by"), "PAYMENT_METHODS_CHANGE_CONFIRMED", "SETTING", ACTIVE_KEY,
                      {"config": before}, {"config": pending["config"]})
    return {"ok": True}
