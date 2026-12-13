import os
import re
import ipaddress
import logging
from html import escape
from html.parser import HTMLParser
from urllib.parse import urlparse
from dotenv import load_dotenv
import httpx

from db import db
from core import now_utc, oid

load_dotenv()
logger = logging.getLogger("erumi.email")

EMAIL_FROM_NAME = os.environ.get("EMAIL_FROM_NAME", "ẸrùMi")
EMAIL_REPLY_TO = os.environ.get("EMAIL_REPLY_TO")
EMAIL_FROM_ADDRESS = os.environ.get("EMAIL_FROM_ADDRESS", "")
BREVO_API_KEY = os.environ.get("BREVO_API_KEY", "")
BREVO_URL = "https://api.brevo.com/v3/smtp/email"


class EmailNotConfigured(RuntimeError):
    """Aucun fournisseur d'e-mail n'est configuré (BREVO_API_KEY / EMAIL_FROM_ADDRESS)."""
FRONTEND_URL = os.environ.get("FRONTEND_URL", "")

# ============ Garde-fou structurel (copié du playbook, appelé à chaque envoi) ============
_SHORTENERS = ("bit.ly", "tinyurl.com", "t.co", "is.gd", "cutt.ly", "goo.gl", "rebrand.ly")
_CRED_ASK = ("reply with your password", "reply with the code", "send your password", "cvv",
             "send us your password", "enter your password below", "confirm your card number",
             "your full card number", "seed phrase", "recovery phrase", "verify your card",
             "social security number", "confirm your bank details")
_HOSTISH = re.compile(r"\b(?:https?://)?((?:[a-z0-9-]+\.)+[a-z]{2,})", re.I)


def _host_ok(host: str) -> bool:
    if not host or "xn--" in host:
        return False
    try:
        ipaddress.ip_address(host)
        return False
    except ValueError:
        pass
    return not any(host == s or host.endswith("." + s) for s in _SHORTENERS)


def _same_site(shown: str, real: str) -> bool:
    return shown == real or real.endswith("." + shown) or shown.endswith("." + real)


class _EmailScan(HTMLParser):
    def __init__(self):
        super().__init__()
        self.tags, self.urls, self.anchors = set(), [], []
        self._href, self._text = None, []

    def handle_starttag(self, tag, attrs):
        self.tags.add(tag.lower())
        self.urls += [v for k, v in attrs if k.lower() in ("href", "src") and v]
        if tag.lower() == "a":
            self._href = dict((k.lower(), v) for k, v in attrs).get("href")
            self._text = []

    def handle_data(self, data):
        if self._href is not None:
            self._text.append(data)

    def handle_endtag(self, tag):
        if tag.lower() == "a" and self._href is not None:
            self.anchors.append((self._href, "".join(self._text)))
            self._href, self._text = None, []


def _assert_safe_email(subject: str, html: str) -> None:
    scan = _EmailScan()
    scan.feed(html)
    if scan.tags & {"form", "input", "textarea", "select"}:
        raise ValueError("No forms or input fields in email (G2)")
    body = f"{subject}\n{html}".lower()
    for p in _CRED_ASK:
        if p in body:
            raise ValueError(f"Email asks the recipient for credentials: {p!r} (G2)")
    for url in scan.urls:
        low = url.strip().lower()
        if low.startswith(("mailto:", "tel:", "cid:", "#")):
            continue
        if not low.startswith("https://"):
            raise ValueError(f"Email links/assets must be absolute https: {url!r} (G3)")
        host = urlparse(low).hostname or ""
        if not _host_ok(host) or urlparse(low).username is not None:
            raise ValueError(f"Shortened, numeric-host or credential-bearing URL: {url!r} (G3)")
    for href, text in scan.anchors:
        real = urlparse(href.strip().lower()).hostname or ""
        if not real:
            continue
        for m in _HOSTISH.finditer(text):
            if not _same_site(m.group(1).lower(), real):
                raise ValueError(f"Anchor text {m.group(1)!r} != real link host {real!r} (G3)")


