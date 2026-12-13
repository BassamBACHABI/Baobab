"""Attribution et retrait des droits ADMIN / OPERATOR depuis l'administration.

Comme pour les coordonnées de paiement, la demande reste EN ATTENTE tant qu'elle n'a pas été
confirmée par le lien envoyé à ADMIN_CONFIRMATION_EMAIL : un compte admin compromis ne peut
pas, à lui seul, créer d'autres administrateurs.

Stockage : document `app_settings` « role_requests_pending » (masqué des endpoints /settings),
valeur = {id_demande: {...}}. Le jeton n'est jamais stocké, seulement son empreinte.
"""
import hmac
import logging
import os
import secrets
from datetime import timedelta
from html import escape

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from core import now_utc, oid
from db import db
from emailer import EmailNotConfigured, render_simple, send_email
from payment_config import ROLE_REQUESTS_KEY, _aware, _confirmation_email, _delete, _get, _hash, _mask_email, _put
from security import require_roles
from statemachine import write_audit

logger = logging.getLogger("erumi.role_requests")
router = APIRouter(prefix="/api")

TOKEN_TTL = timedelta(hours=24)
FRONTEND_URL = os.environ.get("FRONTEND_URL", "")
ROLE_LABELS = {"ADMIN": "Administrateur", "OPERATOR": "Opérateur"}
ROLE_SCOPES = {
    "ADMIN": "accès complet : clients, colis, expéditions, paiements, coordonnées bancaires et paramètres",
    "OPERATOR": "réception et gestion des colis, sans accès aux paiements ni aux coûts",
}


class RoleRequestIn(BaseModel):
    email: str = Field(..., min_length=3, max_length=200)
    role: str = Field(..., pattern="^(ADMIN|OPERATOR)$")
    action: str = Field("GRANT", pattern="^(GRANT|REVOKE)$")


async def _admin_count_after_revokes(pending: dict, exclude_rid=None) -> int:
    """Nombre d'admins restants si les retraits ADMIN déjà en attente sont confirmés."""
    admins = {r["user_id"] async for r in db.user_roles.find({"role": "ADMIN"})}
    for rid, req in pending.items():
        if rid != exclude_rid and req.get("action") == "REVOKE" and req["role"] == "ADMIN":
            admins.discard(req["target_user_id"])
    return len(admins)


class ConfirmIn(BaseModel):
    token: str = Field(..., min_length=20, max_length=200)


async def _pending() -> dict:
    """Demandes en attente, sans celles qui ont expiré."""
    reqs = await _get(ROLE_REQUESTS_KEY) or {}
    now = now_utc()
    alive = {k: v for k, v in reqs.items() if _aware(v.get("expires_at")) and _aware(v["expires_at"]) > now}
    if len(alive) != len(reqs):
        await _save(alive)
    return alive


async def _save(reqs: dict):
    if reqs:
        await _put(ROLE_REQUESTS_KEY, reqs)
    else:
        await _delete(ROLE_REQUESTS_KEY)


async def _display_name(user_id: str, fallback: str) -> str:
    prof = await db.profiles.find_one({"_id": oid(user_id)})
    name = f"{(prof or {}).get('first_name', '')} {(prof or {}).get('last_name', '')}".strip()
    return name or fallback


@router.get("/admin/team")
async def admin_team(user=Depends(require_roles("ADMIN"))):
    by_user = {}
    async for r in db.user_roles.find({"role": {"$in": ["ADMIN", "OPERATOR"]}}):
        by_user.setdefault(r["user_id"], []).append(r["role"])
    staff = []
    for uid, roles in by_user.items():
        auth = await db.auth_users.find_one({"_id": oid(uid)})
        email = (auth or {}).get("email", "")
        staff.append({"user_id": uid, "email": email, "name": await _display_name(uid, email), "roles": sorted(roles)})
    pending = [
        {"id": rid, "email": r["target_email"], "name": r.get("target_name"), "role": r["role"],
         "action": r.get("action", "GRANT"),
         "requested_by_email": r.get("requested_by_email"), "expires_at": r["expires_at"]}
        for rid, r in (await _pending()).items()
    ]
    conf = _confirmation_email()
    return {"staff": sorted(staff, key=lambda s: s["email"]), "pending": pending,
            "confirmation_email": _mask_email(conf) if conf else None}


