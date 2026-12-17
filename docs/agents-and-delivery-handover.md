# District agents and delivery handover (migration 014)

## District agents: invited by phone number

An admin creates a district agent at `/admin/agents` with the agent's name, Bangladeshi
mobile number and district. **No Firebase account is created by the server.**

1. The server checks the details: the number is normalised to `+8801XXXXXXXXX`. It refuses a
   number that already belongs to any account, and a district that already has an *active* agent.
   It then writes the `users` row (role `agent`) and the `district_agents` row, both with
   `firebase_uid` empty. One transaction does both, so there is no partial record and no orphaned
   Firebase user.
2. The agent opens Biponi and signs in with that number and the SMS code. Firebase sends and
   checks the code, so phone verification is unchanged.
3. On that first verified sign-in, the server finds the waiting agent by the verified phone
   number and stores the Firebase UID on both rows. From then on the agent is an ordinary
   signed-in agent. Until then the admin pages show "Waiting for first sign-in".

Lifecycle:

- **Pause or resume.** Pausing blocks every agent action at once. Resuming is refused while
  another agent is active in that district.
- **Move.** An agent can be moved to another district. An active agent can only be moved to a
  district without one.
- **Replace.** Pause the current agent, then create the new one. The old row stays as history.

Every change asks for a reason and is written to the audit trail.

The database allows one active agent per district (partial unique index
`ux_district_agents_active_district`), so a paused agent no longer blocks a replacement.

### Firebase credentials

With migration 014 applied, creating agents needs **no** Firebase service-account credentials.
The server only verifies sign-in tokens, which needs `FIREBASE_PROJECT_ID` alone.

On a database *before* 014, the old path is still used. It calls the Firebase Admin API and
therefore needs one of these in the backend environment:

- `FIREBASE_CREDENTIALS_PATH`: the path to a service-account JSON file, kept outside the repo;
- `FIREBASE_CREDENTIALS_JSON`: the JSON itself.

Without them, the admin sees the "Firebase could not set up the agent's phone sign-in"
message, which now names both settings and migration 014.

## Delivery: proof of handover

The driver reports the delivery in order. Each step is shown as the driver's next button:

| Step | Who | Effect |
|---|---|---|
| Start delivery | driver | job `assigned` → `in_progress` |
| Arrived at pickup (10%) | driver | |
| Harvest picked up (25%) | driver | order → `in_transit` |
| Heading to buyer (50%) | driver | |
| Arrived at destination (75%) | driver | |
| Delivered (100%) | driver | job `completed`, order `delivered`, payment released |

**Delivered** now needs proof that the buyer has the goods, which is one of the following:

- the buyer's 6-digit **handover code**. It is made when the driver is assigned and sent to the
  buyer only. The driver types it in. After 5 wrong codes it locks, and the buyer and admins
  are told.
- the buyer pressing **"I received the harvest"** in the app, which is possible from pickup (25%).
- **cash on delivery** already collected with the buyer's COD code, which is the existing proof.

Other paths:

- **The driver releases a delivery.** Before it starts, no reason is needed. After it starts,
  the driver can release it only before pickup, must give a reason, and is refused if COD cash
  was collected. The order goes back to `confirmed`, and the buyer can book another driver.
- **Support stops a delivery.** On `/admin/orders`, an order with an assigned driver can be
  stopped with a reason, for example a breakdown or an unreachable buyer. The order goes back
  to `confirmed`. This is refused if COD cash was collected. It is audited as `delivery.fail`,
  and the buyer, farmer and driver are notified.

Without migration 014, the old behaviour applies: no handover code is needed.

## Applying migration 014

The files are in `backend/migrations/`:

- `014_agent_invites_and_delivery_handover.sql`
- `014_agent_invites_and_delivery_handover_rollback.sql`
- `014_preflight_checks.sql`

The migration is idempotent. It runs in one transaction with lock and statement timeouts. It
backfills handover codes for jobs that are already assigned or in progress.

For a local database such as `biponi_dev`:

1. Stop the backend.
2. Back up the database with `pg_dump`, and test that the backup restores.
3. Run `014_preflight_checks.sql`. Every check must pass, in particular *no district with two
   active agents*.
4. Apply `014_agent_invites_and_delivery_handover.sql`.
5. Start the backend. The startup schema check stops naming `delivery_handovers` as missing.

The rollback refuses to run while any agent is still waiting for their first sign-in, or while
a district has more than one agent row, because the 013 schema cannot hold them.

Status on 17 Dec 2026: the migration is tested on a disposable PostgreSQL database (apply twice,
backfill, constraints, rollback and re-apply). It has **not** been applied to `biponi_dev` or
to any shared or production database.