async def send_email(*, to: str, subject: str, html: str) -> str | None:
    _assert_safe_email(subject, html)
    # Aucun envoi tant que Brevo n'est pas explicitement configuré dans backend/.env.
    if not (BREVO_API_KEY and EMAIL_FROM_ADDRESS):
        raise EmailNotConfigured("Aucun fournisseur d'e-mail n'est configuré.")
    payload = {
        "sender": {"name": EMAIL_FROM_NAME, "email": EMAIL_FROM_ADDRESS},
        "to": [{"email": to}],
        "subject": subject,
        "htmlContent": html,
    }
    if EMAIL_REPLY_TO:
        payload["replyTo"] = {"email": EMAIL_REPLY_TO}
    async with httpx.AsyncClient(timeout=15) as client:
        res = await client.post(BREVO_URL, json=payload, headers={"api-key": BREVO_API_KEY, "accept": "application/json"})
    if res.status_code >= 300:
        raise RuntimeError(f"Brevo {res.status_code}: {res.text[:300]}")
    return res.json().get("messageId")


def payment_config_email(path: str, summary_lines: list[str], requested_by: str):
    """E-mail envoyé à ADMIN_CONFIRMATION_EMAIL pour valider de nouvelles coordonnées de paiement."""
    url = _link(path)
    lines = [
        f"{escape(requested_by)} a demandé à modifier les coordonnées de paiement affichées aux clients.",
        "Vérifiez attentivement les nouvelles coordonnées :",
        *summary_lines,
        "Elles ne seront affichées aux clients qu'après votre confirmation. Le lien est valable 24 heures.",
        "<strong>Vous n'êtes pas à l'origine de cette demande ?</strong> Ne cliquez pas : rien ne sera modifié. "
        "Changez le mot de passe du compte administrateur.",
    ]
    if url.startswith("https://"):
        return "Confirmez les nouvelles coordonnées de paiement", _wrap(
            "Confirmation requise", lines, cta_label="Confirmer les coordonnées", cta_path=path)
    # En local (http), le garde-fou interdit les liens non https : lien affiché en texte.
    lines.append(f"Lien de confirmation : {escape(url)}")
    return "Confirmez les nouvelles coordonnées de paiement", _wrap("Confirmation requise", lines)


def password_reset_email(token: str):
    """E-mail « mot de passe oublié » : objet + HTML. Le lien est valable 1 heure."""
    path = f"/reset-password?token={token}"
    lines = [
        "Bonjour,",
        "Vous avez demandé à réinitialiser le mot de passe de votre compte.",
        "Cliquez sur le bouton ci-dessous pour en choisir un nouveau. Le lien est valable 1 heure "
        "et ne fonctionne qu'une seule fois.",
        "<strong>Vous n'êtes pas à l'origine de cette demande ?</strong> Ignorez cet e-mail : "
        "votre mot de passe actuel reste inchangé.",
    ]
    return "Réinitialisez votre mot de passe", _wrap(
        "Mot de passe oublié", lines, cta_label="Choisir un nouveau mot de passe", cta_path=path)


# ============ Modèles français (marque ẸrùMi) ============
def _link(path: str) -> str:
    base = FRONTEND_URL.rstrip("/")
    return f"{base}{path}"


