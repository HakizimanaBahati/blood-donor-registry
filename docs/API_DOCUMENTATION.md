# REST API documentation

Base URL (local): `http://localhost:8000`

Every protected endpoint requires:

```
Authorization: Bearer <Supabase access token>
```

The token's signature, algorithm (`HS256` / `RS256` / `ES256`), issuer, audience and
expiry are verified by Django. The application role is read from `public.profiles`
using the verified `sub` claim — role claims inside the token are ignored.

## Service endpoints

These two anonymous endpoints do not read the database or return user data.

| Method | Endpoint | Response |
|---|---|---|
| GET | `/` | `{"name":"Blood Donor Registry API","status":"ok","version":"1.0"}` |
| GET | `/health` or `/health/` | `{"status":"ok"}` |

`/health` is the Render health-check path; `/health/` is also accepted. Neither is a
database readiness probe.

## Error envelope

All errors use the same shape:

```json
{
  "error": {
    "code": "validation_error",
    "message": "The request contains invalid data.",
    "details": { "blood_type": ["Invalid blood type. ..."] }
  }
}
```

| Code | HTTP status | Meaning |
|---|---|---|
| `authentication_failed` | 401 | Token missing, malformed, expired or wrongly signed |
| `permission_denied` | 403 | Authenticated but wrong role / wrong hospital |
| `not_found` | 404 | Record does not exist or is not visible to this user |
| `validation_error` / `bad_request` | 400 | Invalid input or business-rule violation |
| `registration_unavailable` | 503 | Auth/profile provider temporarily unavailable; safe to retry |
| `internal_error` | 500 | Unexpected error — details are never exposed |
| `account_pending_approval` | 403 | Registration not yet reviewed |
| `account_not_activated` | 403 | Approved but not active |
| `account_rejected` | 403 | Registration declined |
| `account_suspended` | 403 | Account suspended |
| `role_not_assigned` | 403 | Profile has no assigned role |

## Authentication

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/api/auth/register/` | Public registration; returns 202 and a `pending` status |
| GET | `/api/auth/me/` | Return the resolved profile (`id`, `full_name`, `role`, `status`, `hospital_id`) |
| POST | `/api/auth/logout/` | Explain that sign-out happens in the Supabase client |

Login itself uses Supabase Auth directly from the browser (`signInWithPassword`),
so passwords never reach Django. Registration is anonymous and rate-limited; it creates an Auth
user server-side through the Supabase Admin REST API, then a `pending` profile with no role. The
same generic 202 response is used for a duplicate email to avoid account enumeration. Provider or
profile failure returns 503 with `registration_unavailable`, never a false success. If Auth user
cleanup fails, a credential-free reconciliation row is recorded for an operator.

Privileged SQL functions used by these endpoints are not Supabase RPC endpoints for browsers.
Django executes them as the trusted `bdr_api` login role after temporarily restoring that role from
the request's `authenticated` RLS context. Full grants, validation SQL and at-least-once outbox
semantics are documented in [`REGISTRATION_WORKFLOW.md`](REGISTRATION_WORKFLOW.md).

### Account lifecycle (admin only)

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/admin/users/` | Paginated list; `search`, `status`, `role` filters |
| GET | `/api/admin/users/pending/` | Pending registrations |
| GET | `/api/admin/users/{id}/` | Account detail |
| POST | `/api/admin/users/create/` | Create an Auth user invitation and a role-assigned profile |
| POST | `/api/admin/users/{id}/{action}/` | `approve`, `assign-role`, `activate`, `reject`, `suspend`, `reactivate` |
| POST | `/api/admin/users/{id}/resend-notification/` | Requeue the appropriate status email |

Role and status are always resolved from `public.profiles`. A token for a non-usable account is
authenticated but denied with one of the account-status codes above. Full payloads and deployment
prerequisites are in [`REGISTRATION_WORKFLOW.md`](REGISTRATION_WORKFLOW.md).

## Donors

| Method | Endpoint | Access | Purpose |
|---|---|---|---|
| GET | `/api/donors/` | admin, hospital | List with filters, sorting, pagination |
| POST | `/api/donors/` | **admin only** | Create a donor |
| GET | `/api/donors/{id}/` | admin, hospital | Donor detail with eligibility |
| PATCH | `/api/donors/{id}/` | **admin only** | Update a donor |
| DELETE | `/api/donors/{id}/` | **admin only** | Delete a donor |

### Query parameters