@router.post("/admin/team/requests")
async def request_role(body: RoleRequestIn, user=Depends(require_roles("ADMIN"))):
    to = _confirmation_email()
    if not to:
        raise HTTPException(status_code=503, detail="Adresse de confirmation non configurée (ADMIN_CONFIRMATION_EMAIL dans backend/.env).")
    email = body.email.strip().lower()
    auth = await db.auth_users.find_one({"email": email})
    if not auth:
        raise HTTPException(status_code=404, detail="Aucun compte avec cet e-mail. La personne doit d'abord créer son compte.")
    target_id = str(auth["_id"])
    grant = body.action == "GRANT"
    has_role = await db.user_roles.find_one({"user_id": target_id, "role": body.role}) is not None
    if grant and has_role:
        raise HTTPException(status_code=409, detail=f"Ce compte a déjà le rôle {ROLE_LABELS[body.role]}.")
    if not grant and not has_role:
        raise HTTPException(status_code=409, detail=f"Ce compte n'a pas le rôle {ROLE_LABELS[body.role]}.")

    reqs = await _pending()
    # Une seule demande à la fois par compte et par rôle : la nouvelle remplace l'ancienne.
    reqs = {k: v for k, v in reqs.items() if not (v["target_user_id"] == target_id and v["role"] == body.role)}
    if not grant and body.role == "ADMIN" and await _admin_count_after_revokes({**reqs, "_new": {"action": "REVOKE", "role": "ADMIN", "target_user_id": target_id}}) < 1:
        raise HTTPException(status_code=409, detail="Impossible de retirer le dernier administrateur.")
    rid = secrets.token_hex(8)
    token = secrets.token_urlsafe(32)
    target_name = await _display_name(target_id, email)
    reqs[rid] = {
        "target_user_id": target_id, "target_email": email, "target_name": target_name, "role": body.role,
        "action": body.action,
        "token_hash": _hash(token), "requested_at": now_utc(), "expires_at": now_utc() + TOKEN_TTL,
        "requested_by": user["id"], "requested_by_email": user.get("email"),
    }
    await _save(reqs)
    await write_audit(user["id"], f"ROLE_{body.action}_REQUESTED", "USER", target_id, None, {"role": body.role})

    path = f"/admin-access/confirm?token={token}"
    label = ROLE_LABELS[body.role]
    who = escape(user.get("email") or "Un administrateur")
    target = f"<strong>{escape(target_name)}</strong> ({escape(email)})"
    if grant:
        subject, heading, cta = f"Confirmez l'ajout d'un {label.lower()}", "Confirmation requise", "Confirmer l'attribution"
        lines = [f"{who} demande à donner le rôle <strong>{label}</strong> à {target}.",
                 f"Ce rôle donne un {escape(ROLE_SCOPES[body.role])}.",
                 "Le rôle ne sera attribué qu'après votre confirmation. Le lien est valable 24 heures."]
    else:
        subject, heading, cta = f"Confirmez le retrait d'un {label.lower()}", "Confirmation requise", "Confirmer le retrait"
        lines = [f"{who} demande à retirer le rôle <strong>{label}</strong> à {target}.",
                 f"Ce compte perdra son {escape(ROLE_SCOPES[body.role])}.",
                 "Le rôle ne sera retiré qu'après votre confirmation. Le lien est valable 24 heures."]
    lines.append("<strong>Vous n'êtes pas à l'origine de cette demande ?</strong> Ne cliquez pas : rien ne sera modifié. "
                 "Changez le mot de passe du compte administrateur.")
    subject, html = render_simple(subject, heading, lines, cta, path)
    email_sent = True
    try:
        await send_email(to=to, subject=subject, html=html)
    except EmailNotConfigured:
        email_sent = False
        logger.warning("E-mail non configuré. LIEN DE CONFIRMATION du rôle %s pour %s : %s%s", body.role, email, FRONTEND_URL, path)
    except Exception as e:  # noqa: BLE001 — on annule la demande si l'e-mail ne part pas
        reqs.pop(rid, None)
        await _save(reqs)
        logger.error("Échec de l'e-mail de confirmation de rôle : %s", e)
        raise HTTPException(status_code=502, detail="L'e-mail de confirmation n'a pas pu être envoyé. Demande annulée.")
    return {"status": "PENDING", "email_sent": email_sent, "confirmation_email": _mask_email(to)}


@router.delete("/admin/team/requests/{rid}")
async def cancel_role_request(rid: str, user=Depends(require_roles("ADMIN"))):
    reqs = await _pending()
    req = reqs.pop(rid, None)
    if not req:
        raise HTTPException(status_code=404, detail="Demande introuvable ou expirée")
    await _save(reqs)
    await write_audit(user["id"], f"ROLE_{req.get('action', 'GRANT')}_CANCELLED", "USER", req["target_user_id"], None, {"role": req["role"]})
    return {"ok": True}


@router.post("/admin-access/confirm")
async def confirm_role_request(body: ConfirmIn):
    """Public : le jeton à usage unique reçu par e-mail fait office d'autorisation."""
    reqs = await _pending()
    digest = _hash(body.token)
    rid = next((k for k, v in reqs.items() if hmac.compare_digest(v.get("token_hash", ""), digest)), None)
    if not rid:
        raise HTTPException(status_code=400, detail="Lien invalide, expiré, déjà utilisé ou annulé.")
    req = reqs[rid]
    target, role, action = req["target_user_id"], req["role"], req.get("action", "GRANT")
    if action == "REVOKE":
        # Revérifié au moment de confirmer : la situation a pu changer depuis la demande.
        if role == "ADMIN" and await _admin_count_after_revokes({rid: req}) < 1:
            raise HTTPException(status_code=409, detail="Impossible de retirer le dernier administrateur.")
        await db.user_roles.delete_one({"user_id": target, "role": role})
    elif not await db.user_roles.find_one({"user_id": target, "role": role}):
        await db.user_roles.insert_one({"user_id": target, "role": role, "created_at": now_utc()})
    reqs.pop(rid)
    await _save(reqs)
    await write_audit(req.get("requested_by"), f"ROLE_{action}_CONFIRMED", "USER", target, None, {"role": role})
    return {"ok": True, "action": action, "role": ROLE_LABELS[role], "name": req.get("target_name"), "email": req.get("target_email")}
