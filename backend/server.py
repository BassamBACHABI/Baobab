import os
import asyncio
import logging
import secrets
import base64
from decimal import Decimal
from typing import Optional
from datetime import datetime, timezone, timedelta
from urllib.parse import urlencode

import requests
import jwt
from jwt import PyJWKClient
from fastapi import FastAPI, APIRouter, Depends, HTTPException, Request, Response, UploadFile, File, Form, Query
from fastapi.responses import RedirectResponse
from starlette.middleware.cors import CORSMiddleware

from db import db
from core import now_utc, serialize, to_money, to_decimal, oid
from models import (
    RegisterIn, LoginIn, ProfileUpdate, AddressIn,
    CountryIn, HubIn, HubUpdateIn, CarrierIn, ZoneIn, TariffIn, SettingIn,
    PackageIn, WeighIn, PackageItemIn, TransitionIn, ShipmentIn, TrackingIn,
    PaymentIn, CostIn, ForgotIn, ResetIn, DeclareIn, ReceiveIn, AttachIn,
    QuoteIn, ShipmentUpdateIn, PrefIn,
    PushSubscribeIn, PushUnsubscribeIn, ProxyOrderIn, ProxyQuoteIn, ProxyReceiveIn,
    ProxyHubIn, ProxyShipIn, SupportMsgIn, TariffUpdateIn, DeliveryModeIn,
)
from security import (
    verify_password, hash_password, create_access_token, get_current_user, require_roles,
    check_lockout, record_failure, clear_attempts, is_admin, is_staff,
)
from accounts import create_account, ensure_social_user, gen_reference
from statemachine import (
    transition_status, write_audit, STATUS_LABELS,
    PACKAGE_TRANSITIONS, SHIPMENT_TRANSITIONS, PAYMENT_TRANSITIONS,
)
from emailer import EmailNotConfigured, notify_event, password_reset_email, send_email
from status_notify import start_request, flush_transitions
from payment_config import router as payment_config_router, PROTECTED_SETTING_KEYS
from role_requests import router as role_requests_router
from push import push_to_user
from seed import run_seed


def _q2(x):
    return str(Decimal(str(x)).quantize(Decimal("0.01")))

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("erumi")

app = FastAPI(title="ẸrùMi API")
api = APIRouter(prefix="/api")

GOOGLE_CLIENT_ID = os.environ.get("GOOGLE_CLIENT_ID", "")
GOOGLE_CLIENT_SECRET = os.environ.get("GOOGLE_CLIENT_SECRET", "")
GOOGLE_REDIRECT_URI = os.environ.get("GOOGLE_REDIRECT_URI", "")
APPLE_CLIENT_ID = os.environ.get("APPLE_CLIENT_ID", "")
APPLE_REDIRECT_URI = os.environ.get("APPLE_REDIRECT_URI", "")
FRONTEND_URL = os.environ.get("FRONTEND_URL", "")
APPLE_ISSUER = "https://appleid.apple.com"
GOOGLE_ISSUERS = {"accounts.google.com", "https://accounts.google.com"}

_jwks_client = None
_google_jwks_client = None


def _apple_jwks():
    global _jwks_client
    if _jwks_client is None:
        _jwks_client = PyJWKClient("https://appleid.apple.com/auth/keys")
    return _jwks_client


def _google_jwks():
    global _google_jwks_client
    if _google_jwks_client is None:
        _google_jwks_client = PyJWKClient("https://www.googleapis.com/oauth2/v3/certs")
    return _google_jwks_client


# ============ Helpers ============
async def get_setting(key, default=None):
    doc = await db.app_settings.find_one({"key": key})
    if not doc:
        return default
    return doc["value"]


def public_user(user):
    return {
        "id": user["id"], "email": user["email"], "name": user.get("name"),
        "picture": user.get("picture"), "provider": user.get("provider"),
        "roles": user["roles"], "profile_status": user.get("profile_status"),
    }


async def owns_or_staff(user, user_id_field_value):
    if is_staff(user):
        return True
    return user_id_field_value == user["id"]


async def _client_contact(user_id):
    if not user_id:
        return None
    prof = await db.profiles.find_one({"_id": oid(user_id)})
    if not prof or not prof.get("email"):
        return None
    name = f"{prof.get('first_name', '')} {prof.get('last_name', '')}".strip() or "client"
    return {"email": prof["email"], "name": name}


# ============ AUTH ============
@api.get("/")
async def root():
    return {"service": "ẸrùMi API", "status": "ok"}


@api.post("/auth/register")
async def register(body: RegisterIn):
    # Inscription publique => rôle CLIENT uniquement (jamais ADMIN)
    uid = await create_account(
        email=body.email, password=body.password,
        first_name=body.first_name, last_name=body.last_name, phone=body.phone,
        role="CLIENT", provider="password", with_forwarding=True,
    )
    token = create_access_token(uid)
    user = await _current(uid)
    return {"access_token": token, "token_type": "bearer", "user": public_user(user)}


async def _current(uid):
    from security import _load_user
    return await _load_user(uid)


@api.post("/auth/login")
async def login(body: LoginIn, request: Request):
    email = body.email.strip().lower()
    ident = f"{request.client.host if request.client else 'x'}:{email}"
    await check_lockout(ident)
    auth = await db.auth_users.find_one({"email": email})
    if auth and not auth.get("password_hash"):
        raise HTTPException(
            status_code=401,
            detail="Ce compte utilise la connexion Google. Utilisez « Continuer avec Google ».",
        )
    if not auth or not verify_password(body.password, auth.get("password_hash") or ""):
        await record_failure(ident)
        raise HTTPException(status_code=401, detail="E-mail ou mot de passe incorrect.")
    await clear_attempts(ident)
    uid = str(auth["_id"])
    token = create_access_token(uid)
    user = await _current(uid)
    return {"access_token": token, "token_type": "bearer", "user": public_user(user)}


@api.get("/auth/google/start")
async def google_start():
    if not all((GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI)):
        raise HTTPException(status_code=503, detail="La connexion Google n'est pas encore configurée.")
    state, nonce = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
    await db.apple_states.insert_one({
        "provider": "google", "state": state, "nonce": nonce,
        "expires_at": now_utc() + timedelta(minutes=10),
    })
    params = {
        "client_id": GOOGLE_CLIENT_ID, "redirect_uri": GOOGLE_REDIRECT_URI,
        "response_type": "code", "scope": "openid email profile",
        "state": state, "nonce": nonce, "prompt": "select_account",
    }
    return {"authorization_url": "https://accounts.google.com/o/oauth2/v2/auth?" + urlencode(params)}


@api.get("/auth/google/callback")
async def google_callback(code: str | None = None, state: str | None = None, error: str | None = None):
    if error:
        return RedirectResponse(f"{FRONTEND_URL}/login?error=google_cancelled", status_code=303)
    if not code or not state:
        raise HTTPException(status_code=400, detail="Réponse Google incomplète")
    tx = await db.apple_states.find_one_and_delete({"state": state, "provider": "google"})
    if not tx:
        raise HTTPException(status_code=400, detail="Paramètre state invalide ou expiré")
    exp = tx["expires_at"]
    if exp.tzinfo is None:
        exp = exp.replace(tzinfo=timezone.utc)
    if exp < now_utc():
        raise HTTPException(status_code=400, detail="Session Google expirée")

    try:
        response = await asyncio.to_thread(
            requests.post,
            "https://oauth2.googleapis.com/token",
            data={
                "code": code, "client_id": GOOGLE_CLIENT_ID,
                "client_secret": GOOGLE_CLIENT_SECRET, "redirect_uri": GOOGLE_REDIRECT_URI,
                "grant_type": "authorization_code",
            },
            timeout=15,
        )
        response.raise_for_status()
        id_token = response.json()["id_token"]
        signing_key = await asyncio.to_thread(_google_jwks().get_signing_key_from_jwt, id_token)
        claims = jwt.decode(
            id_token, signing_key.key, algorithms=["RS256"], audience=GOOGLE_CLIENT_ID,
            options={"require": ["exp", "iat", "iss", "aud", "sub", "nonce"]},
        )
        if claims.get("iss") not in GOOGLE_ISSUERS or claims.get("nonce") != tx["nonce"]:
            raise ValueError("Invalid Google token claims")
        if not claims.get("email_verified") or not claims.get("email"):
            raise ValueError("Google account email is not verified")
    except Exception:
        raise HTTPException(status_code=401, detail="La vérification Google a échoué. Réessayez.")

    uid = await ensure_social_user(
        provider="google", sub=claims["sub"], email=claims["email"],
        name=claims.get("name"), picture=claims.get("picture"),
    )
    roles = [r["role"] async for r in db.user_roles.find({"user_id": uid})]
    dest = "/admin" if ("ADMIN" in roles or "OPERATOR" in roles) else "/client"
    token = create_access_token(uid)
    return RedirectResponse(
        url=f"{FRONTEND_URL}/auth/social-return#token={token}&dest={dest}", status_code=303
    )


@api.get("/auth/me")
async def me(user=Depends(get_current_user)):
    return public_user(user)


@api.post("/auth/logout")
async def logout(response: Response):
    response.delete_cookie("access_token", path="/")
    return {"ok": True}


# ============ MOT DE PASSE OUBLIÉ ============
@api.post("/auth/forgot-password")
async def forgot_password(body: ForgotIn):
    email = body.email.strip().lower()
    auth = await db.auth_users.find_one({"email": email})
    if auth and auth.get("password_hash"):
        token = secrets.token_urlsafe(32)
        await db.password_reset_tokens.insert_one({
            "token": token, "user_id": str(auth["_id"]),
            "expires_at": now_utc() + timedelta(hours=1), "used": False, "created_at": now_utc(),
        })
        subject, html = password_reset_email(token)
        try:
            await send_email(to=email, subject=subject, html=html)
        except EmailNotConfigured:
            # Développement local sans Brevo : le lien n'est disponible que dans les journaux.
            logger.warning("E-mail non configuré. LIEN DE RÉINITIALISATION pour %s : %s/reset-password?token=%s",
                           email, FRONTEND_URL, token)
        except Exception as e:  # noqa: BLE001 — réponse générique quoi qu'il arrive (pas d'énumération)
            # Jamais le jeton dans les journaux de production.
            logger.error("Échec de l'e-mail de réinitialisation : %s", e)
    # Réponse générique (ne révèle pas l'existence du compte)
    return {"ok": True, "message": "Si un compte existe, un lien de réinitialisation a été envoyé."}


@api.post("/auth/reset-password")
async def reset_password(body: ResetIn):
    rec = await db.password_reset_tokens.find_one({"token": body.token})
    if not rec or rec.get("used"):
        raise HTTPException(status_code=400, detail="Lien invalide ou déjà utilisé.")
    exp = rec["expires_at"]
    if exp.tzinfo is None:
        exp = exp.replace(tzinfo=timezone.utc)
    if exp < now_utc():
        raise HTTPException(status_code=400, detail="Lien expiré. Veuillez en demander un nouveau.")
    await db.auth_users.update_one({"_id": oid(rec["user_id"])}, {"$set": {"password_hash": hash_password(body.new_password)}})
    await db.password_reset_tokens.update_one({"_id": rec["_id"]}, {"$set": {"used": True}})
    return {"ok": True}


# ============ SIGN IN WITH APPLE (web, vérification serveur du jeton) ============
@api.get("/auth/apple/start")
async def apple_start():
    if not APPLE_CLIENT_ID or not APPLE_REDIRECT_URI:
        raise HTTPException(status_code=503, detail="La connexion Apple n'est pas encore configurée.")
    state = secrets.token_urlsafe(32)
    nonce = secrets.token_urlsafe(32)
    await db.apple_states.insert_one({
        "provider": "apple", "state": state, "nonce": nonce, "expires_at": now_utc() + timedelta(minutes=10),
    })
    params = {
        "client_id": APPLE_CLIENT_ID, "redirect_uri": APPLE_REDIRECT_URI,
        "response_type": "code id_token", "response_mode": "form_post",
        "scope": "name email", "state": state, "nonce": nonce,
    }
    return {"authorization_url": "https://appleid.apple.com/auth/authorize?" + urlencode(params)}


@api.post("/auth/apple/callback")
async def apple_callback(request: Request):
    form = await request.form()
    if form.get("error"):
        return RedirectResponse(f"{FRONTEND_URL}/login?error=apple_cancelled", status_code=303)
    id_token = form.get("id_token")
    state = form.get("state")
    if not id_token or not state:
        raise HTTPException(status_code=400, detail="Réponse Apple incomplète")

    tx = await db.apple_states.find_one_and_delete({"state": state, "provider": "apple"})
    if not tx:
        raise HTTPException(status_code=400, detail="Paramètre state invalide ou déjà utilisé")
    exp = tx["expires_at"]
    if exp.tzinfo is None:
        exp = exp.replace(tzinfo=timezone.utc)
    if exp < now_utc():
        raise HTTPException(status_code=400, detail="Session Apple expirée")

    try:
        signing_key = _apple_jwks().get_signing_key_from_jwt(id_token)
        claims = jwt.decode(
            id_token, signing_key.key, algorithms=["RS256"],
            audience=APPLE_CLIENT_ID, issuer=APPLE_ISSUER,
            options={"require": ["exp", "iat", "iss", "aud", "sub", "nonce"]},
        )
    except Exception:
        raise HTTPException(status_code=401, detail="Jeton d'identité Apple invalide")

    if claims.get("nonce") != tx["nonce"]:
        raise HTTPException(status_code=401, detail="nonce invalide")

    name = ""
    raw_user = form.get("user")
    if raw_user:
        try:
            import json
            nm = json.loads(raw_user).get("name", {})
            name = f"{nm.get('firstName', '')} {nm.get('lastName', '')}".strip()
        except Exception:
            pass

    uid = await ensure_social_user(
        provider="apple", sub=claims["sub"], email=claims.get("email"),
        name=name or None, picture=None,
    )
    token = create_access_token(uid)
    roles = [r["role"] async for r in db.user_roles.find({"user_id": uid})]
    dest = "/admin" if ("ADMIN" in roles or "OPERATOR" in roles) else "/client"
    return RedirectResponse(
        url=f"{FRONTEND_URL}/auth/social-return#token={token}&dest={dest}", status_code=303
    )


