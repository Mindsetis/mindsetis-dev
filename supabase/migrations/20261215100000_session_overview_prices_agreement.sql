-- =============================================================================
-- Free 1:1 sessions — booking overview, display prices, session agreement
-- (client call 10.12.2026, docs/call-2026-12-10-plan.md items 1-4)
-- =============================================================================
--   1. session_settings.description      — what the Mindsetter's sessions are about; the first
--                                          booking step shows it.
--   2. session_settings.duration_prices  — one price per enabled duration, for DISPLAY ONLY while
--                                          paid sessions are closed (lib/config/payments.ts). No
--                                          money moves: session_type stays 'free'.
--   3. sessions.agreement_accepted_at /
--      sessions.agreement_version        — proof that the booker agreed to the Session Agreement
--                                          before sending the request. Written by the server only
--                                          (service role), like the rest of the row.
--
-- Both new session_settings columns follow the table's existing visibility: readable wherever the
-- Mindsetter's page is public (session_settings_read_public), writable by the owner. RLS unchanged.
--
-- Additive and safe with existing rows and with the code that is already deployed: every new
-- column is nullable or has a default, and nothing existing is altered.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. session_settings.description
-- -----------------------------------------------------------------------------
alter table session_settings
  add column if not exists description text;

alter table session_settings drop constraint if exists session_settings_description_check;
alter table session_settings
  add constraint session_settings_description_check
  check (description is null or char_length(description) <= 1000);

comment on column session_settings.description is
  'What the Mindsetter''s 1:1 sessions are about and what the booker gets — plain text with line breaks, shown on the first booking step. Public like the rest of the row. The form allows fewer characters (MAX_SESSION_DESCRIPTION_LENGTH, lib/validation/mindsetter.ts).';

-- -----------------------------------------------------------------------------
-- 2. session_settings.duration_prices
-- -----------------------------------------------------------------------------
alter table session_settings
  add column if not exists duration_prices jsonb not null default '{}'::jsonb;

-- Keys: the four offered durations. Values: whole cents, $1 .. $10,000. `strict` keeps jsonpath
-- from unwrapping arrays, so {"30":[5000]} is refused too; a value of any other type fails the
-- first comparison.
alter table session_settings drop constraint if exists session_settings_duration_prices_check;
alter table session_settings
  add constraint session_settings_duration_prices_check
  check (
    jsonb_typeof(duration_prices) = 'object'
    and duration_prices - array['30', '45', '60', '90'] = '{}'::jsonb
    and not jsonb_path_exists(
      duration_prices,
      'strict $.* ? (@.type() != "number" || @ < 100 || @ > 1000000 || @.floor() != @)'
    )
  );

comment on column session_settings.duration_prices is
  'Price per session length in USD cents, e.g. {"30":5000,"60":9000}; keys are a subset of durations, a missing key means no price set. DISPLAY ONLY while paid sessions are closed (PAID_SESSIONS_ENABLED, lib/config/payments.ts): members see the usual price next to "Free now", nothing is charged. Separate from price_cents (the single price of the future paid setup).';

-- -----------------------------------------------------------------------------
-- 3. sessions — agreement acceptance
-- -----------------------------------------------------------------------------
alter table sessions
  add column if not exists agreement_accepted_at timestamptz,
  add column if not exists agreement_version     text;

alter table sessions drop constraint if exists sessions_agreement_check;
alter table sessions
  add constraint sessions_agreement_check
  check (
    (agreement_accepted_at is null) = (agreement_version is null)
    and (agreement_version is null or char_length(agreement_version) <= 20)
  );

comment on column sessions.agreement_accepted_at is
  'When the booker agreed to the Session Agreement (/session-agreement) while sending the request. Null for requests sent before 15.12.2026.';
comment on column sessions.agreement_version is
  'Version of the Session Agreement the booker agreed to (SESSION_AGREEMENT_VERSION, lib/sessions/rules.ts).';