def _wrap(heading: str, lines: list[str], cta_label=None, cta_path=None) -> str:
    brand = escape(EMAIL_FROM_NAME)
    paras = "".join(
        f'<p style="margin:0 0 12px;font-size:15px;line-height:1.6;color:#243b53">{l}</p>'
        for l in lines
    )
    cta = ""
    if cta_label and cta_path and not _link(cta_path).startswith("https://"):
        # En local (http), le garde-fou refuse les liens : on affiche l'adresse en texte.
        paras += (f'<p style="margin:0 0 12px;font-size:13px;line-height:1.6;color:#627d98">'
                  f'{escape(cta_label)} : {escape(_link(cta_path))}</p>')
    elif cta_label and cta_path:
        url = _link(cta_path)
        cta = (
            f'<div style="margin:20px 0 4px"><a href="{url}" '
            f'style="display:inline-block;background:#E56B3D;color:#ffffff;text-decoration:none;'
            f'padding:12px 22px;border-radius:10px;font-weight:600;font-size:14px">{escape(cta_label)}</a></div>'
        )
    return (
        f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" '
        f'style="background:#f4f6fb;padding:24px 0"><tr><td align="center">'
        f'<table role="presentation" width="560" cellpadding="0" cellspacing="0" '
        f'style="max-width:560px;background:#ffffff;border-radius:16px;overflow:hidden;'
        f'font-family:Arial,Helvetica,sans-serif">'
        f'<tr><td style="background:#0B2046;padding:20px 28px">'
        f'<span style="color:#ffffff;font-size:18px;font-weight:700;letter-spacing:.3px">{brand}</span>'
        f'</td></tr>'
        f'<tr><td style="padding:28px">'
        f'<h1 style="margin:0 0 16px;font-size:20px;color:#0B2046">{escape(heading)}</h1>'
        f'{paras}{cta}'
        f'</td></tr>'
        f'<tr><td style="padding:18px 28px;background:#f4f6fb;font-size:12px;color:#829ab1;line-height:1.5">'
        f'Envoyé par {brand}. Nous ne vous demanderons jamais votre mot de passe ni vos '
        f'informations de paiement par e-mail.'
        f'</td></tr>'
        f'</table></td></tr></table>'
    )


def _render(event: str, ctx: dict):
    name = escape(str(ctx.get("name", "client")))
    ref = escape(str(ctx.get("reference", "")))
    if event == "package_received":
        return (
            f"Votre colis {ctx.get('reference','')} est arrivé au hub",
            _wrap(
                "Colis reçu au hub",
                [
                    f"Bonjour {name},",
                    f"Nous avons bien reçu votre colis <strong>{ref}</strong> à notre hub en Europe.",
                    f"Poids facturable : <strong>{escape(str(ctx.get('weight','—')))} kg</strong>. "
                    f"Statut : <strong>{escape(str(ctx.get('status_label','Reçu')))}</strong>.",
                    "Vous pouvez créer une expédition dès qu'il est stocké.",
                ],
                "Voir le colis", "/client/parcels",
            ),
        )
    if event == "package_unidentified":
        return (
            f"[Action] Colis à identifier {ctx.get('reference','')}",
            _wrap(
                "Colis reçu sans référence client",
                [
                    f"Un colis <strong>{ref}</strong> vient d'être réceptionné sans référence client.",
                    "Merci de le rattacher à un client depuis le back-office.",
                ],
                "Ouvrir le back-office", "/admin/parcels",
            ),
        )
    if event == "quote_ready":
        return (
            f"Devis d'expédition {ctx.get('reference','')} disponible",
            _wrap(
                "Votre devis est prêt",
                [
                    f"Bonjour {name},",
                    f"Le devis de votre expédition <strong>{ref}</strong> est disponible.",
                    f"Montant : <strong>{escape(str(ctx.get('total_eur','')))} € "
                    f"({escape(str(ctx.get('total_xof','')))} FCFA)</strong>.",
                    "Réglez le paiement pour lancer la préparation.",
                ],
                "Payer maintenant", f"/client/shipments/{escape(str(ctx.get('sid','')))}",
            ),
        )
    if event == "payment_proof_submitted":
        return (
            f"[Action] Justificatif de paiement à vérifier — {ctx.get('reference','')}",
            _wrap(
                "Justificatif de paiement reçu",
                [
                    f"<strong>{escape(str(ctx.get('client','Un client')))}</strong> a envoyé un justificatif de paiement "
                    f"pour <strong>{ref}</strong>.",
                    f"Moyen : <strong>{escape(str(ctx.get('method','')))}</strong> · Montant attendu : "
                    f"<strong>{escape(str(ctx.get('amount','')))}</strong>.",
                    "Vérifiez la réception des fonds puis validez ou refusez le paiement depuis le back-office.",
                ],
                "Vérifier le paiement", str(ctx.get("path", "/admin")),
            ),
        )
    if event == "payment_confirmed":
        return (
            f"Paiement confirmé — expédition {ctx.get('reference','')}",
            _wrap(
                "Paiement confirmé",
                [
                    f"Bonjour {name},",
                    f"Nous confirmons la réception de votre paiement de "
                    f"<strong>{escape(str(ctx.get('amount','')))} {escape(str(ctx.get('currency','XOF')))}</strong> "
                    f"pour l'expédition <strong>{ref}</strong>.",
                    "Votre expédition va être préparée.",
                ],
                "Suivre l'expédition", f"/client/shipments/{escape(str(ctx.get('sid','')))}",
            ),
        )
    if event == "shipment_created":
        return (
            f"Expédition {ctx.get('reference','')} en route — n° {ctx.get('tracking_number','')}",
            _wrap(
                "Votre expédition est partie",
                [
                    f"Bonjour {name},",
                    f"Votre expédition <strong>{ref}</strong> a été expédiée.",
                    f"Numéro de suivi : <strong>{escape(str(ctx.get('tracking_number','—')))}</strong>.",
                ],
                "Suivre l'expédition", f"/client/shipments/{escape(str(ctx.get('sid','')))}",
            ),
        )
    if event == "arrived_benin":
        return (
            f"Votre expédition {ctx.get('reference','')} est arrivée au Bénin",
            _wrap(
                "Arrivée au Bénin",
                [
                    f"Bonjour {name},",
                    f"Bonne nouvelle : votre expédition <strong>{ref}</strong> est arrivée au Bénin.",
                    "Vous serez informé lors de la mise en livraison.",
                ],
                "Suivre l'expédition", f"/client/shipments/{escape(str(ctx.get('sid','')))}",
            ),
        )
    if event == "delivered":
        return (
            f"Expédition {ctx.get('reference','')} livrée",
            _wrap(
                "Colis livré",
                [
                    f"Bonjour {name},",
                    f"Votre expédition <strong>{ref}</strong> a été livrée. Merci de votre confiance !",
                ],
                "Voir mes expéditions", "/client/shipments",
            ),
        )
    raise ValueError(f"Événement e-mail inconnu : {event}")