# ============ REFERENCE (lecture: authentifié ; écriture: ADMIN) ============
@api.get("/reference/enums")
async def enums(user=Depends(get_current_user)):
    return {
        "labels": STATUS_LABELS,
        "transitions": {
            "PACKAGE": PACKAGE_TRANSITIONS,
            "SHIPMENT": SHIPMENT_TRANSITIONS,
            "PAYMENT": PAYMENT_TRANSITIONS,
        },
    }


@api.get("/countries")
async def list_countries(user=Depends(get_current_user)):
    return serialize(await db.countries.find().to_list(200))


@api.post("/countries")
async def create_country(body: CountryIn, user=Depends(require_roles("ADMIN"))):
    doc = body.model_dump()
    doc["created_at"] = now_utc()
    res = await db.countries.insert_one(doc)
    return serialize(await db.countries.find_one({"_id": res.inserted_id}))


@api.get("/hubs")
async def list_hubs(user=Depends(get_current_user)):
    return serialize(await db.logistic_hubs.find().to_list(200))


@api.post("/hubs")
async def create_hub(body: HubIn, user=Depends(require_roles("ADMIN"))):
    doc = body.model_dump()
    doc["created_at"] = now_utc()
    res = await db.logistic_hubs.insert_one(doc)
    await write_audit(user["id"], "HUB_CREATE", "HUB", res.inserted_id, None, doc)
    return serialize(await db.logistic_hubs.find_one({"_id": res.inserted_id}))


@api.put("/hubs/{hid}")
async def update_hub(hid: str, body: HubUpdateIn, user=Depends(require_roles("ADMIN"))):
    hub = await db.logistic_hubs.find_one({"_id": oid(hid)})
    if not hub:
        raise HTTPException(status_code=404, detail="Hub introuvable")
    changes = {k: (v.strip() if isinstance(v, str) else v) for k, v in body.model_dump(exclude_none=True).items()}
    if changes.get("active") is False:
        others = await db.logistic_hubs.count_documents({"active": True})
        if hub.get("active") and others <= 1:
            raise HTTPException(status_code=409, detail="Impossible de désactiver le dernier hub actif")
    if changes:
        before = {k: hub.get(k) for k in changes}
        changes["updated_at"] = now_utc()
        await db.logistic_hubs.update_one({"_id": oid(hid)}, {"$set": changes})
        await write_audit(user["id"], "HUB_UPDATE", "HUB", hid, before, changes)
    return serialize(await db.logistic_hubs.find_one({"_id": oid(hid)}))


@api.get("/carriers")
async def list_carriers(user=Depends(get_current_user)):
    return serialize(await db.carriers.find().to_list(200))


@api.post("/carriers")
async def create_carrier(body: CarrierIn, user=Depends(require_roles("ADMIN"))):
    doc = body.model_dump()
    doc["created_at"] = now_utc()
    res = await db.carriers.insert_one(doc)
    await write_audit(user["id"], "CARRIER_CREATE", "CARRIER", res.inserted_id, None, doc)
    return serialize(await db.carriers.find_one({"_id": res.inserted_id}))


@api.get("/delivery-zones")
async def list_zones(user=Depends(get_current_user)):
    return serialize(await db.delivery_zones.find().to_list(200))


@api.post("/delivery-zones")
async def create_zone(body: ZoneIn, user=Depends(require_roles("ADMIN"))):
    doc = body.model_dump()
    doc["fee_xof"] = to_money(doc["fee_xof"])
    doc["created_at"] = now_utc()
    res = await db.delivery_zones.insert_one(doc)
    await write_audit(user["id"], "ZONE_CREATE", "ZONE", res.inserted_id, None, doc)
    return serialize(await db.delivery_zones.find_one({"_id": res.inserted_id}))


@api.get("/tariffs")
async def list_tariffs(user=Depends(get_current_user)):
    return serialize(await db.tariffs.find().to_list(500))


@api.post("/tariffs")
async def create_tariff(body: TariffIn, user=Depends(require_roles("ADMIN"))):
    doc = body.model_dump()
    for f in ("min_weight_kg", "max_weight_kg", "price_per_kg", "fixed_fee"):
        doc[f] = to_money(doc[f])
    doc["valid_from"] = now_utc()
    before = None
    res = await db.tariffs.insert_one(doc)
    await write_audit(user["id"], "TARIFF_CREATE", "TARIFF", res.inserted_id, before, doc)
    return serialize(await db.tariffs.find_one({"_id": res.inserted_id}))


@api.put("/tariffs/{tid}")
async def update_tariff(tid: str, body: TariffUpdateIn, user=Depends(require_roles("ADMIN"))):
    t = await db.tariffs.find_one({"_id": oid(tid)})
    if not t:
        raise HTTPException(status_code=404, detail="Tarif introuvable")
    changes = {}
    for f in ("price_per_kg", "fixed_fee", "min_weight_kg", "max_weight_kg"):
        v = getattr(body, f)
        if v is not None:
            changes[f] = to_money(v)
    if body.active is not None:
        changes["active"] = body.active
    if changes:
        before = {k: t.get(k) for k in changes}
        changes["updated_at"] = now_utc()
        await db.tariffs.update_one({"_id": oid(tid)}, {"$set": changes})
        await write_audit(user["id"], "TARIFF_UPDATE", "TARIFF", tid, before, changes)
    return serialize(await db.tariffs.find_one({"_id": oid(tid)}))


@api.delete("/tariffs/{tid}")
async def delete_tariff(tid: str, user=Depends(require_roles("ADMIN"))):
    t = await db.tariffs.find_one({"_id": oid(tid)})
    if not t:
        raise HTTPException(status_code=404, detail="Tarif introuvable")
    await db.tariffs.delete_one({"_id": oid(tid)})
    await write_audit(user["id"], "TARIFF_DELETE", "TARIFF", tid, serialize(t), None)
    return {"ok": True}


@api.get("/public/tariffs")
async def public_tariffs():
    docs = await db.tariffs.find({"destination_country_code": "BJ", "transport_mode": "AIR", "active": True}).to_list(100)
    docs = serialize(docs)
    docs.sort(key=lambda t: float(t.get("min_weight_kg") or 0))
    return [{"min_weight_kg": t.get("min_weight_kg"), "max_weight_kg": t.get("max_weight_kg"),
             "price_per_kg": t.get("price_per_kg"), "fixed_fee": t.get("fixed_fee")} for t in docs]


@api.get("/public/contact")
async def public_contact():
    """Coordonnées publiques du support (bouton WhatsApp)."""
    return {"whatsapp": await get_setting("support_whatsapp", "") or ""}


@api.get("/public/pricing")
async def public_pricing():
    tariff_docs = await db.tariffs.find({
        "destination_country_code": "BJ",
        "transport_mode": "AIR",
        "active": True,
    }).to_list(100)
    tariffs = serialize(tariff_docs)
    tariffs.sort(key=lambda t: float(t.get("min_weight_kg") or 0))

    zone_docs = await db.delivery_zones.find({"active": True}).to_list(100)
    zones = serialize(zone_docs)
    zones.sort(key=lambda z: (z.get("city") or "", z.get("delivery_mode") or ""))

    return {
        "tariffs": [
            {
                "min_weight_kg": tariff.get("min_weight_kg"),
                "max_weight_kg": tariff.get("max_weight_kg"),
                "price_per_kg": tariff.get("price_per_kg"),
                "fixed_fee": tariff.get("fixed_fee"),
            }
            for tariff in tariffs
        ],
        "delivery_zones": [
            {
                "id": zone.get("id"),
                "name": zone.get("name"),
                "city": zone.get("city"),
                "delivery_mode": zone.get("delivery_mode"),
                "fee_xof": zone.get("fee_xof"),
            }
            for zone in zones
        ],
        "eur_xof_rate": str(await get_setting("eur_xof_rate", 655.957)),
        "volumetric_divisor": int(await get_setting("volumetric_divisor", 5000)),
        "hubs": await _public_hubs(),
    }


async def _public_hubs():
    """Hubs actifs où déposer un colis en main propre : ville et pays seulement (l'adresse reste dans l'espace client)."""
    countries = {str(c["_id"]): c.get("name") for c in await db.countries.find().to_list(100)}
    hubs = await db.logistic_hubs.find({"active": True}).to_list(100)
    out = [{"name": h.get("name"), "city": h.get("city"), "country": countries.get(h.get("country_id"), "")} for h in hubs]
    out.sort(key=lambda h: (h["country"] or "", h["city"] or ""))
    return out


@api.get("/settings")
async def list_settings(user=Depends(get_current_user)):
    # Les coordonnées de paiement ont leur propre circuit (avec confirmation par e-mail).
    return serialize([s for s in await db.app_settings.find().to_list(100) if s.get("key") not in PROTECTED_SETTING_KEYS])


@api.put("/settings/{key}")
async def update_setting(key: str, body: SettingIn, user=Depends(require_roles("ADMIN"))):
    existing = await db.app_settings.find_one({"key": key}) if key not in PROTECTED_SETTING_KEYS else None
    if not existing:
        raise HTTPException(status_code=404, detail="Paramètre introuvable")
    from core import to_num
    kind = existing.get("kind", "str")
    new_val = int(body.value) if kind == "int" else (to_num(body.value) if kind == "num" else body.value)
    if key == "support_whatsapp":
        new_val = "".join(c for c in str(body.value) if c.isdigit())
        if new_val.startswith("00"):
            new_val = new_val[2:]
        if new_val and not 8 <= len(new_val) <= 15:
            raise HTTPException(status_code=400, detail="Numéro WhatsApp invalide : format international attendu, ex. +229 01 97 00 00 00")
    await db.app_settings.update_one({"key": key}, {"$set": {"value": new_val, "updated_at": now_utc()}})
    await write_audit(user["id"], "SETTING_UPDATE", "SETTING", key,
                      {"value": existing.get("value")}, {"value": new_val})
    return serialize(await db.app_settings.find_one({"key": key}))


# ============ ESPACE CLIENT (isolation par user_id) ============
@api.get("/me/profile")
async def my_profile(user=Depends(get_current_user)):
    return serialize(await db.profiles.find_one({"_id": oid(user["id"])}))


@api.put("/me/profile")
async def update_my_profile(body: ProfileUpdate, user=Depends(get_current_user)):
    changes = {k: v for k, v in body.model_dump().items() if v is not None}
    if changes:
        await db.profiles.update_one({"_id": oid(user["id"])}, {"$set": changes})
    return serialize(await db.profiles.find_one({"_id": oid(user["id"])}))


@api.get("/me/notification-preferences")
async def get_notification_prefs(user=Depends(get_current_user)):
    prof = await db.profiles.find_one({"_id": oid(user["id"])})
    return {"notify_non_essential": (prof or {}).get("notify_non_essential", True)}


@api.put("/me/notification-preferences")
async def set_notification_prefs(body: PrefIn, user=Depends(get_current_user)):
    await db.profiles.update_one(
        {"_id": oid(user["id"])},
        {"$set": {"notify_non_essential": body.notify_non_essential, "updated_at": now_utc()}},
    )
    return {"notify_non_essential": body.notify_non_essential}


@api.get("/push/vapid-public-key")
async def push_vapid_key():
    return {"public_key": os.environ.get("VAPID_PUBLIC_KEY", "")}


@api.post("/me/push/subscribe")
async def push_subscribe(body: PushSubscribeIn, user=Depends(get_current_user)):
    endpoint = body.subscription.get("endpoint")
    if not endpoint:
        raise HTTPException(status_code=400, detail="Abonnement push invalide")
    await db.push_subscriptions.update_one(
        {"endpoint": endpoint},
        {
            "$set": {
                "user_id": user["id"], "endpoint": endpoint,
                "subscription": body.subscription, "updated_at": now_utc(),
            },
            "$setOnInsert": {"created_at": now_utc()},
        },
        upsert=True,
    )
    return {"ok": True}


@api.post("/me/push/unsubscribe")
async def push_unsubscribe(body: PushUnsubscribeIn, user=Depends(get_current_user)):
    await db.push_subscriptions.delete_one({"endpoint": body.endpoint, "user_id": user["id"]})
    return {"ok": True}


@api.get("/me/forwarding-address")
async def my_forwarding(user=Depends(get_current_user)):
    docs = await db.forwarding_addresses.find({"user_id": user["id"]}).to_list(20)
    out = serialize(docs)
    for a in out:
        hub = await db.logistic_hubs.find_one({"_id": oid(a["hub_id"])}) if a.get("hub_id") else None
        a["hub"] = serialize(hub) if hub else None
    return out


@api.get("/me/addresses")
async def my_addresses(user=Depends(get_current_user)):
    return serialize(await db.customer_addresses.find({"user_id": user["id"]}).to_list(50))


@api.post("/me/addresses")
async def add_address(body: AddressIn, user=Depends(get_current_user)):
    doc = body.model_dump()
    doc.update({"user_id": user["id"], "created_at": now_utc()})
    res = await db.customer_addresses.insert_one(doc)
    return serialize(await db.customer_addresses.find_one({"_id": res.inserted_id}))


@api.get("/me/packages")
async def my_packages(user=Depends(get_current_user)):
    return serialize(await db.packages.find({"user_id": user["id"]}).sort("created_at", -1).to_list(200))


