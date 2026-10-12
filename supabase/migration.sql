-- VShop storage: one private key/value table, reachable only through two functions
-- that require the app secret. The publishable (anon) key alone can read/write nothing.
--
-- After running this, register the app secret (hash only is stored):
--   insert into private.vshop_config (secret_sha256)
--   values (encode(sha256(convert_to('<VSHOP_DB_SECRET>', 'UTF8')), 'hex'));

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table if not exists private.vshop_kv (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists private.vshop_config (
  id int primary key default 1 check (id = 1),
  secret_sha256 text not null
);

create or replace function private.vshop_check(p_secret text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_secret is null or not exists (
    select 1 from private.vshop_config
    where secret_sha256 = encode(sha256(convert_to(p_secret, 'UTF8')), 'hex')
  ) then
    raise exception 'unauthorized' using errcode = '42501';
  end if;
end $$;

create or replace function public.vshop_get(p_secret text, p_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform private.vshop_check(p_secret);
  return (select value from private.vshop_kv where key = p_key);
end $$;

create or replace function public.vshop_put(p_secret text, p_key text, p_value jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.vshop_check(p_secret);
  insert into private.vshop_kv (key, value, updated_at) values (p_key, p_value, now())
  on conflict (key) do update set value = excluded.value, updated_at = now();
end $$;

revoke all on function private.vshop_check(text) from public, anon, authenticated;
revoke all on function public.vshop_get(text, text) from public;
revoke all on function public.vshop_put(text, text, jsonb) from public;
grant execute on function public.vshop_get(text, text) to anon;
grant execute on function public.vshop_put(text, text, jsonb) to anon;
