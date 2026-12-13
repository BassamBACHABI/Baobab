"""E-mail au client à chaque changement de statut visible (colis, expédition, paiement, achat).

Toutes les transitions passent par statemachine.transition_status(), qui appelle record_transition().
Pendant une requête HTTP, les transitions sont mises de côté puis envoyées à la fin (flush_transitions),
en ne gardant que le DERNIER statut de chaque élément : une réception « reçu → inspecté → stocké »
ne produit qu'un seul e-mail. Hors requête (tâche de fond), l'envoi est immédiat.
"""
import contextvars
import logging
from html import escape

from core import oid, to_decimal
from db import db
from emailer import notify_event, render_simple

logger = logging.getLogger("erumi.status_notify")
_pending: contextvars.ContextVar = contextvars.ContextVar("pending_transitions", default=None)


def _money(doc, eur_key, xof_key):
    eur, xof = to_decimal(doc.get(eur_key)), to_decimal(doc.get(xof_key))
    if eur is None and xof is None:
        return "—"
    return " · ".join(x for x in (f"{eur} €" if eur is not None else "", f"{xof} FCFA" if xof is not None else "") if x)


def _quote_lines(d, updated=False):
    """Phrases de l'e-mail « Devis disponible » d'une expédition."""
    R = f"<strong>{escape(str(d.get('reference') or ''))}</strong>"
    snap = d.get("tariff_snapshot") or {}
    weight = to_decimal(d.get("total_billable_weight_kg"))
    first = (f"Votre devis d'expédition {R} a été mis à jour : un nouveau colis l'a rejoint ou a été pesé."
             if updated else f"Vos colis sont arrivés à notre hub : le devis de votre expédition {R} est prêt.")
    lines = [first,
             f"Montant du transport vers le Bénin : <strong>{_money(d, 'cost_eur', 'cost_xof')}</strong>"
             + (f" ({weight} kg facturables)." if weight else ".")]
    if snap.get("delivery_included") is False:
        lines.append("La livraison en point relais est offerte. Vous pouvez aussi choisir la livraison à domicile "
                     "en validant votre devis : ses frais sont alors à votre charge.")
    lines.append("Validez votre devis en envoyant votre preuve de paiement : nous préparons ensuite votre envoi.")
    return lines


def render_quote_email(d, prof, updated=False):
    ref = d.get("reference", "")
    name = escape(f"{prof.get('first_name', '')} {prof.get('last_name', '')}".strip() or "client")
    subject = f"Devis mis à jour — expédition {ref}" if updated else f"Devis disponible — expédition {ref}"
    return render_simple(subject, "Votre devis est prêt", [f"Bonjour {name},", *_quote_lines(d, updated)],
                         "Valider et payer", f"/client/shipments/{d.get('_id')}")