@api.get("/me/packages/{pid}")
async def my_package(pid: str, user=Depends(get_current_user)):
    doc = await db.packages.find_one({"_id": oid(pid)})
    if not doc or not await owns_or_staff(user, doc.get("user_id")):
        raise HTTPException(status_code=404, detail="Colis introuvable")
    return serialize(doc)


@api.get("/me/packages/{pid}/photos")
async def my_package_photos(pid: str, user=Depends(get_current_user)):
    pkg = await db.packages.find_one({"_id": oid(pid)})
    if not pkg or not await owns_or_staff(user, pkg.get("user_id")):
        raise HTTPException(status_code=404, detail="Colis introuvable")
    docs = await db.package_photos.find({"package_id": pid}).to_list(100)
    return [{"id": str(d["_id"]), "url": f"data:{d.get('content_type', 'image/jpeg')};base64,{d['data']}"} for d in docs]


@api.get("/me/packages/{pid}/history")
async def my_package_history(pid: str, user=Depends(get_current_user)):
    pkg = await db.packages.find_one({"_id": oid(pid)})
    if not pkg or not await owns_or_staff(user, pkg.get("user_id")):
        raise HTTPException(status_code=404, detail="Colis introuvable")
    return serialize(await db.status_history.find({"entity_type": "PACKAGE", "entity_id": pid}).sort("created_at", 1).to_list(200))


@api.get("/me/packages/{pid}/items")
async def my_package_items(pid: str, user=Depends(get_current_user)):
    pkg = await db.packages.find_one({"_id": oid(pid)})
    if not pkg or not await owns_or_staff(user, pkg.get("user_id")):
        raise HTTPException(status_code=404, detail="Colis introuvable")
    return serialize(await db.package_items.find({"package_id": pid}).to_list(200))


@api.post("/me/packages/declare")
async def declare_package(body: DeclareIn, user=Depends(get_current_user)):
    fwd = await db.forwarding_addresses.find_one({"user_id": user["id"]})
    ref = await gen_reference("PKG", db.packages)
    doc = {
        "reference": ref, "user_id": user["id"],
        "forwarding_address_id": str(fwd["_id"]) if fwd else None,
        "hub_id": fwd["hub_id"] if fwd else None,
        "merchant_name": body.merchant_name, "tracking_in": body.tracking_in,
        "weight_kg": None, "length_cm": None, "width_cm": None, "height_cm": None,
        "volumetric_weight_kg": None, "billable_weight_kg": None,
        "declared_value": to_money(body.declared_value) if body.declared_value is not None else None,
        "content_category": body.content_category, "storage_location": None,
        "status": "EXPECTED", "received_at": None, "notes": None, "created_at": now_utc(),
    }
    res = await db.packages.insert_one(doc)
    pid = str(res.inserted_id)
    await db.status_history.insert_one({"entity_type": "PACKAGE", "entity_id": pid, "from_status": None, "to_status": "EXPECTED", "actor_id": user["id"], "reason": "Déclaration client", "created_at": now_utc()})
    for it in body.items:
        d = it.model_dump()
        d["declared_unit_value"] = to_money(d["declared_unit_value"])
        d.update({"package_id": pid, "created_at": now_utc()})
        await db.package_items.insert_one(d)
    return serialize(await db.packages.find_one({"_id": res.inserted_id}))


@api.get("/me/shipments")
async def my_shipments(user=Depends(get_current_user)):
    return serialize(await db.shipments.find({"user_id": user["id"]}).sort("created_at", -1).to_list(200))


@api.get("/me/shipments/{sid}")
async def my_shipment(sid: str, user=Depends(get_current_user)):
    doc = await db.shipments.find_one({"_id": oid(sid)})
    if not doc or not await owns_or_staff(user, doc.get("user_id")):
        raise HTTPException(status_code=404, detail="Expédition introuvable")
    return serialize(doc)


@api.get("/me/shipments/{sid}/tracking")
async def my_tracking(sid: str, user=Depends(get_current_user)):
    doc = await db.shipments.find_one({"_id": oid(sid)})
    if not doc or not await owns_or_staff(user, doc.get("user_id")):
        raise HTTPException(status_code=404, detail="Expédition introuvable")
    return serialize(await db.tracking_events.find({"shipment_id": sid}).sort("occurred_at", 1).to_list(200))


async def _price_for_weight(total_bill, zone, transport_mode, origin_country_id=None, include_delivery=True):
    q = {"destination_country_code": "BJ", "service_type": "FREIGHT_FORWARDING", "transport_mode": transport_mode, "active": True}
    if origin_country_id:
        q["origin_country_id"] = origin_country_id
    tariff = None
    for t in await db.tariffs.find(q).to_list(100):
        if to_decimal(t["min_weight_kg"]) <= total_bill <= to_decimal(t["max_weight_kg"]):
            tariff = t
            break
    if not tariff:
        raise HTTPException(status_code=409, detail="Aucun tarif ne correspond au poids facturable")
    rate = to_decimal(await get_setting("eur_xof_rate", 655.957))
    divisor = int(await get_setting("volumetric_divisor", 5000))
    transport_eur = to_decimal(tariff["fixed_fee"]) + to_decimal(tariff["price_per_kg"]) * total_bill
    # Devis automatiques : livraison en point relais offerte, livraison à domicile réglée à part par le client.
    delivery_xof = to_decimal(zone["fee_xof"]) if include_delivery else Decimal("0")
    delivery_eur = delivery_xof / rate
    total_eur = transport_eur + delivery_eur
    total_xof = total_eur * rate
    snap = {
        "tariff_id": str(tariff["_id"]), "price_per_kg": str(tariff["price_per_kg"]),
        "fixed_fee": str(tariff["fixed_fee"]), "eur_xof_rate": str(rate), "volumetric_divisor": divisor,
        "transport_mode": transport_mode, "total_billable_weight_kg": _q2(total_bill),
        "transport_eur": _q2(transport_eur), "delivery_fee_xof": _q2(delivery_xof),
        "delivery_fee_eur": _q2(delivery_eur), "total_eur": _q2(total_eur), "total_xof": _q2(total_xof),
        "zone_id": str(zone["_id"]), "zone_name": zone["name"], "zone_city": zone["city"],
        "delivery_included": include_delivery,
    }
    return snap, total_eur, total_xof


async def compute_quote(package_ids, delivery_zone_id, transport_mode, user):
    if not package_ids:
        raise HTTPException(status_code=400, detail="Sélectionnez au moins un colis")
    pkgs = []
    for pid in package_ids:
        p = await db.packages.find_one({"_id": oid(pid)})
        if not p or p.get("user_id") != user["id"]:
            raise HTTPException(status_code=404, detail="Colis introuvable")
        if p.get("status") != "STORED":
            raise HTTPException(status_code=409, detail=f"Le colis {p['reference']} n'est pas au statut STOCKÉ")
        async for l in db.shipment_packages.find({"package_id": pid}):
            s = await db.shipments.find_one({"_id": oid(l["shipment_id"])})
            if s and s.get("status") != "DELIVERED":
                raise HTTPException(status_code=409, detail=f"Le colis {p['reference']} est déjà dans une expédition")
        pkgs.append(p)
    users = {p.get("user_id") for p in pkgs}
    if len(users) > 1:
        raise HTTPException(status_code=409, detail="Une expédition ne regroupe que des colis d'un même client")
    total_bill = sum((to_decimal(p.get("billable_weight_kg")) or Decimal("0") for p in pkgs), Decimal("0"))
    zone = await db.delivery_zones.find_one({"_id": oid(delivery_zone_id)})
    if not zone:
        raise HTTPException(status_code=404, detail="Zone de livraison introuvable")
    hub_id = pkgs[0].get("hub_id")
    hub = await db.logistic_hubs.find_one({"_id": oid(hub_id)}) if hub_id else None
    snap, total_eur, total_xof = await _price_for_weight(total_bill, zone, transport_mode, hub.get("country_id") if hub else None)
    return pkgs, zone, snap, total_bill, total_eur, total_xof


# ============ DEVIS AUTOMATIQUE À LA RÉCEPTION AU HUB ============
# Dès qu'un colis client est stocké (ou qu'un achat proxy est reçu), une expédition « en attente de
# paiement » est créée avec son devis : le client n'a plus qu'à le valider en envoyant sa preuve de paiement.
# Livraison en point relais incluse gratuitement ; livraison à domicile possible, frais réglés à part.
AUTO_QUOTE_TRANSPORT = "AIR"


async def _default_pickup_zone():
    zones = await db.delivery_zones.find({"active": True, "delivery_mode": "PICKUP_POINT"}).sort("created_at", 1).to_list(50)
    return zones[0] if zones else None


async def _shipment_has_submitted_payment(sid):
    return bool(await db.payments.find_one({"shipment_id": sid, "status": {"$in": ["SUBMITTED", "AUTHORIZED", "PAID"]}}))


async def _quote_editable(ship):
    """Un devis automatique reste modifiable tant qu'aucun justificatif n'a été envoyé."""
    return (ship and ship.get("auto_quote") and ship.get("status") == "AWAITING_PAYMENT"
            and not await _shipment_has_submitted_payment(str(ship["_id"])))


async def _reprice_shipment(sid, actor_id, reason):
    """Recalcule le devis d'une expédition automatique sur le poids de tous ses colis."""
    ship = await db.shipments.find_one({"_id": oid(sid)})
    links = await db.shipment_packages.find({"shipment_id": sid}).to_list(200)
    pkgs = [p for p in [await db.packages.find_one({"_id": oid(l["package_id"])}) for l in links] if p]
    total_bill = sum((to_decimal(p.get("billable_weight_kg")) or Decimal("0") for p in pkgs), Decimal("0"))
    zone = await db.delivery_zones.find_one({"_id": oid(ship["delivery_zone_id"])})
    hub = await db.logistic_hubs.find_one({"_id": oid(ship["origin_hub_id"])}) if ship.get("origin_hub_id") else None
    snap, total_eur, total_xof = await _price_for_weight(
        total_bill, zone, ship.get("transport_mode") or AUTO_QUOTE_TRANSPORT,
        hub.get("country_id") if hub else None, include_delivery=False)
    changes = {"total_billable_weight_kg": to_money(total_bill), "cost_eur": to_money(total_eur),
               "cost_xof": to_money(total_xof), "tariff_snapshot": snap, "updated_at": now_utc()}
    await db.shipments.update_one({"_id": oid(sid)}, {"$set": changes})
    # Un paiement ouvert mais sans justificatif suit le nouveau montant.
    for pay in await db.payments.find({"shipment_id": sid, "status": "PENDING"}).to_list(20):
        await db.payments.update_one({"_id": pay["_id"]}, {"$set": {"amount": to_money(total_xof)}})
    await write_audit(actor_id, "SHIPMENT_REQUOTE", "SHIPMENT", sid,
                      {k: ship.get(k) for k in ("total_billable_weight_kg", "cost_eur", "cost_xof")}, snap)
    return await db.shipments.find_one({"_id": oid(sid)}), len(pkgs)


async def _send_quote_updated(ship, count):
    from status_notify import render_quote_email  # import tardif : évite une dépendance circulaire
    prof = await db.profiles.find_one({"_id": oid(ship["user_id"])})
    if not prof or not prof.get("email"):
        return
    rendered = render_quote_email(ship, prof, updated=True)
    sid = str(ship["_id"])
    await notify_event("status_shipment_quote_updated", "SHIPMENT", f"{sid}:{count}:{ship.get('cost_xof')}",
                       to_email=prof["email"], user_id=ship["user_id"], rendered=rendered, essential=True)


async def _create_auto_shipment(user_id, zone, snap, total_bill, total_eur, total_xof, actor_id, *,
                                origin_hub_id=None, proxy_order_id=None, reason="Devis automatique"):
    ref = await gen_reference("SHP", db.shipments)
    doc = {
        "reference": ref, "user_id": user_id, "origin_hub_id": origin_hub_id,
        "destination_country_code": "BJ", "destination_city": zone["city"],
        "delivery_zone_id": str(zone["_id"]), "delivery_mode": "PICKUP_POINT",
        "carrier_id": None, "transport_mode": AUTO_QUOTE_TRANSPORT, "proxy_order_id": proxy_order_id,
        "total_billable_weight_kg": to_money(total_bill), "cost_eur": to_money(total_eur),
        "cost_xof": to_money(total_xof), "tariff_snapshot": snap, "tracking_number": None,
        "auto_quote": True, "status": "DRAFT", "created_at": now_utc(),
    }
    res = await db.shipments.insert_one(doc)
    sid = str(res.inserted_id)
    await db.status_history.insert_one({"entity_type": "SHIPMENT", "entity_id": sid, "from_status": None, "to_status": "DRAFT", "actor_id": actor_id, "reason": reason, "created_at": now_utc()})
    await write_audit(actor_id, "SHIPMENT_CREATE", "SHIPMENT", sid, None, snap)
    # Le passage en « attente de paiement » envoie l'e-mail « Devis disponible » au client.
    await transition_status("SHIPMENT", sid, "AWAITING_PAYMENT", actor_id, "Devis disponible")
    return sid, ref


