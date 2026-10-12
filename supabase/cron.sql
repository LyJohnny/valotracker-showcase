-- The push at the daily shop reset (00:00 UTC, 8 PM ET in summer). Vercel's free plan runs its own
-- cron anywhere within the scheduled hour (pushes arrived 6–90 minutes late), so pg_cron calls the
-- app's shop-only endpoint on the minute. 00:01 leaves Riot a moment to rotate; 00:10 catches a
-- shop that hadn't yet. The endpoint sends one push per rotation however often it's called.
--
-- Auth: a random token generated here and kept in Vault; the app stores only its SHA-256
-- (cron-token.json in vshop_kv) and checks the bearer against it. Nobody has to copy a secret.
-- Re-running this file rotates the token.

create extension if not exists pg_cron;
create extension if not exists pg_net;

do $$
declare
  token text := encode(extensions.gen_random_bytes(32), 'hex');
  existing uuid := (select id from vault.secrets where name = 'vshop_cron_token');
begin
  if existing is null then
    perform vault.create_secret(token, 'vshop_cron_token', 'Bearer token pg_cron sends to /api/cron/shop');
  else
    perform vault.update_secret(existing, token);
  end if;
  insert into private.vshop_kv (key, value, updated_at)
  values ('cron-token.json', jsonb_build_object('sha256', encode(extensions.digest(token, 'sha256'), 'hex')), now())
  on conflict (key) do update set value = excluded.value, updated_at = now();
end $$;

create or replace function private.vshop_shop_cron() returns bigint
language sql security definer set search_path = '' as $$
  select net.http_get(
    url := 'https://YOUR-APP.vercel.app/api/cron/shop',
    headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'vshop_cron_token')),
    timeout_milliseconds := 60000
  );
$$;
revoke all on function private.vshop_shop_cron() from public, anon, authenticated;

select cron.schedule('vshop-shop-reset', '1 0 * * *', 'select private.vshop_shop_cron()');
select cron.schedule('vshop-shop-reset-retry', '10 0 * * *', 'select private.vshop_shop_cron()');