# (entité, statut) -> (objet, titre, phrase(s), essentiel, libellé du bouton, chemin)
# « essentiel » = envoyé même si le client a désactivé les e-mails non essentiels.
def _template(entity, status, d):
    ref = escape(str(d.get("reference") or ""))
    R = f"<strong>{ref}</strong>"
    did = str(d.get("_id"))
    if entity == "PACKAGE":
        path = f"/client/parcels/{did}"
        weight = to_decimal(d.get("billable_weight_kg"))
        return {
            "RECEIVED": ("Colis {ref} reçu au hub", "Colis reçu au hub",
                         [f"Nous avons bien reçu votre colis {R} à notre hub en Europe. Nous le contrôlons avant de le mettre en stock."],
                         False, "Voir le colis", path),
            "STORED": ("Colis {ref} prêt à être expédié", "Votre colis est prêt",
                       [f"Votre colis {R} est arrivé à notre hub et il est prêt à être expédié vers le Bénin."
                        + (f" Poids facturable : <strong>{weight} kg</strong>." if weight else ""),
                        "Nous vous envoyons son devis d'expédition dès qu'il est pesé."],
                       False, "Voir le colis", path),
            "DAMAGED": ("Colis {ref} : problème constaté", "Colis endommagé",
                        [f"Votre colis {R} présente des dommages. Notre équipe vous contacte pour décider de la suite."],
                        True, "Contacter le support", "/client/support"),
            "REFUSED": ("Colis {ref} refusé", "Colis refusé",
                        [f"Votre colis {R} n'a pas pu être accepté à notre hub. Contactez le support pour en savoir plus."],
                        True, "Contacter le support", "/client/support"),
            "RETURNED": ("Colis {ref} retourné", "Colis retourné",
                         [f"Votre colis {R} a été retourné à l'expéditeur."],
                         True, "Voir le colis", path),
        }.get(status)
    if entity == "SHIPMENT":
        path = f"/client/shipments/{did}"
        tracking = escape(str(d.get("tracking_number") or ""))
        return {
            "AWAITING_PAYMENT": (("Devis disponible — expédition {ref}", "Votre devis est prêt", _quote_lines(d), True,
                                  "Valider et payer", path) if d.get("auto_quote") else
                                 ("Expédition {ref} : paiement à effectuer", "Votre envoi attend son paiement",
                                  [f"Le prix de votre expédition {R} est de <strong>{_money(d, 'cost_eur', 'cost_xof')}</strong>.",
                                   "Réglez-le pour que nous préparions votre envoi."],
                                  True, "Payer maintenant", path)),
            "PAID": ("Paiement confirmé — expédition {ref}", "Paiement confirmé",
                     [f"Nous avons bien reçu votre paiement pour l'expédition {R}. Nous allons la préparer."],
                     True, "Suivre l'expédition", path),
            "PREPARING": ("Expédition {ref} en préparation", "Envoi en préparation",
                          [f"Votre expédition {R} est en cours de préparation à notre hub."],
                          False, "Suivre l'expédition", path),
            "SHIPPED": ("Expédition {ref} partie", "Votre envoi est parti",
                        [f"Votre expédition {R} a quitté notre hub en direction du Bénin."
                         + (f" Numéro de suivi : <strong>{tracking}</strong>." if tracking else "")],
                        False, "Suivre l'expédition", path),
            "IN_TRANSIT": ("Expédition {ref} en transit", "Envoi en transit",
                           [f"Votre expédition {R} est en route vers le Bénin."],
                           False, "Suivre l'expédition", path),
            "ARRIVED_BENIN": ("Expédition {ref} arrivée au Bénin", "Arrivée au Bénin",
                              [f"Bonne nouvelle : votre expédition {R} est arrivée au Bénin.",
                               "Nous vous préviendrons dès sa mise en livraison."],
                              False, "Suivre l'expédition", path),
            "OUT_FOR_DELIVERY": ("Expédition {ref} en cours de livraison", "En cours de livraison",
                                 [f"Votre expédition {R} est en cours de livraison. Restez joignable."],
                                 True, "Suivre l'expédition", path),
            "DELIVERED": ("Expédition {ref} livrée", "Envoi livré",
                          [f"Votre expédition {R} a été livrée. Merci de votre confiance !"],
                          False, "Voir mes expéditions", "/client/shipments"),
            "INCIDENT": ("Expédition {ref} : incident", "Incident sur votre envoi",
                         [f"Un incident a été signalé sur votre expédition {R}. Notre équipe s'en occupe et vous tient informé."],
                         True, "Suivre l'expédition", path),
        }.get(status)
    if entity == "PROXY_ORDER":
        path = f"/client/proxy/{did}"
        return {
            "QUOTED": ("Devis disponible — achat {ref}", "Votre devis est prêt",
                       [f"Le devis de votre demande d'achat {R} est de <strong>{_money(d, 'total_eur', 'total_xof')}</strong>.",
                        *([f"Il comprend {(d.get('quote') or {}).get('shipping_fee_eur')} € de frais de livraison du site marchand."]
                          if (to_decimal((d.get('quote') or {}).get('shipping_fee_eur')) or 0) > 0 else []),
                        "Payez-le pour que nous achetions vos articles."],
                       True, "Voir et payer", path),
            "PAID": ("Paiement confirmé — achat {ref}", "Paiement confirmé",
                     [f"Nous avons bien reçu votre paiement pour l'achat {R}. Nous commandons vos articles."],
                     True, "Suivre l'achat", path),
            "RECEIVED": ("Achat {ref} arrivé au hub", "Vos articles sont arrivés",
                         [f"Les articles de votre achat {R} sont arrivés à notre hub.",
                          "Choisissez votre zone de livraison et confirmez l'envoi vers le Bénin."],
                         True, "Expédier vers le Bénin", path),
            "CANCELLED": ("Achat {ref} annulé", "Achat annulé",
                          [f"Votre demande d'achat {R} a été annulée. Contactez le support pour toute question."],
                          True, "Contacter le support", "/client/support"),
        }.get(status)
    return None


