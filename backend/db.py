"""PostgreSQL JSONB store for the existing Baobab document model.

All persistence is hosted by Supabase Postgres. This small compatibility layer
keeps the existing server-side authorization and business rules while mapping
the former Mongo collection API to JSONB rows.
"""
import hashlib
import json
import os
import re
from datetime import datetime
from decimal import Decimal
from pathlib import Path
from typing import Any

import asyncpg
from dotenv import load_dotenv

load_dotenv(Path(__file__).parent / ".env")

COLLECTIONS = {
    "app_settings", "apple_states", "auth_users", "audit_log", "carriers",
    "countries", "cost_records", "customer_addresses", "delivery_zones",
    "forwarding_addresses", "login_attempts", "logistic_hubs", "notifications",
    "package_items", "package_photos", "packages", "password_reset_tokens",
    "payments", "profiles", "proxy_orders", "push_subscriptions",
    "shipment_packages", "shipments", "status_history", "support_messages",
    "tariffs", "tracking_events", "user_roles", "user_sessions",
}


def _jsonable(value: Any):
    if isinstance(value, datetime):
        return value.isoformat()
    if isinstance(value, Decimal):
        return str(value)
    if isinstance(value, dict):
        return {str(k): _jsonable(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_jsonable(v) for v in value]
    return value


def _dump(value: Any) -> str:
    return json.dumps(_jsonable(value), ensure_ascii=False, separators=(",", ":"))


def _load(value: Any) -> dict:
    if isinstance(value, str):
        value = json.loads(value)
    return _restore(value)


_ISO_DATETIME = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}")


