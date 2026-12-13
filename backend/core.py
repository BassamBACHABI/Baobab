import re
import secrets
from decimal import Decimal, ROUND_HALF_UP
from datetime import datetime, timezone
from fastapi import HTTPException


def now_utc():
    return datetime.now(timezone.utc)


def to_money(value):
    """Convertit un montant en décimal exact, conservé en chaîne dans JSONB."""
    if value is None:
        return None
    return Decimal(str(value)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def to_decimal(value):
    """Convertit une valeur décimale en Decimal pour des calculs exacts."""
    if value is None:
        return None
    if isinstance(value, Decimal):
        return value
    return Decimal(str(value))


def to_num(value):
    """Stocke un nombre à précision libre (ex: taux 655.957) en décimal exact."""
    if value is None:
        return None
    return Decimal(str(value))


def new_id():
    """Génère un identifiant 24 hexadécimal compatible avec les URLs existantes."""
    return secrets.token_hex(12)


def oid(value):
    value = str(value)
    if not re.fullmatch(r"[0-9a-fA-F]{24}", value):
        raise HTTPException(status_code=400, detail="Identifiant invalide")
    return value.lower()


def serialize(doc):
    """Sérialise récursivement pour l'API : _id->id, Decimal->str, dates ISO."""
    if isinstance(doc, list):
        return [serialize(x) for x in doc]
    if isinstance(doc, dict):
        out = {}
        for k, v in doc.items():
            out["id" if k == "_id" else k] = serialize(v)
        return out
    if isinstance(doc, Decimal):
        return str(doc)
    if isinstance(doc, datetime):
        if doc.tzinfo is None:
            doc = doc.replace(tzinfo=timezone.utc)
        return doc.astimezone(timezone.utc).isoformat()
    return doc