async def auto_quote_package(pid, actor_id):
    """Crée (ou complète) le devis d'expédition d'un colis stocké. Ne lève jamais d'exception."""
    try:
        pkg = await db.packages.find_one({"_id": oid(pid)})
        if not pkg or not pkg.get("user_id") or pkg.get("status") != "STORED":
            return None
        if not to_decimal(pkg.get("billable_weight_kg")):
            return None  # devis dès la pesée
        if await db.proxy_orders.find_one({"package_id": pid}):
            return None  # un achat proxy a son propre devis d'expédition
        # Déjà dans une expédition : on recalcule seulement si le devis est encore modifiable (nouvelle pesée).
        for l in await db.shipment_packages.find({"package_id": pid}).to_list(20):
            s = await db.shipments.find_one({"_id": oid(l["shipment_id"])})
            if s and s.get("status") != "DELIVERED":
                if await _quote_editable(s):
                    ship, count = await _reprice_shipment(str(s["_id"]), actor_id, "Nouvelle pesée")
                    await _send_quote_updated(ship, count)
                    return str(s["_id"])
                return None
        user_id = pkg["user_id"]
        # Un devis non réglé existe déjà pour ce client (même hub) : le colis le rejoint.
        for s in await db.shipments.find({"user_id": user_id, "status": "AWAITING_PAYMENT", "auto_quote": True}).sort("created_at", 1).to_list(20):
            if s.get("proxy_order_id") or s.get("origin_hub_id") != pkg.get("hub_id") or not await _quote_editable(s):
                continue
            sid = str(s["_id"])
            await db.shipment_packages.insert_one({"shipment_id": sid, "package_id": pid})
            ship, count = await _reprice_shipment(sid, actor_id, "Colis ajouté")
            await _send_quote_updated(ship, count)
            await push_to_user(user_id, "Devis mis à jour",
                               f"Le colis {pkg.get('reference')} a rejoint votre expédition {ship.get('reference')} : {ship.get('cost_eur')} €.",
                               f"/client/shipments/{sid}")
            return sid
        zone = await _default_pickup_zone()
        if not zone:
            logger.error("Devis automatique impossible pour %s : aucune zone point relais active", pkg.get("reference"))
            return None
        hub = await db.logistic_hubs.find_one({"_id": oid(pkg["hub_id"])}) if pkg.get("hub_id") else None
        total_bill = to_decimal(pkg["billable_weight_kg"])
        snap, total_eur, total_xof = await _price_for_weight(
            total_bill, zone, AUTO_QUOTE_TRANSPORT, hub.get("country_id") if hub else None, include_delivery=False)
        sid, ref = await _create_auto_shipment(user_id, zone, snap, total_bill, total_eur, total_xof, actor_id,
                                               origin_hub_id=pkg.get("hub_id"))
        await db.shipment_packages.insert_one({"shipment_id": sid, "package_id": pid})
        await push_to_user(user_id, "Devis disponible",
                           f"Votre colis {pkg.get('reference')} est au hub. Devis d'expédition {ref} : {snap.get('total_eur')} €.",
                           f"/client/shipments/{sid}")
        return sid
    except Exception as e:  # noqa: BLE001 — la réception ne doit jamais échouer à cause du devis
        logger.error("Devis automatique du colis %s impossible : %s", pid, e)
        return None


async def auto_quote_proxy(pid, actor_id):
    """Crée le devis d'expédition d'un achat proxy reçu et pesé. Ne lève jamais d'exception."""
    try:
        po = await db.proxy_orders.find_one({"_id": oid(pid)})
        if not po or po.get("status") != "RECEIVED" or po.get("shipment_id") or not po.get("received_weight_kg"):
            return None
        zone = await _default_pickup_zone()
        if not zone:
            logger.error("Devis automatique impossible pour %s : aucune zone point relais active", po.get("reference"))
            return None
        weight = to_decimal(po["received_weight_kg"])
        snap, total_eur, total_xof = await _price_for_weight(weight, zone, AUTO_QUOTE_TRANSPORT, include_delivery=False)
        sid, ref = await _create_auto_shipment(po["user_id"], zone, snap, weight, total_eur, total_xof, actor_id,
                                               proxy_order_id=pid, reason="Devis automatique (achat proxy)")
        await db.proxy_orders.update_one({"_id": oid(pid)}, {"$set": {"shipment_id": sid, "updated_at": now_utc()}})
        return sid
    except Exception as e:  # noqa: BLE001
        logger.error("Devis automatique de l'achat %s impossible : %s", pid, e)
        return None


@api.put("/me/shipments/{sid}/delivery-mode")
async def set_delivery_mode(sid: str, body: DeliveryModeIn, user=Depends(get_current_user)):
    """Le client choisit point relais (gratuit) ou domicile (frais réglés à part) en validant son devis."""
    ship = await db.shipments.find_one({"_id": oid(sid)})
    if not ship or ship.get("user_id") != user["id"]:
        raise HTTPException(status_code=404, detail="Expédition introuvable")
    if not await _quote_editable(ship):
        raise HTTPException(status_code=409, detail="Le mode de livraison ne peut plus être modifié")
    city = ship.get("destination_city")
    zone = await db.delivery_zones.find_one({"active": True, "delivery_mode": body.delivery_mode, "city": city})
    if not zone:
        raise HTTPException(status_code=409, detail="Ce mode de livraison n'est pas proposé pour cette ville")
    await db.shipments.update_one({"_id": oid(sid)}, {"$set": {
        "delivery_mode": body.delivery_mode, "delivery_zone_id": str(zone["_id"]), "updated_at": now_utc()}})
    await write_audit(user["id"], "SHIPMENT_DELIVERY_MODE", "SHIPMENT", sid,
                      {"delivery_mode": ship.get("delivery_mode")}, {"delivery_mode": body.delivery_mode})
    return serialize(await db.shipments.find_one({"_id": oid(sid)}))


@api.post("/me/shipments/quote")
async def shipment_quote(body: QuoteIn, user=Depends(get_current_user)):
    _, _, snap, _, _, _ = await compute_quote(body.package_ids, body.delivery_zone_id, body.transport_mode, user)
    return snap


@api.post("/me/shipments")
async def create_shipment(body: QuoteIn, user=Depends(get_current_user)):
    pkgs, zone, snap, total_bill, total_eur, total_xof = await compute_quote(body.package_ids, body.delivery_zone_id, body.transport_mode, user)
    ref = await gen_reference("SHP", db.shipments)
    doc = {
        "reference": ref, "user_id": user["id"], "origin_hub_id": pkgs[0].get("hub_id"),
        "destination_country_code": "BJ", "destination_city": zone["city"],
        "delivery_zone_id": body.delivery_zone_id, "delivery_mode": body.delivery_mode,
        "carrier_id": None, "transport_mode": body.transport_mode,
        "total_billable_weight_kg": to_money(total_bill), "cost_eur": to_money(total_eur),
        "cost_xof": to_money(total_xof), "tariff_snapshot": snap, "tracking_number": None,
        "status": "DRAFT", "created_at": now_utc(),
    }
    res = await db.shipments.insert_one(doc)
    sid = str(res.inserted_id)
    for pid in body.package_ids:
        await db.shipment_packages.insert_one({"shipment_id": sid, "package_id": pid})
    await db.status_history.insert_one({"entity_type": "SHIPMENT", "entity_id": sid, "from_status": None, "to_status": "DRAFT", "actor_id": user["id"], "reason": "Création", "created_at": now_utc()})
    await write_audit(user["id"], "SHIPMENT_CREATE", "SHIPMENT", sid, None, snap)
    await transition_status("SHIPMENT", sid, "AWAITING_PAYMENT", user["id"], "Devis validé")
    await push_to_user(user["id"], "Devis prêt",
                       f"Votre devis {ref} est disponible : {snap.get('total_eur')} €.",
                       f"/client/shipments/{sid}")
    return serialize(await db.shipments.find_one({"_id": res.inserted_id}))


@api.post("/me/shipments/{sid}/pay")
async def start_payment(sid: str, user=Depends(get_current_user)):
    ship = await db.shipments.find_one({"_id": oid(sid)})
    if not ship or ship.get("user_id") != user["id"]:
        raise HTTPException(status_code=404, detail="Expédition introuvable")
    if ship.get("status") != "AWAITING_PAYMENT":
        raise HTTPException(status_code=409, detail="Cette expédition n'attend pas de paiement")
    existing = await db.payments.find_one({"shipment_id": sid, "status": {"$in": ["PENDING", "SUBMITTED", "AUTHORIZED", "PAID"]}})
    if existing:
        return _payment_public(existing)
    doc = {
        "user_id": user["id"], "shipment_id": sid, "order_id": None, "provider": "MANUAL",
        "payment_method": None, "transaction_reference": None, "amount": ship.get("cost_xof"), "currency": "XOF",
        "proof_data": None, "proof_content_type": None, "proof_submitted_at": None,
        "status": "PENDING", "paid_at": None, "created_at": now_utc(),
    }
    res = await db.payments.insert_one(doc)
    return _payment_public(await db.payments.find_one({"_id": res.inserted_id}))


def _payment_public(payment):
    if not payment:
        return None
    payment = serialize(payment)
    payment.pop("proof_data", None)
    return payment


# Vercel refuse les requêtes > 4,5 Mo ; le navigateur réduit les photos avant l'envoi.
UPLOAD_LIMIT = 4 * 1024 * 1024
PAYMENT_PROOF_LIMIT = UPLOAD_LIMIT
PAYMENT_PROOF_TYPES = {"image/jpeg", "image/png", "image/webp", "application/pdf"}


def _valid_payment_proof(data: bytes, content_type: str) -> bool:
    signatures = {
        "image/jpeg": data.startswith(b"\xff\xd8\xff"),
        "image/png": data.startswith(b"\x89PNG\r\n\x1a\n"),
        "image/webp": len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP",
        "application/pdf": data.startswith(b"%PDF-"),
    }
    return signatures.get(content_type, False)


@api.post("/me/payments/{pid}/proof")
async def submit_payment_proof(pid: str, method: str = Form(...), file: UploadFile = File(...), user=Depends(get_current_user)):
    payment = await db.payments.find_one({"_id": oid(pid)})
    if not payment or payment.get("user_id") != user["id"]:
        raise HTTPException(status_code=404, detail="Paiement introuvable")
    if payment.get("status") not in ("PENDING", "SUBMITTED"):
        raise HTTPException(status_code=409, detail="Ce paiement ne peut plus recevoir de justificatif")
    if method not in ("WERO", "PAYPAL", "IBAN"):
        raise HTTPException(status_code=422, detail="Mode de paiement invalide")
    content_type = file.content_type or ""
    if content_type not in PAYMENT_PROOF_TYPES:
        raise HTTPException(status_code=415, detail="Formats acceptés : JPG, PNG, WebP ou PDF")
    data = await file.read(PAYMENT_PROOF_LIMIT + 1)
    if len(data) > PAYMENT_PROOF_LIMIT:
        raise HTTPException(status_code=413, detail="Le justificatif dépasse 4 Mo")
    if not _valid_payment_proof(data, content_type):
        raise HTTPException(status_code=415, detail="Le fichier ne correspond pas au format annoncé")
    result = await db.payments.update_one(
        {"_id": oid(pid), "user_id": user["id"], "status": {"$in": ["PENDING", "SUBMITTED"]}},
        {"$set": {"payment_method": method, "proof_data": base64.b64encode(data).decode("ascii"),
                  "proof_content_type": content_type, "proof_submitted_at": now_utc(), "status": "SUBMITTED"}},
    )
    if not result.modified_count:
        raise HTTPException(status_code=409, detail="Impossible d'enregistrer ce justificatif")
    await db.status_history.insert_one({"entity_type": "PAYMENT", "entity_id": pid, "from_status": payment.get("status"), "to_status": "SUBMITTED", "actor_id": user["id"], "reason": "Justificatif transmis", "created_at": now_utc()})
    audit_before = {key: payment.get(key) for key in ("status", "payment_method", "proof_content_type", "proof_submitted_at")}
    await write_audit(user["id"], "PAYMENT_PROOF_SUBMIT", "PAYMENT", pid, audit_before, {"payment_method": method, "proof_content_type": content_type, "proof_submitted_at": now_utc()})
    try:
        await _notify_staff_payment_proof(payment, method)
    except Exception as e:  # noqa: BLE001 — la notification ne doit jamais bloquer le client
        logger.error("Notification admin du justificatif %s impossible : %s", pid, e)
    return _payment_public(await db.payments.find_one({"_id": oid(pid)}))


PAYMENT_METHOD_LABELS = {"WERO": "Wero", "PAYPAL": "PayPal", "IBAN": "Virement IBAN"}


async def _notify_staff_payment_proof(payment, method):
    """Prévient l'admin (e-mail + push) qu'un justificatif attend une vérification."""
    pid = str(payment["_id"])
    if payment.get("shipment_id"):
        ent = await db.shipments.find_one({"_id": oid(payment["shipment_id"])})
        path = f"/admin/shipments/{payment['shipment_id']}"
        eur = (ent or {}).get("cost_eur")
    else:
        ent = await db.proxy_orders.find_one({"_id": oid(payment.get("order_id"))})
        path = f"/admin/proxy/{payment.get('order_id')}"
        eur = (ent or {}).get("total_eur")
    reference = (ent or {}).get("reference", "")
    contact = await _client_contact(payment.get("user_id"))
    amount = f"{to_decimal(eur)} € · {to_decimal(payment.get('amount'))} FCFA" if eur else f"{to_decimal(payment.get('amount'))} FCFA"
    to = os.environ.get("ADMIN_EMAIL") or os.environ.get("ADMIN_CONFIRMATION_EMAIL")
    if to:
        # Clé d'idempotence par envoi : un nouveau justificatif déclenche un nouvel e-mail.
        await notify_event(
            "payment_proof_submitted", "PAYMENT", f"{pid}@{now_utc().isoformat()}", to_email=to,
            ctx={"client": (contact or {}).get("name") or "Un client", "reference": reference,
                 "method": PAYMENT_METHOD_LABELS.get(method, method), "amount": amount, "path": path},
        )
    async for role in db.user_roles.find({"role": "ADMIN"}):
        await push_to_user(role["user_id"], "Justificatif à vérifier",
                           f"{reference} : paiement {PAYMENT_METHOD_LABELS.get(method, method)} à vérifier.", path)