async def _payment_template(status, p):
    if status != "FAILED":  # PAID est annoncé via l'expédition ou l'achat concerné
        return None, None
    if p.get("shipment_id"):
        ent = await db.shipments.find_one({"_id": oid(p["shipment_id"])})
        path = f"/client/shipments/{p['shipment_id']}"
    else:
        ent = await db.proxy_orders.find_one({"_id": oid(p.get("order_id"))})
        path = f"/client/proxy/{p.get('order_id')}"
    ref = escape(str((ent or {}).get("reference") or ""))
    return ent, ("Paiement non validé — {ref}", "Paiement non validé",
                 [f"Nous n'avons pas pu valider votre paiement pour <strong>{ref}</strong>.",
                  "Vérifiez votre virement ou votre justificatif, ou contactez le support."],
                 True, "Voir le détail", path)


async def _send(entity, entity_id, status):
    if entity == "PAYMENT":
        doc = await db.payments.find_one({"_id": oid(entity_id)})
        if not doc:
            return
        ent, tpl = await _payment_template(status, doc)
        ref = (ent or {}).get("reference", "")
    else:
        coll = {"PACKAGE": db.packages, "SHIPMENT": db.shipments, "PROXY_ORDER": db.proxy_orders}.get(entity)
        doc = await coll.find_one({"_id": oid(entity_id)}) if coll is not None else None
        if not doc:
            return
        # Colis stocké déjà intégré à un devis, achat reçu avec son devis : l'e-mail « Devis disponible » suffit.
        if entity == "PACKAGE" and status == "STORED" and await db.shipment_packages.find_one({"package_id": str(entity_id)}):
            return
        if entity == "PROXY_ORDER" and status == "RECEIVED" and doc.get("shipment_id"):
            return
        tpl = _template(entity, status, doc)
        ref = doc.get("reference", "")
    if not tpl or not doc.get("user_id"):
        return
    prof = await db.profiles.find_one({"_id": oid(doc["user_id"])})
    if not prof or not prof.get("email"):
        return
    subject, heading, lines, essential, cta, path = tpl
    name = escape(f"{prof.get('first_name', '')} {prof.get('last_name', '')}".strip() or "client")
    rendered = render_simple(subject.format(ref=ref), heading, [f"Bonjour {name},", *lines], cta, path)
    await notify_event(
        f"status_{entity.lower()}_{status.lower()}", entity, f"{entity_id}:{status}",
        to_email=prof["email"], user_id=doc["user_id"], rendered=rendered, essential=essential,
    )


async def record_transition(entity, entity_id, to_status):
    pending = _pending.get()
    if pending is not None:
        pending.append((entity, str(entity_id), to_status))
        return
    try:
        await _send(entity, str(entity_id), to_status)
    except Exception as e:  # noqa: BLE001 — un e-mail ne doit jamais bloquer une transition
        logger.error("E-mail de statut %s %s → %s impossible : %s", entity, entity_id, to_status, e)


def start_request():
    return _pending.set([])


async def flush_transitions(token):
    pending = _pending.get() or []
    _pending.reset(token)
    last = {}
    for entity, eid, status in pending:
        last[(entity, eid)] = status  # seul le dernier statut de chaque élément compte
    for (entity, eid), status in last.items():
        # Les étapes d'un colis liées à son expédition sont annoncées par l'e-mail de l'expédition.
        if entity == "PACKAGE" and status in ("READY_TO_SHIP", "SHIPPED", "ARRIVED_BENIN", "DELIVERED"):
            continue
        try:
            await _send(entity, eid, status)
        except Exception as e:  # noqa: BLE001
            logger.error("E-mail de statut %s %s → %s impossible : %s", entity, eid, status, e)