def _restore(value: Any):
    if isinstance(value, dict):
        return {key: _restore(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_restore(item) for item in value]
    if isinstance(value, str) and _ISO_DATETIME.match(value):
        try:
            return datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            return value
    return value


def _set_path(doc: dict, key: str, value: Any):
    parts = key.split(".")
    target = doc
    for part in parts[:-1]:
        target = target.setdefault(part, {})
    target[parts[-1]] = _jsonable(value)


def _unset_path(doc: dict, key: str):
    parts = key.split(".")
    target = doc
    for part in parts[:-1]:
        target = target.get(part)
        if not isinstance(target, dict):
            return
    if isinstance(target, dict):
        target.pop(parts[-1], None)


class InsertOneResult:
    def __init__(self, inserted_id):
        self.inserted_id = inserted_id


class UpdateResult:
    def __init__(self, matched_count=0, modified_count=0, upserted_id=None):
        self.matched_count = matched_count
        self.modified_count = modified_count
        self.upserted_id = upserted_id


class DeleteResult:
    def __init__(self, deleted_count=0):
        self.deleted_count = deleted_count


class Cursor:
    def __init__(self, collection, query=None, projection=None):
        self.collection = collection
        self.query = query or {}
        self.projection = projection
        self.order = []
        self.offset = 0
        self.max_rows = None

    def sort(self, key_or_list, direction=1):
        if isinstance(key_or_list, str):
            self.order = [(key_or_list, direction)]
        else:
            self.order = list(key_or_list)
        return self

    def skip(self, amount):
        self.offset = max(0, int(amount))
        return self

    def limit(self, amount):
        self.max_rows = max(0, int(amount))
        return self

    async def to_list(self, length=None):
        limit = self.max_rows
        if length is not None:
            limit = length if limit is None else min(limit, length)
        return await self.collection._find(self.query, self.projection, self.order, limit, self.offset)

    def __aiter__(self):
        async def iterate():
            for item in await self.to_list():
                yield item
        return iterate()


class Collection:
    def __init__(self, database, name):
        if name not in COLLECTIONS:
            raise AttributeError(f"Unknown application collection: {name}")
        self.database = database
        self.name = name

    @property
    def pool(self):
        if self.database.pool is None:
            raise RuntimeError("Supabase database is not connected; call db.connect() first")
        return self.database.pool

    def _where(self, query, args):
        clauses = ["collection = $1"]
        for field, condition in (query or {}).items():
            if field == "$or":
                options = [self._where(option, args) for option in condition]
                clauses.append("(" + " OR ".join(options) + ")")
                continue
            if field == "$and":
                options = [self._where(option, args) for option in condition]
                clauses.append("(" + " AND ".join(options) + ")")
                continue
            if field == "_id":
                expression, text_expression, is_id = "id", "id", True
                path = None
            else:
                path = field.split(".")
                args.append(path)
                placeholder = f"${len(args)}::text[]"
                expression = f"(document #> {placeholder})"
                text_expression = f"(document #>> {placeholder})"
                is_id = False

            operators = condition if isinstance(condition, dict) and any(str(k).startswith("$") for k in condition) else None
            if operators is None:
                args.append(str(condition) if is_id else _dump(condition))
                p = f"${len(args)}" + ("" if is_id else "::jsonb")
                clauses.append(f"{expression} = {p}")
                continue

            for operator, value in operators.items():
                if operator == "$in":
                    if not value:
                        clauses.append("FALSE")
                        continue
                    values = []
                    for item in value:
                        args.append(str(item) if is_id else _dump(item))
                        values.append(f"${len(args)}" + ("" if is_id else "::jsonb"))
                    clauses.append("(" + " OR ".join(f"{expression} = {p}" for p in values) + ")")
                elif operator in ("$gt", "$gte", "$lt", "$lte"):
                    # asyncpg binds native datetime values for timestamptz; passing
                    # an ISO string here raises DataError before PostgreSQL casts it.
                    args.append(_restore(_jsonable(value)))
                    cmp = {"$gt": ">", "$gte": ">=", "$lt": "<", "$lte": "<="}[operator]
                    clauses.append(f"({text_expression})::timestamptz {cmp} ${len(args)}::timestamptz")
                elif operator == "$ne":
                    args.append(str(value) if is_id else _dump(value))
                    p = f"${len(args)}" + ("" if is_id else "::jsonb")
                    clauses.append(f"({expression} IS NULL OR {expression} <> {p})")
                elif operator == "$exists":
                    clauses.append(f"{expression} IS {'NOT ' if value else ''}NULL")
                else:
                    raise ValueError(f"Unsupported filter operator: {operator}")
        return " AND ".join(clauses)

    def _project(self, doc, projection):
        if not projection:
            return doc
        included = [key for key, value in projection.items() if value]
        if included:
            result = {key: doc[key] for key in included if key in doc}
            if projection.get("_id", 1) and "_id" in doc:
                result["_id"] = doc["_id"]
            return result
        result = dict(doc)
        for key, value in projection.items():
            if not value:
                result.pop(key, None)
        return result

    def _decode(self, row, projection=None):
        doc = _load(row["document"])
        doc["_id"] = row["id"]
        return self._project(doc, projection)

    async def _find(self, query, projection, order, limit, offset=0):
        args = [self.name]
        where = self._where(query, args)
        order_sql = ""
        if order:
            parts = []
            for field, direction in order:
                if field == "_id":
                    parts.append(f"id {'DESC' if direction < 0 else 'ASC'}")
                else:
                    args.append(field.split("."))
                    expression = f"(document #>> ${len(args)}::text[])"
                    if field.endswith("_at") or field == "valid_from":
                        expression = f"({expression})::timestamptz"
                    parts.append(f"{expression} {'DESC' if direction < 0 else 'ASC'} NULLS LAST")
            order_sql = " ORDER BY " + ", ".join(parts)
        limit_sql = ""
        if limit is not None:
            args.append(max(0, int(limit)))
            limit_sql = f" LIMIT ${len(args)}"
        if offset:
            args.append(max(0, int(offset)))
            limit_sql += f" OFFSET ${len(args)}"
        rows = await self.pool.fetch(f"SELECT id, document FROM public.app_documents WHERE {where}{order_sql}{limit_sql}", *args)
        return [self._decode(row, projection) for row in rows]

    async def find_one(self, query=None, projection=None, sort=None):
        order = []
        if sort:
            order = [sort] if isinstance(sort, tuple) else list(sort)
        rows = await self._find(query or {}, projection, order, 1)
        return rows[0] if rows else None

    def find(self, query=None, projection=None):
        return Cursor(self, query, projection)

    async def insert_one(self, doc):
        from core import new_id
        item = dict(doc)
        item.setdefault("_id", new_id())
        identifier = str(item["_id"])
        item["_id"] = identifier
        await self.pool.execute(
            "INSERT INTO public.app_documents(collection, id, document) VALUES($1, $2, $3::jsonb)",
            self.name, identifier, _dump(item),
        )
        return InsertOneResult(identifier)

    async def update_one(self, query, update, upsert=False):
        async with self.pool.acquire() as connection:
            async with connection.transaction():
                if upsert:
                    lock_key = f"{self.name}:{_dump(query or {})}"
                    await connection.execute("SELECT pg_advisory_xact_lock(hashtext($1))", lock_key)
                args = [self.name]
                where = self._where(query, args)
                row = await connection.fetchrow(
                    f"SELECT id, document FROM public.app_documents WHERE {where} LIMIT 1 FOR UPDATE", *args
                )
                if row:
                    before = _load(row["document"])
                    item = dict(before)
                    for key, value in update.get("$set", {}).items():
                        _set_path(item, key, value)
                    for key in update.get("$unset", {}):
                        _unset_path(item, key)
                    for key, amount in update.get("$inc", {}).items():
                        item[key] = (item.get(key) or 0) + amount
                    changed = _dump(item) != _dump(before)
                    if changed:
                        await connection.execute(
                            "UPDATE public.app_documents SET document=$1::jsonb, updated_at=now() WHERE collection=$2 AND id=$3",
                            _dump(item), self.name, row["id"],
                        )
                    return UpdateResult(1, int(changed))
                if not upsert:
                    return UpdateResult()
                from core import new_id
                item = {key: value for key, value in (query or {}).items() if not key.startswith("$") and not (isinstance(value, dict) and any(str(k).startswith("$") for k in value))}
                for key, value in update.get("$setOnInsert", {}).items():
                    _set_path(item, key, value)
                for key, value in update.get("$set", {}).items():
                    _set_path(item, key, value)
                identifier = str(item.get("_id") or new_id())
                item["_id"] = identifier
                await connection.execute(
                    "INSERT INTO public.app_documents(collection, id, document) VALUES($1, $2, $3::jsonb)",
                    self.name, identifier, _dump(item),
                )
                return UpdateResult(0, 0, identifier)

    async def delete_one(self, query):
        args = [self.name]
        where = self._where(query, args)
        row = await self.pool.fetchrow(f"DELETE FROM public.app_documents WHERE ctid = (SELECT ctid FROM public.app_documents WHERE {where} LIMIT 1) RETURNING id", *args)
        return DeleteResult(1 if row else 0)

    async def find_one_and_delete(self, query):
        async with self.pool.acquire() as connection:
            async with connection.transaction():
                args = [self.name]
                where = self._where(query, args)
                row = await connection.fetchrow(f"SELECT id, document FROM public.app_documents WHERE {where} LIMIT 1 FOR UPDATE", *args)
                if not row:
                    return None
                await connection.execute("DELETE FROM public.app_documents WHERE collection=$1 AND id=$2", self.name, row["id"])
                return self._decode(row)

    async def count_documents(self, query=None):
        args = [self.name]
        where = self._where(query or {}, args)
        return await self.pool.fetchval(f"SELECT count(*) FROM public.app_documents WHERE {where}", *args)

    async def create_index(self, keys, unique=False, expireAfterSeconds=None, **_options):
        fields = [keys] if isinstance(keys, str) else [item[0] for item in keys]
        safe_fields = [field for field in fields if re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", field)]
        if not safe_fields:
            return None
        digest = hashlib.sha1((self.name + ":" + ":".join(safe_fields)).encode()).hexdigest()[:14]
        index_name = f"app_docs_{digest}"
        expressions = ", ".join(f"(document #>> '{{{field}}}')" for field in safe_fields)
        uq = "UNIQUE " if unique else ""
        presence = " AND ".join(f"document ? '{field}'" for field in safe_fields)
        await self.pool.execute(
            f"CREATE {uq}INDEX IF NOT EXISTS {index_name} ON public.app_documents (collection, {expressions}) WHERE collection='{self.name}' AND {presence}"
        )
        if expireAfterSeconds == 0 and "expires_at" in safe_fields:
            await self.pool.execute(
                "DELETE FROM public.app_documents WHERE collection=$1 AND (document->>'expires_at')::timestamptz < now()",
                self.name,
            )
        return index_name


class Database:
    def __init__(self):
        self.pool = None

    def __getattr__(self, name):
        if name in COLLECTIONS:
            return Collection(self, name)
        raise AttributeError(name)

    def __getitem__(self, name):
        return Collection(self, name)

    async def connect(self):
        if self.pool:
            return
        dsn = os.environ.get("SUPABASE_DB_URL") or os.environ.get("DATABASE_URL")
        if not dsn:
            raise RuntimeError("SUPABASE_DB_URL is required. Copy the PostgreSQL connection string from your Supabase project's Connect dialog.")
        pool_size = max(1, int(os.environ.get("SUPABASE_POOL_SIZE", "1")))
        self.pool = await asyncpg.create_pool(
            dsn=dsn, min_size=1, max_size=pool_size, ssl="require", statement_cache_size=0,
        )
        exists = await self.pool.fetchval("SELECT to_regclass('public.app_documents') IS NOT NULL")
        if not exists:
            await self.close()
            raise RuntimeError("Supabase schema is missing. Apply supabase/migrations/20261206000000_postgres_jsonb_store.sql first.")

    async def close(self):
        if self.pool:
            await self.pool.close()
            self.pool = None


db = Database()