| Parameter | Example | Notes |
|---|---|---|
| `blood_type` | `?blood_type=O%2B` | One of the 8 allowed types; invalid → 400 |
| `eligible` | `?eligible=true` | `true`, `false`, `1`, `0` |
| `search` | `?search=carter` | Name for hospitals; name or phone for admins |
| `ordering` | `?ordering=-name` | `name`, `blood_type`, `last_donation`, `created_at`, `eligibility` |
| `page`, `page_size` | `?page=1&page_size=10` | Max `page_size` = 100 |

Response envelope: `{ "count": 12, "next": "...", "previous": null, "results": [...] }`

### Donor representation

```json
{
  "id": "a0000006-0000-4000-8000-000000000006",
  "name": "[TEST] Frank Osei",
  "blood_type": "AB-",
  "phone": null,
  "last_donation": "2026-11-08",
  "eligible": false,
  "has_donation_history": true,
  "days_since_last_donation": 10,
  "days_until_eligible": 80,
  "eligibility_message": "This donor is not eligible yet. Please wait 80 more days.",
  "eligibility_badge": "ineligible",
  "created_at": "...",
  "updated_at": "..."
}
```

`phone` is `null` for hospital users when the donor is ineligible; admins always see it.
`eligibility_badge` is one of `eligible`, `ineligible`, `no_history`. The browser must
display these server values verbatim.

## Blood requests

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/requests/` | Admin sees all; hospital sees only its own |
| POST | `/api/requests/` | Create (hospital is assigned automatically) |
| GET | `/api/requests/{id}/` | Detail (404 if another hospital's request) |
| PATCH | `/api/requests/{id}/` | Update units/status/notes |
| DELETE | `/api/requests/{id}/` | Delete |

Write fields: `blood_type`, `units` (1–10000), `status`, `notes`, optional `hospital_id`
(admin only), optional `donor_id`.

If `donor_id` refers to an ineligible donor, Django returns **400**:

```json
{
  "error": {
    "code": "ineligible_donor",
    "message": "This donor is not eligible to donate yet.",
    "details": {
      "message": "This donor is not eligible to donate yet. Please wait 80 more days.",
      "days_until_eligible": "80",
      "eligibility_badge": "ineligible",
      "donor_id": "a0000006-0000-4000-8000-000000000006"
    }
  }
}
```

## Hospitals

| Method | Endpoint | Access |
|---|---|---|
| GET, POST | `/api/hospitals/` | admin only |
| GET | `/api/hospitals/{id}/` | admin (any) or hospital (own only) |
| PATCH | `/api/hospitals/{id}/` | admin only |

## Analytics

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/analytics/donors-per-blood-type/` | Counts for all 8 types, derived from PostgreSQL |
| GET | `/api/analytics/summary/` | Dashboard counts + recent visible requests |
| GET | `/api/analytics/assistant/` | Whether the aggregate assistant is configured |
| POST | `/api/analytics/assistant/` | Ask a question about portal workflows or aggregate metrics |

Example response for the first endpoint:

```json
{
  "A+": 2, "A-": 1, "B+": 2, "B-": 1,
  "AB+": 1, "AB-": 1, "O+": 2, "O-": 2
}
```

The assistant is authenticated and rate-limited (default `10/minute`). Its POST body is
`{"message":"Summarize the aggregate donor counts."}` with a maximum message length of 500
characters. The response is `{"reply":"..."}`. It sends the question and aggregate counts
to the configured Gemini API; the backend does not send donor rows or chat history.
Groups with fewer than five records are suppressed, and a hospital account receives only
its own request aggregates. Known donor/hospital names, email addresses, and phone numbers
are rejected before the provider call. Do not include personal, account, sensitive, or
medical information. The assistant is disabled unless `GEMINI_API_KEY` and an explicit
service tier acknowledgement are configured: `GEMINI_FREE_TIER_ENABLED=true` for a
consented free-tier project, or `GEMINI_PAID_SERVICE=true` for a paid-tier project. The
status response includes `service_tier` (`free`, `paid`, or `null`) so the client can show
the corresponding data-use notice. Free-tier content may be used by Google to improve its
products and may be human-reviewed; Google requires paid service for API clients offered
to users in the EEA, Switzerland, or UK. It is not a clinical or eligibility decision
service.

## Eligibility rule

`last_donation IS NULL` → eligible (`no_history`, preliminary screening only).
Otherwise `(server_date - last_donation).days >= 90` → eligible. 89 days → ineligible,
90 days → eligible. This is an application screening rule, not a clinical assessment.
