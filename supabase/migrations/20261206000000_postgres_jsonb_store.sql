-- Supabase Postgres persistence for Baobab Transit.
-- The backend owns authorization and stores each existing entity collection as
-- a JSONB document while application routes are migrated without changing
-- their business rules.
create table if not exists public.app_documents (
  collection text not null check (collection in (
    'app_settings', 'apple_states', 'auth_users', 'audit_log', 'carriers',
    'countries', 'cost_records', 'customer_addresses', 'delivery_zones',
    'forwarding_addresses', 'login_attempts', 'logistic_hubs', 'notifications',
    'package_items', 'package_photos', 'packages', 'password_reset_tokens',
    'payments', 'profiles', 'proxy_orders', 'push_subscriptions',
    'shipment_packages', 'shipments', 'status_history', 'support_messages',
    'tariffs', 'tracking_events', 'user_roles', 'user_sessions'
  )),
  id text not null,
  document jsonb not null check (jsonb_typeof(document) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (collection, id),
  check (document ? '_id'),
  check (document->>'_id' = id)
);

create index if not exists app_documents_collection_idx
  on public.app_documents (collection);
create index if not exists app_documents_document_gin_idx
  on public.app_documents using gin (document jsonb_path_ops);

-- Browser roles never access this persistence table. FastAPI connects with its
-- private PostgreSQL connection string and applies the existing role checks.
alter table public.app_documents enable row level security;
revoke all on table public.app_documents from public, anon, authenticated;

