-- Author:      Wajid Ali Saleem Chaudhry
-- Description: Players may edit their notes; updated_at records the
--              last edit (null until then). Delete needs no change.

alter table session_notes
  add column updated_at timestamptz,
  add constraint session_notes_updated_after_created
    check (updated_at >= created_at);