# Événements non essentiels : soumis à la préférence client.
NON_ESSENTIAL = {"package_received", "quote_ready", "arrived_benin", "delivered"}


def render_simple(subject: str, heading: str, lines: list[str], cta_label=None, cta_path=None):
    """Objet + HTML prêts à l'envoi (lignes déjà échappées par l'appelant)."""
    return subject, _wrap(heading, lines, cta_label, cta_path)


async def notify_event(event, entity_type, entity_id, *, to_email, ctx=None, user_id=None, rendered=None, essential=None):
    """Envoi idempotent (event + entité) ; respecte la préférence client pour les e-mails non essentiels."""
    if not to_email:
        return
    key = {"event": event, "entity_type": entity_type, "entity_id": str(entity_id)}
    if await db.notifications.find_one(key):
        return
    non_essential = (event in NON_ESSENTIAL) if essential is None else not essential
    if non_essential and user_id:
        prof = await db.profiles.find_one({"_id": oid(user_id)})
        if prof and prof.get("notify_non_essential", True) is False:
            await db.notifications.insert_one({**key, "to": to_email, "status": "SKIPPED", "created_at": now_utc()})
            return
    subject, html = rendered or _render(event, ctx or {})
    status, email_id, err = "SENT", None, None
    try:
        email_id = await send_email(to=to_email, subject=subject, html=html)
    except Exception as e:
        status, err = "FAILED", str(e)
        logger.error("Échec envoi e-mail %s (%s): %s", event, entity_id, err)
    await db.notifications.insert_one({
        **key, "to": to_email, "status": status, "email_id": email_id,
        "error": err, "created_at": now_utc(),
    })
