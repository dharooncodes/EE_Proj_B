-- Author:      Wajid Ali Saleem Chaudhry
-- Description: Profile extras — optional pronouns shown next to the
--              name, and a small profile picture per user, stored here
--              and served only through the API.

-- --- Pronouns ---

alter table users
  -- Free text so players can write their own; null = not shown
  add column pronouns text
    check (length(btrim(pronouns)) between 1 and 20);

grant update (pronouns) on users to app_api;

-- --- Profile pictures ---

-- One picture per user, already shrunk to 256x256 by the browser. The
-- API checks the real file type from its first bytes (never trusting
-- the declared one) and serves it with that type, so no SVG or HTML
-- can get in. Deleted with the account (S21).
create table user_avatars (
  user_id uuid primary key references users (id) on delete cascade,
  content_type text not null
    check (content_type in ('image/png', 'image/jpeg', 'image/webp')),
  -- Matches the API's 96 KB limit
  data bytea not null check (octet_length(data) between 1 and 98304),
  updated_at timestamptz not null default now()
);

-- --- Security (S9) ---

alter table user_avatars enable row level security;

grant select, insert, update, delete on user_avatars to app_api;

create policy api_read on user_avatars
  for select to app_api using (true);
create policy api_insert on user_avatars
  for insert to app_api with check (true);
create policy api_update on user_avatars
  for update to app_api using (true) with check (true);
create policy api_delete on user_avatars
  for delete to app_api using (true);