async def _process_payment(payment_id, result, actor):
    p = await db.payments.find_one({"_id": oid(payment_id)})
    if not p:
        raise HTTPException(status_code=404, detail="Paiement introuvable")
    if p["status"] in ("PAID", "FAILED", "REFUNDED", "CANCELLED"):
        return {"status": p["status"], "idempotent": True}
    if result == "success":
        await transition_status("PAYMENT", payment_id, "PAID", actor, "Paiement vérifié par l’équipe")
        await db.payments.update_one({"_id": oid(payment_id)}, {"$set": {"paid_at": now_utc()}})
        sid = p.get("shipment_id")
        if sid:
            s = await db.shipments.find_one({"_id": oid(sid)})
            if s and s.get("status") == "AWAITING_PAYMENT":
                await transition_status("SHIPMENT", sid, "PAID", actor, "Paiement confirmé")
            if s:
                await push_to_user(s.get("user_id"), "Paiement confirmé",
                                   f"Paiement reçu pour l'expédition {s.get('reference')}.",
                                   f"/client/shipments/{sid}")
        pxid = p.get("order_id")
        if pxid:
            po = await db.proxy_orders.find_one({"_id": oid(pxid)})
            if po and po.get("status") == "QUOTED":
                await transition_status("PROXY_ORDER", pxid, "PAID", actor, "Paiement confirmé")
                await push_to_user(po.get("user_id"), "Paiement confirmé",
                                   f"Votre commande d'achat {po.get('reference')} est payée. Nous procédons à l'achat.",
                                   f"/client/proxy/{pxid}")
        return {"status": "PAID"}
    await transition_status("PAYMENT", payment_id, "FAILED", actor, "Échec du paiement")
    return {"status": "FAILED"}


@api.get("/me/payments")
async def my_payments(user=Depends(get_current_user)):
    return [_payment_public(p) for p in await db.payments.find({"user_id": user["id"]}).sort("created_at", -1).to_list(200)]


@api.post("/me/payments")
async def create_my_payment(body: PaymentIn, user=Depends(get_current_user)):
    raise HTTPException(status_code=410, detail="Utilisez la création de paiement depuis l'expédition et joignez un justificatif")


# ============ PROXY SHOPPING (Phase 2) — client ============
def _proxy_unit_price(it):
    """Prix réel saisi par l'admin s'il existe, sinon le prix indicatif du client."""
    real = it.get("unit_price")
    return to_decimal(real if real is not None else it.get("unit_price_est")) or Decimal("0")


async def _compute_proxy_quote(items, shipping_fee=Decimal("0")):
    items_total = Decimal("0")
    for it in items:
        items_total += _proxy_unit_price(it) * Decimal(int(it.get("quantity", 1)))
    shipping_fee = to_decimal(shipping_fee) or Decimal("0")
    rate = to_decimal(await get_setting("eur_xof_rate", 655.957))
    # Aucune commission sur les achats : le client paie les articles et la livraison du site, au prix coûtant.
    commission = Decimal("0")
    total_eur = to_money(items_total + shipping_fee)
    total_xof = to_money(total_eur * rate)
    snap = {
        "items_total_eur": str(to_money(items_total)), "shipping_fee_eur": str(to_money(shipping_fee)),
        "commission_eur": "0.00",
        "total_eur": str(total_eur), "total_xof": str(total_xof), "eur_xof_rate": str(rate),
    }
    return items_total, commission, total_eur, total_xof, snap


@api.get("/me/proxy-orders")
async def my_proxy_orders(user=Depends(get_current_user)):
    return serialize(await db.proxy_orders.find({"user_id": user["id"]}).sort("created_at", -1).to_list(200))


@api.get("/me/proxy-orders/{pid}")
async def my_proxy_order(pid: str, user=Depends(get_current_user)):
    doc = await db.proxy_orders.find_one({"_id": oid(pid)})
    if not doc or not await owns_or_staff(user, doc.get("user_id")):
        raise HTTPException(status_code=404, detail="Commande introuvable")
    out = serialize(doc)
    out["payments"] = [_payment_public(p) for p in await db.payments.find({"order_id": pid}).sort("created_at", -1).to_list(50)]
    out["history"] = serialize(await db.status_history.find({"entity_type": "PROXY_ORDER", "entity_id": pid}).sort("created_at", 1).to_list(200))
    return out


@api.post("/me/proxy-orders")
async def create_proxy_order(body: ProxyOrderIn, user=Depends(get_current_user)):
    if not body.items:
        raise HTTPException(status_code=400, detail="Ajoutez au moins un article")
    ref = await gen_reference("PXY", db.proxy_orders)
    items = []
    for it in body.items:
        d = it.model_dump()
        d["unit_price_est"] = to_money(d["unit_price_est"])
        items.append(d)
    doc = {
        "reference": ref, "user_id": user["id"], "items": items, "notes": body.notes,
        "currency": "EUR", "quote": None, "items_total_eur": None, "commission_eur": None,
        "total_eur": None, "total_xof": None, "package_id": None,
        "received_weight_kg": None, "received_photo": None, "shipment_id": None,
        "status": "REQUESTED", "created_at": now_utc(),
    }
    res = await db.proxy_orders.insert_one(doc)
    pid = str(res.inserted_id)
    await db.status_history.insert_one({"entity_type": "PROXY_ORDER", "entity_id": pid, "from_status": None, "to_status": "REQUESTED", "actor_id": user["id"], "reason": "Demande client", "created_at": now_utc()})
    return serialize(await db.proxy_orders.find_one({"_id": res.inserted_id}))


@api.post("/me/proxy-orders/{pid}/pay")
async def pay_proxy_order(pid: str, user=Depends(get_current_user)):
    po = await db.proxy_orders.find_one({"_id": oid(pid)})
    if not po or po.get("user_id") != user["id"]:
        raise HTTPException(status_code=404, detail="Commande introuvable")
    if po.get("status") != "QUOTED":
        raise HTTPException(status_code=409, detail="La commande n'a pas de devis à régler")
    existing = await db.payments.find_one({"order_id": pid, "status": {"$in": ["PENDING", "SUBMITTED", "AUTHORIZED", "PAID"]}})
    if existing:
        return _payment_public(existing)
    doc = {
        "user_id": user["id"], "shipment_id": None, "order_id": pid, "provider": "MANUAL",
        "payment_method": None, "transaction_reference": None, "amount": po.get("total_xof"), "currency": "XOF",
        "proof_data": None, "proof_content_type": None, "proof_submitted_at": None,
        "status": "PENDING", "paid_at": None, "created_at": now_utc(),
    }
    res = await db.payments.insert_one(doc)
    return _payment_public(await db.payments.find_one({"_id": res.inserted_id}))


@api.post("/me/proxy-orders/{pid}/ship-quote")
async def proxy_ship_quote(pid: str, body: ProxyShipIn, user=Depends(get_current_user)):
    po = await db.proxy_orders.find_one({"_id": oid(pid)})
    if not po or po.get("user_id") != user["id"]:
        raise HTTPException(status_code=404, detail="Commande introuvable")
    if po.get("status") != "RECEIVED" or not po.get("received_weight_kg"):
        raise HTTPException(status_code=409, detail="La commande n'est pas encore reçue et pesée")
    zone = await db.delivery_zones.find_one({"_id": oid(body.delivery_zone_id)})
    if not zone:
        raise HTTPException(status_code=404, detail="Zone de livraison introuvable")
    weight = to_decimal(po["received_weight_kg"])
    snap, _, _ = await _price_for_weight(weight, zone, body.transport_mode)
    return snap


@api.post("/me/proxy-orders/{pid}/ship")
async def proxy_ship(pid: str, body: ProxyShipIn, user=Depends(get_current_user)):
    po = await db.proxy_orders.find_one({"_id": oid(pid)})
    if not po or po.get("user_id") != user["id"]:
        raise HTTPException(status_code=404, detail="Commande introuvable")
    if po.get("status") != "RECEIVED" or not po.get("received_weight_kg"):
        raise HTTPException(status_code=409, detail="La commande n'est pas encore reçue et pesée")
    if po.get("shipment_id"):
        raise HTTPException(status_code=409, detail="Une expédition existe déjà pour cette commande")
    zone = await db.delivery_zones.find_one({"_id": oid(body.delivery_zone_id)})
    if not zone:
        raise HTTPException(status_code=404, detail="Zone de livraison introuvable")
    weight = to_decimal(po["received_weight_kg"])
    snap, total_eur, total_xof = await _price_for_weight(weight, zone, body.transport_mode)
    ref = await gen_reference("SHP", db.shipments)
    doc = {
        "reference": ref, "user_id": user["id"], "origin_hub_id": None,
        "destination_country_code": "BJ", "destination_city": zone["city"],
        "delivery_zone_id": body.delivery_zone_id, "delivery_mode": body.delivery_mode,
        "carrier_id": None, "transport_mode": body.transport_mode, "proxy_order_id": pid,
        "total_billable_weight_kg": to_money(weight), "cost_eur": to_money(total_eur),
        "cost_xof": to_money(total_xof), "tariff_snapshot": snap, "tracking_number": None,
        "status": "DRAFT", "created_at": now_utc(),
    }
    res = await db.shipments.insert_one(doc)
    sid = str(res.inserted_id)
    await db.proxy_orders.update_one({"_id": oid(pid)}, {"$set": {"shipment_id": sid, "updated_at": now_utc()}})
    await db.status_history.insert_one({"entity_type": "SHIPMENT", "entity_id": sid, "from_status": None, "to_status": "DRAFT", "actor_id": user["id"], "reason": "Création (achat proxy)", "created_at": now_utc()})
    await write_audit(user["id"], "SHIPMENT_CREATE", "SHIPMENT", sid, None, snap)
    await transition_status("SHIPMENT", sid, "AWAITING_PAYMENT", user["id"], "Devis validé")
    await push_to_user(user["id"], "Devis d'expédition prêt",
                       f"Votre expédition {ref} est prête : {snap.get('total_eur')} €.",
                       f"/client/shipments/{sid}")
    return serialize(await db.shipments.find_one({"_id": res.inserted_id}))


# ============ SUPPORT (messagerie client ↔ staff) ============
@api.get("/me/support/messages")
async def my_support_messages(user=Depends(get_current_user)):
    return serialize(await db.support_messages.find({"user_id": user["id"]}).sort("created_at", 1).to_list(500))


@api.post("/me/support/messages")
async def post_support_message(body: SupportMsgIn, user=Depends(get_current_user)):
    text = (body.body or "").strip()
    if not text:
        raise HTTPException(status_code=400, detail="Message vide")
    doc = {"user_id": user["id"], "sender": "CLIENT", "sender_id": user["id"],
           "sender_name": user.get("name") or "Client", "body": text[:4000], "created_at": now_utc()}
    await db.support_messages.insert_one(doc)
    return serialize(await db.support_messages.find({"user_id": user["id"]}).sort("created_at", 1).to_list(500))


@api.get("/admin/support/threads")
async def admin_support_threads(user=Depends(require_roles("ADMIN", "OPERATOR"))):
    msgs = await db.support_messages.find().sort("created_at", 1).to_list(5000)
    threads = {}
    for m in msgs:
        uid = m["user_id"]
        threads.setdefault(uid, {"user_id": uid, "count": 0, "last": None, "last_at": None})
        threads[uid]["count"] += 1
        threads[uid]["last"] = m.get("body")
        threads[uid]["last_at"] = m.get("created_at")
    out = []
    for uid, t in threads.items():
        prof = await db.profiles.find_one({"_id": oid(uid)})
        t["client_name"] = f"{prof.get('first_name','')} {prof.get('last_name','')}".strip() if prof else uid
        t["last_at"] = t["last_at"].isoformat() if t.get("last_at") else None
        out.append(t)
    out.sort(key=lambda x: x.get("last_at") or "", reverse=True)
    return out


@api.get("/admin/support/threads/{uid}")
async def admin_support_thread(uid: str, user=Depends(require_roles("ADMIN", "OPERATOR"))):
    prof = await db.profiles.find_one({"_id": oid(uid)})
    return {
        "client": serialize(prof) if prof else None,
        "messages": serialize(await db.support_messages.find({"user_id": uid}).sort("created_at", 1).to_list(500)),
    }


@api.post("/admin/support/threads/{uid}")
async def admin_support_reply(uid: str, body: SupportMsgIn, user=Depends(require_roles("ADMIN", "OPERATOR"))):
    text = (body.body or "").strip()
    if not text:
        raise HTTPException(status_code=400, detail="Message vide")
    doc = {"user_id": uid, "sender": "STAFF", "sender_id": user["id"],
           "sender_name": user.get("name") or "Support", "body": text[:4000], "created_at": now_utc()}
    await db.support_messages.insert_one(doc)
    await push_to_user(uid, "Réponse du support", text[:120], "/client/support")
    return serialize(await db.support_messages.find({"user_id": uid}).sort("created_at", 1).to_list(500))


@api.post("/me/support/seen")
async def support_mark_seen(user=Depends(get_current_user)):
    await db.profiles.update_one({"_id": oid(user["id"])}, {"$set": {"support_seen_at": now_utc()}})
    return {"ok": True}


@api.get("/me/badges")
async def my_badges(user=Depends(get_current_user)):
    prof = await db.profiles.find_one({"_id": oid(user["id"])})
    seen = (prof or {}).get("support_seen_at")
    sup_q = {"user_id": user["id"], "sender": "STAFF"}
    if seen:
        sup_q["created_at"] = {"$gt": seen}
    support = await db.support_messages.count_documents(sup_q)
    proxy = await db.proxy_orders.count_documents({"user_id": user["id"], "status": "QUOTED"})
    proxy += await db.proxy_orders.count_documents({"user_id": user["id"], "status": "RECEIVED", "shipment_id": None})
    return {"support": support, "proxy": proxy}


