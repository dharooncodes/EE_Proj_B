-- Author:      Wajid Ali Saleem Chaudhry
-- Description: Per-account display settings — the moving ECG line
--              behind the page and the font set — so they follow the
--              player to any device.

-- --- Settings columns ---

alter table users
  -- The heartbeat line drifting behind every page
  add column ecg_enabled boolean not null default true,
  -- Heading + body font set; the client maps each id to its fonts
  add column font text not null default 'classic'
    check (font in ('classic', 'modern', 'readable', 'lexend'));

-- --- Security (S9) ---

-- The API may change these two columns as well as the earlier ones
grant update (ecg_enabled, font) on users to app_api;
