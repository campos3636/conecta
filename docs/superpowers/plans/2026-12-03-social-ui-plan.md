# Campos Calls social UI Implementation Plan

> **For agentic workers:** Use executing-plans inline. User explicitly requested implementation now and an economical combined verification rather than repeated full suites.

**Goal:** Visible login page, separate centered settings/friends windows, selectable backgrounds, and friend-only call requests/invitations that any admitted participant may approve/send.
**Architecture:** Existing static JS and Supabase. CSS/SVG backgrounds, dedicated login.html using existing account service. Add private expiring presence/invitation/ticket tables and owner-validated RPCs. Existing PeerJS/media transport unchanged.
**Spec:** User requests of 2026-12-03: any participant may invite/approve friends; implement immediately for testing.

## Constraints and review focus
- Preserve guest/link joining, 10-person host admission and unchanged media links.
- Accepted friends only see call status, never room code before authorization.
- Backend membership is host-admitted, not a client boolean; invitations expire, membership heartbeats expire.
- Host consumes identity-bound social ticket against actual conn.peer; old session callbacks and account-switch responses are ignored.
- No external assets, paid services or credentials added. New migration is additive; never rerun initial migrations on production.

### Task 1: Navigation and appearance
- [ ] Test visible login link/page, independent centered settings/friends, keyboard close, background previews.
- [ ] Reuse account forms on login page and existing profile settings; background selection saved separately per guest/account.
- [ ] CSS-only local background choices: gamer, plain, aurora, grid, stars, landscape.

### Task 2: Private social calls
- [ ] Add integration assertions: outsiders cannot see status/code, nonmember cannot invite, participant can invite own friend, request approval and actual-peer ticket consumption, expired/used tickets fail.
- [ ] Add migration 202612030001_social_calls.sql; private presence/rooms/actions/tickets with bounded TTL and request limits; background preferences owner-only.
- [ ] social-calls.js heartbeat/inbox and friend actions, host admission synchronization and ticket join on existing data connection.

### Task 3: Verify and publish
- [ ] Run focused UI and isolated backend tests; one combined regression pass, inspect relevant failures only.
- [ ] Apply only new migration to authorized Campos Calls project; publish explicit changed files with expected remote-head/force:false.
- [ ] Verify deployed assets; explain any remaining real two-user manual smoke.