@api.get("/admin/badges")
async def admin_badges(user=Depends(require_roles("ADMIN", "OPERATOR"))):
    msgs = await db.support_messages.find({}, {"user_id": 1, "sender": 1}).sort("created_at", 1).to_list(5000)
    last = {}
    for m in msgs:
        last[m["user_id"]] = m.get("sender")
    support = sum(1 for v in last.values() if v == "CLIENT")
    proxy = shipments = 0
    if is_admin(user):
        proxy = await db.proxy_orders.count_documents({"status": {"$in": ["REQUESTED", "PAID"]}})
        # Justificatifs de paiement en attente de vérification.
        submitted = await db.payments.find({"status": "SUBMITTED"}, {"shipment_id": 1, "order_id": 1}).to_list(1000)
        shipments = sum(1 for p in submitted if p.get("shipment_id"))
        proxy += sum(1 for p in submitted if not p.get("shipment_id") and p.get("order_id"))
    parcels = await db.packages.count_documents({"status": {"$in": ["EXPECTED", "UNIDENTIFIED"]}})
    return {"support": support, "proxy": proxy, "parcels": parcels, "shipments": shipments}


# ============ ADMIN : clients ============
@api.get("/admin/clients")
async def admin_clients(user=Depends(require_roles("ADMIN", "OPERATOR"))):
    profiles = await db.profiles.find().sort("created_at", -1).to_list(500)
    out = []
    for p in profiles:
        roles = [r["role"] async for r in db.user_roles.find({"user_id": str(p["_id"])})]
        if "CLIENT" not in roles:
            continue
        s = serialize(p)
        fwd = await db.forwarding_addresses.find_one({"user_id": str(p["_id"])})
        s["customer_reference"] = fwd["customer_reference"] if fwd else None
        out.append(s)
    return out


# ============ ADMIN/OPERATOR : colis + photos ============
@api.get("/admin/packages")
async def admin_list_packages(status: str = None, customer_reference: str = None, hub_id: str = None, unidentified: bool = False, user=Depends(require_roles("ADMIN", "OPERATOR"))):
    q = {}
    if unidentified:
        q["status"] = "UNIDENTIFIED"
    elif status:
        q["status"] = status
    if hub_id:
        q["hub_id"] = hub_id
    if customer_reference:
        fwd = await db.forwarding_addresses.find_one({"customer_reference": customer_reference.strip().upper()})
        q["user_id"] = fwd["user_id"] if fwd else "__none__"
    return serialize(await db.packages.find(q).sort("created_at", -1).to_list(500))


@api.post("/admin/packages")
async def admin_create_package(body: PackageIn, user=Depends(require_roles("ADMIN", "OPERATOR"))):
    user_id = None
    fwd_id = None
    hub_id = body.hub_id
    status = "UNIDENTIFIED"
    if body.customer_reference:
        fwd = await db.forwarding_addresses.find_one({"customer_reference": body.customer_reference.strip().upper()})
        if not fwd:
            raise HTTPException(status_code=404, detail="Référence client introuvable")
        user_id = fwd["user_id"]
        fwd_id = str(fwd["_id"])
        hub_id = hub_id or fwd.get("hub_id")
        status = "RECEIVED"
    ref = await gen_reference("PKG", db.packages)
    doc = {
        "reference": ref, "user_id": user_id, "forwarding_address_id": fwd_id,
        "hub_id": hub_id, "merchant_name": body.merchant_name, "tracking_in": body.tracking_in,
        "weight_kg": None, "length_cm": None, "width_cm": None, "height_cm": None,
        "volumetric_weight_kg": None, "billable_weight_kg": None,
        "declared_value": to_money(body.declared_value) if body.declared_value is not None else None,
        "content_category": body.content_category, "storage_location": body.storage_location,
        "status": status, "received_at": now_utc() if status == "RECEIVED" else None,
        "notes": body.notes, "created_at": now_utc(),
    }
    res = await db.packages.insert_one(doc)
    await db.status_history.insert_one({
        "entity_type": "PACKAGE", "entity_id": str(res.inserted_id),
        "from_status": None, "to_status": status, "actor_id": user["id"],
        "reason": "Création", "created_at": now_utc(),
    })
    return serialize(await db.packages.find_one({"_id": res.inserted_id}))


@api.put("/admin/packages/{pid}/weigh")
async def admin_weigh(pid: str, body: WeighIn, user=Depends(require_roles("ADMIN", "OPERATOR"))):
    pkg = await db.packages.find_one({"_id": oid(pid)})
    if not pkg:
        raise HTTPException(status_code=404, detail="Colis introuvable")
    divisor = int(await get_setting("volumetric_divisor", 5000))
    L, W, H = to_decimal(body.length_cm), to_decimal(body.width_cm), to_decimal(body.height_cm)
    weight = to_decimal(body.weight_kg)
    vol = (L * W * H) / Decimal(divisor)
    billable = max(weight, vol)
    before = {k: pkg.get(k) for k in ("weight_kg", "volumetric_weight_kg", "billable_weight_kg")}
    changes = {
        "weight_kg": to_money(weight), "length_cm": to_money(L), "width_cm": to_money(W),
        "height_cm": to_money(H), "volumetric_weight_kg": to_money(vol),
        "billable_weight_kg": to_money(billable), "updated_at": now_utc(),
    }
    await db.packages.update_one({"_id": oid(pid)}, {"$set": changes})
    await write_audit(user["id"], "PACKAGE_WEIGH", "PACKAGE", pid, before, changes)
    await auto_quote_package(pid, user["id"])  # devis créé ou recalculé si le colis est stocké
    return serialize(await db.packages.find_one({"_id": oid(pid)}))


@api.post("/admin/packages/{pid}/items")
async def admin_add_item(pid: str, body: PackageItemIn, user=Depends(require_roles("ADMIN", "OPERATOR"))):
    if not await db.packages.find_one({"_id": oid(pid)}):
        raise HTTPException(status_code=404, detail="Colis introuvable")
    doc = body.model_dump()
    doc["declared_unit_value"] = to_money(doc["declared_unit_value"])
    doc.update({"package_id": pid, "created_at": now_utc()})
    res = await db.package_items.insert_one(doc)
    return serialize(await db.package_items.find_one({"_id": res.inserted_id}))


@api.post("/admin/packages/{pid}/transition")
async def admin_pkg_transition(pid: str, body: TransitionIn, user=Depends(require_roles("ADMIN", "OPERATOR"))):
    await transition_status("PACKAGE", pid, body.to_status, user["id"], body.reason)
    if body.to_status == "STORED":
        await auto_quote_package(pid, user["id"])
    return serialize(await db.packages.find_one({"_id": oid(pid)}))


@api.get("/admin/packages/{pid}")
async def admin_package_detail(pid: str, user=Depends(require_roles("ADMIN", "OPERATOR"))):
    doc = await db.packages.find_one({"_id": oid(pid)})
    if not doc:
        raise HTTPException(status_code=404, detail="Colis introuvable")
    out = serialize(doc)
    if doc.get("user_id"):
        prof = await db.profiles.find_one({"_id": oid(doc["user_id"])})
        out["client"] = serialize(prof) if prof else None
        fwd = await db.forwarding_addresses.find_one({"user_id": doc["user_id"]})
        out["customer_reference"] = fwd["customer_reference"] if fwd else None
    out["items"] = serialize(await db.package_items.find({"package_id": pid}).to_list(200))
    out["history"] = serialize(await db.status_history.find({"entity_type": "PACKAGE", "entity_id": pid}).sort("created_at", 1).to_list(200))
    photos = await db.package_photos.find({"package_id": pid}).to_list(100)
    out["photos"] = [{"id": str(p["_id"]), "url": f"data:{p.get('content_type', 'image/jpeg')};base64,{p['data']}"} for p in photos]
    return out


@api.delete("/admin/packages/{pid}")
async def admin_delete_package(pid: str, user=Depends(require_roles("ADMIN"))):
    package_id = oid(pid)
    pkg = await db.packages.find_one({"_id": package_id})
    if not pkg:
        raise HTTPException(status_code=404, detail="Colis introuvable")

    # Keep shipment history intact: a package referenced by any shipment cannot be deleted.
    async for link in db.shipment_packages.find({"package_id": pid}):
        raise HTTPException(
            status_code=409,
            detail="Ce colis est lié à une expédition. Il ne peut pas être supprimé tant que cette expédition le référence.",
        )

    await write_audit(
        user["id"], "PACKAGE_DELETE", "PACKAGE", pid,
        {key: pkg.get(key) for key in ("reference", "status", "user_id", "merchant_name")}, None,
    )
    related_rows = (
        (db.package_photos, {"package_id": pid}),
        (db.package_items, {"package_id": pid}),
        (db.status_history, {"entity_type": "PACKAGE", "entity_id": pid}),
        (db.notifications, {"entity_type": "PACKAGE", "entity_id": pid}),
    )
    for collection, query in related_rows:
        async for related in collection.find(query):
            await collection.delete_one({"_id": related["_id"]})
    await db.packages.delete_one({"_id": package_id})
    return {"ok": True, "id": pid}


@api.get("/admin/expected")
async def admin_expected_for_ref(customer_reference: str, user=Depends(require_roles("ADMIN", "OPERATOR"))):
    fwd = await db.forwarding_addresses.find_one({"customer_reference": customer_reference.strip().upper()})
    if not fwd:
        return []
    return serialize(await db.packages.find({"user_id": fwd["user_id"], "status": "EXPECTED"}).to_list(50))


def _weigh(divisor, weight, L, W, H):
    vol = (L * W * H) / Decimal(divisor)
    return vol, max(weight, vol)


@api.post("/admin/packages/receive")
async def admin_receive(body: ReceiveIn, user=Depends(require_roles("ADMIN", "OPERATOR"))):
    user_id = None
    fwd_id = None
    hub_id = body.hub_id
    if body.customer_reference:
        fwd = await db.forwarding_addresses.find_one({"customer_reference": body.customer_reference.strip().upper()})
        if not fwd:
            raise HTTPException(status_code=404, detail="Référence client introuvable")
        user_id = fwd["user_id"]
        fwd_id = str(fwd["_id"])
        hub_id = hub_id or fwd.get("hub_id")

    dimensions = (body.length_cm, body.width_cm, body.height_cm)
    has_dimensions = all(value is not None for value in dimensions)
    if any(value is not None for value in dimensions) and not has_dimensions:
        raise HTTPException(status_code=422, detail="Renseignez les trois dimensions ou aucune.")
    vol = billable = None
    if body.weight_kg is not None or has_dimensions:
        divisor = int(await get_setting("volumetric_divisor", 5000))
        vol = (
            (to_decimal(body.length_cm) * to_decimal(body.width_cm) * to_decimal(body.height_cm)) / Decimal(divisor)
            if has_dimensions else None
        )
        billable = max(to_decimal(body.weight_kg) or Decimal("0"), vol or Decimal("0"))
    wf = {
        "weight_kg": to_money(body.weight_kg) if body.weight_kg is not None else None,
        "length_cm": to_money(body.length_cm) if body.length_cm is not None else None,
        "width_cm": to_money(body.width_cm) if body.width_cm is not None else None,
        "height_cm": to_money(body.height_cm) if body.height_cm is not None else None,
        "volumetric_weight_kg": to_money(vol) if vol is not None else None,
        "billable_weight_kg": to_money(billable) if billable is not None else None,
    }

    if body.expected_package_id:
        pkg = await db.packages.find_one({"_id": oid(body.expected_package_id)})
        if not pkg or pkg.get("status") != "EXPECTED":
            raise HTTPException(status_code=400, detail="Colis attendu invalide")
        pid = body.expected_package_id
        upd = {**wf, "received_at": now_utc(), "storage_location": body.storage_location, "updated_at": now_utc()}
        if body.merchant_name:
            upd["merchant_name"] = body.merchant_name
        if body.tracking_in:
            upd["tracking_in"] = body.tracking_in
        if body.declared_value is not None:
            upd["declared_value"] = to_money(body.declared_value)
        if body.content_category:
            upd["content_category"] = body.content_category
        if user_id:
            upd.update({"user_id": user_id, "forwarding_address_id": fwd_id, "hub_id": hub_id})
        await db.packages.update_one({"_id": oid(pid)}, {"$set": upd})
        await write_audit(user["id"], "PACKAGE_RECEIVE", "PACKAGE", pid, {"status": "EXPECTED"}, wf)
        await transition_status("PACKAGE", pid, "RECEIVED", user["id"], "Réception")
    else:
        status = "RECEIVED" if user_id else "UNIDENTIFIED"
        ref = await gen_reference("PKG", db.packages)
        doc = {
            "reference": ref, "user_id": user_id, "forwarding_address_id": fwd_id, "hub_id": hub_id,
            "merchant_name": body.merchant_name, "tracking_in": body.tracking_in, **wf,
            "declared_value": to_money(body.declared_value) if body.declared_value is not None else None,
            "content_category": body.content_category, "storage_location": body.storage_location,
            "status": status, "received_at": now_utc(), "notes": body.notes, "created_at": now_utc(),
        }
        res = await db.packages.insert_one(doc)
        pid = str(res.inserted_id)
        await db.status_history.insert_one({"entity_type": "PACKAGE", "entity_id": pid, "from_status": None, "to_status": status, "actor_id": user["id"], "reason": "Réception", "created_at": now_utc()})

    pkg = await db.packages.find_one({"_id": oid(pid)})
    if pkg.get("user_id") and body.auto_store and pkg.get("status") == "RECEIVED":
        await transition_status("PACKAGE", pid, "INSPECTED", user["id"], "Inspection")
        await transition_status("PACKAGE", pid, "STORED", user["id"], "Mise en stock")
    pkg = await db.packages.find_one({"_id": oid(pid)})
    if pkg.get("user_id") and await auto_quote_package(pid, user["id"]):
        pass  # le client reçoit directement le devis (e-mail + notification)
    elif pkg.get("user_id"):
        await push_to_user(pkg["user_id"], "Colis reçu",
                           f"Votre colis {pkg.get('reference')} est arrivé au hub.", "/client/parcels")
    elif pkg.get("status") == "UNIDENTIFIED":
        admin_email = os.environ.get("ADMIN_EMAIL")
        if admin_email:
            await notify_event(
                "package_unidentified", "PACKAGE", pid, to_email=admin_email,
                ctx={"reference": pkg.get("reference")},
            )
    return serialize(await db.packages.find_one({"_id": oid(pid)}))


