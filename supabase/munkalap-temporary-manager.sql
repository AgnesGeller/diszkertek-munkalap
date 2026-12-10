-- A Munkalap vezetői hozzáférésének lejárati ellenőrzése.
-- Más sémát és más alkalmazás adatait nem módosítja.

begin;

alter table munkalap.profiles
  add column if not exists access_expires_at timestamptz;

comment on column munkalap.profiles.access_expires_at is
  'A MUNKALAP-hozzáférés lejárata. NULL esetén nincs időbeli korlátozás.';

create or replace function munkalap_private.is_manager()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from munkalap.profiles
    where id = (select auth.uid())
      and role = 'manager'
      and (access_expires_at is null or access_expires_at > now())
  )
$$;

commit;