@api.post("/admin/packages/{pid}/attach")
async def admin_attach(pid: str, body: AttachIn, user=Depends(require_roles("ADMIN", "OPERATOR"))):
    pkg = await db.packages.find_one({"_id": oid(pid)})
    if not pkg:
        raise HTTPException(status_code=404, detail="Colis introuvable")
    if pkg.get("status") != "UNIDENTIFIED":
        raise HTTPException(status_code=409, detail="Ce colis n'est pas à identifier")
    fwd = await db.forwarding_addresses.find_one({"customer_reference": body.customer_reference.strip().upper()})
    if not fwd:
        raise HTTPException(status_code=404, detail="Référence client introuvable")
    await db.packages.update_one({"_id": oid(pid)}, {"$set": {"user_id": fwd["user_id"], "forwarding_address_id": str(fwd["_id"]), "hub_id": pkg.get("hub_id") or fwd.get("hub_id"), "updated_at": now_utc()}})
    await write_audit(user["id"], "PACKAGE_ATTACH", "PACKAGE", pid, {"user_id": None}, {"user_id": fwd["user_id"]})
    await transition_status("PACKAGE", pid, "RECEIVED", user["id"], "Rattachement client")
    # Colis déjà pesé à la réception : mise en stock directe et devis envoyé au client.
    await transition_status("PACKAGE", pid, "INSPECTED", user["id"], "Inspection")
    await transition_status("PACKAGE", pid, "STORED", user["id"], "Mise en stock")
    if not await auto_quote_package(pid, user["id"]):
        await push_to_user(fwd["user_id"], "Colis reçu",
                           f"Votre colis {pkg.get('reference')} est arrivé au hub.", "/client/parcels")
    return serialize(await db.packages.find_one({"_id": oid(pid)}))


@api.post("/admin/packages/{pid}/photos")
async def admin_upload_photo(pid: str, file: UploadFile = File(...), user=Depends(require_roles("ADMIN", "OPERATOR"))):
    if not await db.packages.find_one({"_id": oid(pid)}):
        raise HTTPException(status_code=404, detail="Colis introuvable")
    data = await file.read(UPLOAD_LIMIT + 1)
    if len(data) > UPLOAD_LIMIT:
        raise HTTPException(status_code=413, detail="Photo trop lourde (max 4 Mo)")
    await db.package_photos.insert_one({
        "package_id": pid, "data": base64.b64encode(data).decode(),
        "content_type": file.content_type or "image/jpeg",
        "storage_path": f"packages/{pid}/{secrets.token_hex(8)}", "created_at": now_utc(),
    })
    return {"ok": True}


# ============ ADMIN : expéditions ============
@api.get("/admin/shipments")
async def admin_list_shipments(user=Depends(require_roles("ADMIN"))):
    return serialize(await db.shipments.find().sort("created_at", -1).to_list(500))


@api.post("/admin/shipments")
async def admin_create_shipment(body: ShipmentIn, user=Depends(require_roles("ADMIN"))):
    # Rattacher les colis + déterminer le client
    packages = []
    for p in body.package_ids:
        pkg = await db.packages.find_one({"_id": oid(p)})
        if not pkg:
            raise HTTPException(status_code=404, detail=f"Colis {p} introuvable")
        packages.append(pkg)
    user_id = packages[0]["user_id"] if packages else None
    total_billable = sum((to_decimal(p.get("billable_weight_kg")) or Decimal("0") for p in packages), Decimal("0"))
    hub_id = packages[0].get("hub_id") if packages else None
    ref = await gen_reference("SHP", db.shipments)
    doc = {
        "reference": ref, "user_id": user_id, "origin_hub_id": hub_id,
        "destination_country_code": body.destination_country_code,
        "destination_city": body.destination_city, "delivery_zone_id": body.delivery_zone_id,
        "delivery_mode": body.delivery_mode, "carrier_id": body.carrier_id,
        "transport_mode": body.transport_mode,
        "total_billable_weight_kg": to_money(total_billable),
        "cost_eur": None, "cost_xof": None, "tariff_snapshot": None,
        "tracking_number": None, "status": "DRAFT", "created_at": now_utc(),
    }
    res = await db.shipments.insert_one(doc)
    sid = str(res.inserted_id)
    for p in body.package_ids:
        await db.shipment_packages.insert_one({"shipment_id": sid, "package_id": p})
    await db.status_history.insert_one({
        "entity_type": "SHIPMENT", "entity_id": sid, "from_status": None,
        "to_status": "DRAFT", "actor_id": user["id"], "reason": "Création", "created_at": now_utc(),
    })
    await write_audit(user["id"], "SHIPMENT_CREATE", "SHIPMENT", sid, None, doc)
    return serialize(await db.shipments.find_one({"_id": res.inserted_id}))


@api.get("/admin/shipments/{sid}")
async def admin_shipment_detail(sid: str, user=Depends(require_roles("ADMIN"))):
    ship = await db.shipments.find_one({"_id": oid(sid)})
    if not ship:
        raise HTTPException(status_code=404, detail="Expédition introuvable")
    out = serialize(ship)
    links = [l["package_id"] async for l in db.shipment_packages.find({"shipment_id": sid})]
    pkgs = []
    for pid in links:
        p = await db.packages.find_one({"_id": oid(pid)})
        if p:
            pkgs.append(serialize(p))
    out["packages"] = pkgs
    if ship.get("user_id"):
        prof = await db.profiles.find_one({"_id": oid(ship["user_id"])})
        out["client"] = serialize(prof) if prof else None
    out["payments"] = [_payment_public(p) for p in await db.payments.find({"shipment_id": sid}).to_list(50)]
    out["costs"] = serialize(await db.cost_records.find({"shipment_id": sid}).to_list(50))
    out["tracking"] = serialize(await db.tracking_events.find({"shipment_id": sid}).sort("occurred_at", 1).to_list(200))
    out["history"] = serialize(await db.status_history.find({"entity_type": "SHIPMENT", "entity_id": sid}).sort("created_at", 1).to_list(200))
    return out


@api.put("/admin/shipments/{sid}")
async def admin_update_shipment(sid: str, body: ShipmentUpdateIn, user=Depends(require_roles("ADMIN"))):
    changes = {k: v for k, v in body.model_dump().items() if v is not None}
    if changes:
        await db.shipments.update_one({"_id": oid(sid)}, {"$set": {**changes, "updated_at": now_utc()}})
    return serialize(await db.shipments.find_one({"_id": oid(sid)}))


async def _try_pkg(pid, target, actor):
    try:
        await transition_status("PACKAGE", pid, target, actor, "Suivi expédition")
    except HTTPException:
        pass


@api.post("/admin/shipments/{sid}/transition")
async def admin_ship_transition(sid: str, body: TransitionIn, user=Depends(require_roles("ADMIN"))):
    ship = await db.shipments.find_one({"_id": oid(sid)})
    if not ship:
        raise HTTPException(status_code=404, detail="Expédition introuvable")
    if body.to_status == "PREPARING":
        paid = await db.payments.find_one({"shipment_id": sid, "status": "PAID"})
        if not paid:
            raise HTTPException(status_code=409, detail="Un paiement PAID est requis avant la préparation")
    await transition_status("SHIPMENT", sid, body.to_status, user["id"], body.reason)
    await db.tracking_events.insert_one({
        "shipment_id": sid, "status": body.to_status, "location": None,
        "message": STATUS_LABELS["SHIPMENT"].get(body.to_status, body.to_status),
        "occurred_at": now_utc().isoformat(), "created_at": now_utc(),
    })
    links = [l["package_id"] async for l in db.shipment_packages.find({"shipment_id": sid})]
    if body.to_status == "SHIPPED":
        for pid in links:
            await _try_pkg(pid, "READY_TO_SHIP", user["id"])
            await _try_pkg(pid, "SHIPPED", user["id"])
    elif body.to_status == "ARRIVED_BENIN":
        for pid in links:
            await _try_pkg(pid, "ARRIVED_BENIN", user["id"])
    elif body.to_status == "DELIVERED":
        for pid in links:
            await _try_pkg(pid, "DELIVERED", user["id"])
    if body.to_status in ("SHIPPED", "ARRIVED_BENIN", "DELIVERED"):
        pmsg = {
            "SHIPPED": ("Expédition en route", f"{ship.get('reference')} a été expédiée."),
            "ARRIVED_BENIN": ("Arrivé au Bénin", f"{ship.get('reference')} est arrivé au Bénin."),
            "DELIVERED": ("Colis livré", f"{ship.get('reference')} a été livré."),
        }[body.to_status]
        await push_to_user(ship.get("user_id"), pmsg[0], pmsg[1], f"/client/shipments/{sid}")
    return serialize(await db.shipments.find_one({"_id": oid(sid)}))


@api.post("/admin/shipments/{sid}/tracking")
async def admin_add_tracking(sid: str, body: TrackingIn, user=Depends(require_roles("ADMIN"))):
    if not await db.shipments.find_one({"_id": oid(sid)}):
        raise HTTPException(status_code=404, detail="Expédition introuvable")
    doc = {
        "shipment_id": sid, "status": body.status, "location": body.location,
        "message": body.message, "occurred_at": body.occurred_at or now_utc().isoformat(),
        "created_at": now_utc(),
    }
    res = await db.tracking_events.insert_one(doc)
    return serialize(await db.tracking_events.find_one({"_id": res.inserted_id}))


# ============ ADMIN uniquement : paiements & coûts (OPERATOR interdit) ============
@api.get("/admin/payments")
async def admin_payments(user=Depends(require_roles("ADMIN"))):
    return [_payment_public(p) for p in await db.payments.find().sort("created_at", -1).to_list(500)]


@api.get("/admin/payments/{pid}/proof")
async def admin_payment_proof(pid: str, user=Depends(require_roles("ADMIN"))):
    payment = await db.payments.find_one({"_id": oid(pid)})
    if not payment or not payment.get("proof_data") or payment.get("proof_content_type") not in PAYMENT_PROOF_TYPES:
        raise HTTPException(status_code=404, detail="Justificatif introuvable")
    try:
        data = base64.b64decode(payment["proof_data"], validate=True)
    except Exception:
        raise HTTPException(status_code=404, detail="Justificatif illisible")
    return Response(content=data, media_type=payment["proof_content_type"], headers={"Content-Disposition": "inline", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"})


@api.post("/admin/payments/{pid}/transition")
async def admin_payment_transition(pid: str, body: TransitionIn, user=Depends(require_roles("ADMIN"))):
    payment = await db.payments.find_one({"_id": oid(pid)})
    if not payment:
        raise HTTPException(status_code=404, detail="Paiement introuvable")
    if body.to_status in ("PAID", "FAILED"):
        if payment.get("status") != "SUBMITTED" or not payment.get("proof_data"):
            raise HTTPException(status_code=409, detail="Un justificatif transmis est requis pour vérifier ce paiement")
        result = await _process_payment(pid, "success" if body.to_status == "PAID" else "failure", user["id"])
        review_before = {key: payment.get(key) for key in ("status", "payment_method", "proof_content_type", "proof_submitted_at")}
        await write_audit(user["id"], "PAYMENT_REVIEW", "PAYMENT", pid, review_before, result)
    else:
        await transition_status("PAYMENT", pid, body.to_status, user["id"], body.reason)
    return _payment_public(await db.payments.find_one({"_id": oid(pid)}))


@api.get("/admin/cost-records")
async def admin_costs(user=Depends(require_roles("ADMIN"))):
    return serialize(await db.cost_records.find().sort("incurred_at", -1).to_list(500))


@api.post("/admin/cost-records")
async def admin_add_cost(body: CostIn, user=Depends(require_roles("ADMIN"))):
    doc = body.model_dump()
    doc["amount"] = to_money(doc["amount"])
    doc.update({"incurred_at": now_utc(), "created_at": now_utc()})
    res = await db.cost_records.insert_one(doc)
    await write_audit(user["id"], "COST_CREATE", "COST", res.inserted_id, None, doc)
    return serialize(await db.cost_records.find_one({"_id": res.inserted_id}))


# ============ ADMIN : proxy shopping (ADMIN uniquement — contient des montants) ============
@api.get("/admin/proxy-orders")
async def admin_proxy_orders(user=Depends(require_roles("ADMIN"))):
    orders = await db.proxy_orders.find().sort("created_at", -1).to_list(500)
    out = []
    for o in orders:
        s = serialize(o)
        prof = await db.profiles.find_one({"_id": oid(o["user_id"])}) if o.get("user_id") else None
        s["client_name"] = f"{prof.get('first_name','')} {prof.get('last_name','')}".strip() if prof else None
        out.append(s)
    return out


@api.get("/admin/proxy-orders/{pid}")
async def admin_proxy_order(pid: str, user=Depends(require_roles("ADMIN"))):
    doc = await db.proxy_orders.find_one({"_id": oid(pid)})
    if not doc:
        raise HTTPException(status_code=404, detail="Commande introuvable")
    out = serialize(doc)
    if doc.get("user_id"):
        prof = await db.profiles.find_one({"_id": oid(doc["user_id"])})
        out["client"] = serialize(prof) if prof else None
        fwd = await db.forwarding_addresses.find_one({"user_id": doc["user_id"]})
        out["customer_reference"] = fwd["customer_reference"] if fwd else None
    out["payments"] = [_payment_public(p) for p in await db.payments.find({"order_id": pid}).to_list(50)]
    out["history"] = serialize(await db.status_history.find({"entity_type": "PROXY_ORDER", "entity_id": pid}).sort("created_at", 1).to_list(200))
    out["shipment"] = None
    if doc.get("shipment_id"):
        ship = await db.shipments.find_one({"_id": oid(doc["shipment_id"])})
        if ship:
            out["shipment"] = {"id": str(ship["_id"]), "reference": ship.get("reference"), "status": ship.get("status"),
                               "cost_eur": ship.get("cost_eur"), "cost_xof": ship.get("cost_xof")}
    return out


@api.post("/admin/proxy-orders/{pid}/quote")
async def admin_proxy_quote(pid: str, body: Optional[ProxyQuoteIn] = None, user=Depends(require_roles("ADMIN"))):
    po = await db.proxy_orders.find_one({"_id": oid(pid)})
    if not po:
        raise HTTPException(status_code=404, detail="Commande introuvable")
    if po.get("status") not in ("REQUESTED", "QUOTED"):
        raise HTTPException(status_code=409, detail="Devis impossible pour ce statut")
    if await db.payments.find_one({"order_id": pid, "status": {"$in": ["SUBMITTED", "AUTHORIZED", "PAID"]}}):
        raise HTTPException(status_code=409, detail="Le client a déjà envoyé son paiement : le devis ne peut plus être modifié")
    adjusted = body is not None
    body = body or ProxyQuoteIn()
    items = [dict(it) for it in po.get("items", [])]
    for adj in body.items:
        if adj.index >= len(items):
            raise HTTPException(status_code=422, detail="Article introuvable dans la commande")
        items[adj.index]["unit_price"] = str(to_money(adj.unit_price))
        if adj.quantity:
            items[adj.index]["quantity"] = adj.quantity
    # Sans ajustement envoyé (simple recalcul), on garde les frais de livraison déjà saisis.
    shipping_fee = body.shipping_fee_eur if adjusted else (to_decimal((po.get("quote") or {}).get("shipping_fee_eur")) or Decimal("0"))
    items_total, commission, total_eur, total_xof, snap = await _compute_proxy_quote(items, shipping_fee)
    if body.note:
        snap["note"] = body.note.strip()
    await db.proxy_orders.update_one({"_id": oid(pid)}, {"$set": {
        "items": items, "quote": snap, "items_total_eur": snap["items_total_eur"], "commission_eur": snap["commission_eur"],
        "total_eur": snap["total_eur"], "total_xof": snap["total_xof"], "updated_at": now_utc(),
    }})
    # Paiement déjà ouvert par le client mais pas encore réglé : il suit le nouveau montant.
    for pay in await db.payments.find({"order_id": pid, "status": "PENDING"}).to_list(20):
        await db.payments.update_one({"_id": pay["_id"]}, {"$set": {"amount": snap["total_xof"]}})
    await write_audit(user["id"], "PROXY_QUOTE", "PROXY_ORDER", pid, po.get("quote"), snap)
    if po.get("status") == "REQUESTED":
        await transition_status("PROXY_ORDER", pid, "QUOTED", user["id"], "Devis établi")
    contact = await _client_contact(po.get("user_id"))
    if contact:
        title = "Devis disponible" if po.get("status") == "REQUESTED" else "Devis mis à jour"
        await push_to_user(po.get("user_id"), title,
                           f"Votre devis d'achat {po.get('reference')} : {snap['total_eur']} €.",
                           f"/client/proxy/{pid}")
    return serialize(await db.proxy_orders.find_one({"_id": oid(pid)}))


@api.post("/admin/proxy-orders/{pid}/hub-details")
async def admin_proxy_hub_details(pid: str, body: ProxyHubIn, user=Depends(require_roles("ADMIN"))):
    po = await db.proxy_orders.find_one({"_id": oid(pid)})
    if not po:
        raise HTTPException(status_code=404, detail="Commande introuvable")
    if po.get("status") not in ("PAID", "RECEIVED"):
        raise HTTPException(status_code=409, detail="Ajout du poids/photo possible après paiement")
    if po.get("shipment_id"):
        raise HTTPException(status_code=409, detail="Le devis d'expédition est déjà émis : le poids ne peut plus être modifié")
    upd = {"received_weight_kg": to_money(body.weight_kg), "updated_at": now_utc()}
    if body.photo:
        upd["received_photo"] = body.photo
    await db.proxy_orders.update_one({"_id": oid(pid)}, {"$set": upd})
    await write_audit(user["id"], "PROXY_HUB_DETAILS", "PROXY_ORDER", pid, None, {"weight_kg": str(body.weight_kg)})
    return serialize(await db.proxy_orders.find_one({"_id": oid(pid)}))


@api.post("/admin/proxy-orders/{pid}/receive")
async def admin_proxy_receive(pid: str, body: ProxyReceiveIn, user=Depends(require_roles("ADMIN"))):
    po = await db.proxy_orders.find_one({"_id": oid(pid)})
    if not po:
        raise HTTPException(status_code=404, detail="Commande introuvable")
    if not po.get("received_weight_kg"):
        raise HTTPException(status_code=409, detail="Ajoutez d'abord le poids (et la photo) de la commande reçue")
    if body.package_id:
        await db.proxy_orders.update_one({"_id": oid(pid)}, {"$set": {"package_id": body.package_id, "updated_at": now_utc()}})
    await transition_status("PROXY_ORDER", pid, "RECEIVED", user["id"], body.reason or "Reçu au hub")
    sid = await auto_quote_proxy(pid, user["id"])
    if sid:
        ship = await db.shipments.find_one({"_id": oid(sid)})
        await push_to_user(po.get("user_id"), "Devis d'expédition disponible",
                           f"Vos articles {po.get('reference')} sont au hub. Devis d'expédition {ship.get('reference')} : {ship.get('cost_eur')} €.",
                           f"/client/shipments/{sid}")
    else:
        await push_to_user(po.get("user_id"), "Achat reçu au hub",
                           f"Les articles de votre commande {po.get('reference')} sont arrivés au hub. Vous pouvez valider l'expédition.",
                           f"/client/proxy/{pid}")
    return serialize(await db.proxy_orders.find_one({"_id": oid(pid)}))


@api.post("/admin/proxy-orders/{pid}/cancel")
async def admin_proxy_cancel(pid: str, user=Depends(require_roles("ADMIN"))):
    po = await db.proxy_orders.find_one({"_id": oid(pid)})
    if not po:
        raise HTTPException(status_code=404, detail="Commande introuvable")
    await transition_status("PROXY_ORDER", pid, "CANCELLED", user["id"], "Annulée par l'admin")
    return serialize(await db.proxy_orders.find_one({"_id": oid(pid)}))


# ============ ADMIN : tableau de bord & marge ============


def _week_start():
    n = now_utc()
    return (n - timedelta(days=n.weekday())).replace(hour=0, minute=0, second=0, microsecond=0)


def _month_start():
    return now_utc().replace(day=1, hour=0, minute=0, second=0, microsecond=0)


def _parse_dt(v, default):
    if not v:
        return default
    try:
        return datetime.fromisoformat(v).replace(tzinfo=timezone.utc)
    except Exception:
        return default


@api.get("/admin/dashboard/metrics")
async def admin_dashboard_metrics(user=Depends(require_roles("ADMIN", "OPERATOR"))):
    """Indicateurs opérationnels (visibles ADMIN + OPERATOR, aucun montant)."""
    ws = _week_start()
    received_week = await db.packages.count_documents({"received_at": {"$gte": ws}})
    expected_packages = await db.packages.count_documents({"status": "EXPECTED"})
    to_identify = await db.packages.count_documents({"status": "UNIDENTIFIED"})
    in_stock = await db.packages.count_documents({"status": "STORED"})
    shipments_by_status = {}
    for s in await db.shipments.find({}, {"status": 1}).to_list(2000):
        st = s.get("status", "DRAFT")
        shipments_by_status[st] = shipments_by_status.get(st, 0) + 1
    return {
        "received_this_week": received_week,
        "expected_packages": expected_packages,
        "to_identify": to_identify,
        "in_stock": in_stock,
        "shipments_by_status": shipments_by_status,
    }


@api.get("/admin/dashboard/todo")
async def admin_dashboard_todo(user=Depends(require_roles("ADMIN", "OPERATOR"))):
    """À traiter aujourd'hui (ADMIN + OPERATOR)."""
    expected_packages = serialize(await db.packages.find({"status": "EXPECTED"}).sort("created_at", -1).to_list(50))
    unidentified = serialize(await db.packages.find({"status": "UNIDENTIFIED"}).sort("created_at", -1).to_list(50))
    awaiting_prep = serialize(await db.shipments.find({"status": "PAID"}).sort("created_at", -1).to_list(50))
    incidents = serialize(await db.shipments.find({"status": "INCIDENT"}).sort("created_at", -1).to_list(50))
    return {"expected_packages": expected_packages, "unidentified": unidentified, "awaiting_preparation": awaiting_prep, "incidents": incidents}


@api.get("/admin/dashboard/finance")
async def admin_dashboard_finance(user=Depends(require_roles("ADMIN"))):
    """Paiements & chiffre d'affaires (ADMIN uniquement ; OPERATOR interdit → 403)."""
    ms = _month_start()
    rate = to_decimal(await get_setting("eur_xof_rate", 655.957))
    paid = await db.payments.find({"status": "PAID"}).to_list(5000)
    payments_received = len(paid)
    revenue_month_xof = Decimal("0")
    for p in paid:
        pa = p.get("paid_at") or p.get("created_at")
        if isinstance(pa, datetime):
            if pa.tzinfo is None:
                pa = pa.replace(tzinfo=timezone.utc)
            if pa >= ms:
                revenue_month_xof += to_decimal(p.get("amount")) or Decimal("0")
    revenue_month_eur = revenue_month_xof / rate if rate else Decimal("0")
    return {
        "payments_received": payments_received,
        "revenue_month_xof": _q2(revenue_month_xof),
        "revenue_month_eur": _q2(revenue_month_eur),
        "eur_xof_rate": str(rate),
    }


@api.get("/admin/dashboard/margin")
async def admin_dashboard_margin(
    date_from: str = Query(None), date_to: str = Query(None),
    user=Depends(require_roles("ADMIN")),
):
    """Marge brute par expédition = revenus (payé) − coûts réels (ADMIN uniquement)."""
    start = _parse_dt(date_from, _month_start())
    end = _parse_dt(date_to, now_utc())
    if end.hour == 0 and end.minute == 0:
        end = end.replace(hour=23, minute=59, second=59)
    rate = to_decimal(await get_setting("eur_xof_rate", 655.957))
    shipments = await db.shipments.find({"created_at": {"$gte": start, "$lte": end}}).to_list(5000)
    rows = []
    tot_rev = tot_cost = tot_margin = tot_weight = Decimal("0")
    for s in shipments:
        sid = str(s["_id"])
        snap = s.get("tariff_snapshot") or {}
        srate = to_decimal(snap.get("eur_xof_rate")) or rate
        rev_eur = Decimal("0")
        for p in await db.payments.find({"shipment_id": sid, "status": "PAID"}).to_list(50):
            amt = to_decimal(p.get("amount")) or Decimal("0")
            rev_eur += amt / srate if (p.get("currency") == "XOF" and srate) else amt
        cost_eur = Decimal("0")
        for c in await db.cost_records.find({"shipment_id": sid}).to_list(100):
            amt = to_decimal(c.get("amount")) or Decimal("0")
            cost_eur += amt / rate if (c.get("currency") == "XOF" and rate) else amt
        weight = to_decimal(s.get("total_billable_weight_kg")) or Decimal("0")
        margin = rev_eur - cost_eur
        tot_rev += rev_eur
        tot_cost += cost_eur
        tot_margin += margin
        tot_weight += weight
        rows.append({
            "shipment_id": sid, "reference": s.get("reference"), "status": s.get("status"),
            "revenue_eur": _q2(rev_eur), "cost_eur": _q2(cost_eur), "margin_eur": _q2(margin),
            "billable_weight_kg": _q2(weight),
        })
    n = len(shipments)
    avg_margin = tot_margin / n if n else Decimal("0")
    cost_per_kg = tot_cost / tot_weight if tot_weight else Decimal("0")
    return {
        "date_from": start.isoformat(), "date_to": end.isoformat(), "count": n,
        "total_revenue_eur": _q2(tot_rev), "total_cost_eur": _q2(tot_cost),
        "total_margin_eur": _q2(tot_margin), "total_margin_xof": _q2(tot_margin * rate),
        "average_margin_eur": _q2(avg_margin), "cost_per_kg_eur": _q2(cost_per_kg),
        "rows": rows,
    }


app.include_router(api)


class StatusNotifyMiddleware:
    """Envoie les e-mails de changement de statut (un par élément) juste avant le dernier
    morceau de la réponse : en serverless (Vercel), la fonction peut être arrêtée dès la
    réponse terminée, un envoi fait après serait perdu."""
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        token = start_request()
        flushed = False

        async def flush_once():
            nonlocal flushed
            if not flushed:
                flushed = True
                await flush_transitions(token)

        async def send_wrapper(message):
            if message["type"] == "http.response.body" and not message.get("more_body", False):
                await flush_once()
            await send(message)

        try:
            await self.app(scope, receive, send_wrapper)
        finally:
            await flush_once()


app.add_middleware(StatusNotifyMiddleware)
app.include_router(payment_config_router)
app.include_router(role_requests_router)

app.add_middleware(
    CORSMiddleware,
    allow_credentials=True,
    allow_origins=os.environ.get("CORS_ORIGINS", "*").split(","),
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
async def _startup():
    from db import db
    await db.connect()
    try:
        await run_seed()
        logger.info("Seed terminé.")
    except Exception as e:
        logger.exception("Seed échoué: %s", e)


@app.on_event("shutdown")
async def _shutdown():
    from db import db
    await db.close()
