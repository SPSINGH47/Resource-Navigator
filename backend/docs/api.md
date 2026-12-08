# API reference

Base URL (local): `http://localhost:3000`. All responses are JSON.

Errors always use this shape:

```json
{
  "error": {
    "code": "INVALID_QUERY",
    "message": "Please describe what you need help with."
  }
}
```

| Code                      | Status | When                                                             |
| ------------------------- | ------ | ---------------------------------------------------------------- |
| `INVALID_QUERY`           | 400    | Query missing, empty, over 500 chars, or has control chars       |
| `INVALID_CITY`            | 400    | City is not one of the cities in the database                    |
| `INVALID_BODY`            | 400    | Body is not valid JSON or is over 10 KB                          |
| `INVALID_RESOURCE_IDS`    | 400    | `resource_ids` missing, empty, over 20, or not positive integers |
| `DIRECT_ACCESS_FORBIDDEN` | 403    | `/api` request without the proxy secret (production)             |
| `SEARCH_PAUSED`           | 429    | Paused for 30 minutes after repeated unrelated searches          |
| `INVALID_FILTER`          | 400    | `city` or `type` filter repeated or over 100 characters          |
| `INVALID_ID`              | 400    | Resource id is not a positive integer                            |
| `NOT_FOUND`               | 404    | Unknown route, or resource missing / not verified                |
| `RATE_LIMITED`            | 429    | More than 30 searches per minute from one client                 |
| `SERVICE_UNAVAILABLE`     | 503    | Database or other internal failure (no details exposed)          |

## POST /api/search

Plain-language search over verified resources (FR1, FR2, FR6, FR9). Returns the cards as soon as
the database answers; the AI summary is a second request (`POST /api/search/summary`).

Request:

```json
{ "query": "I can't pay rent and I'm running low on food", "city": "Surrey" }
```

- `query` (string, required): 1–500 characters after trimming, no control characters.
- `city` (string, optional): case-insensitive; must match a value from `GET /api/cities`.

Response `200`. `status` is `ok`, `no_results` or `irrelevant`:

```json
{
  "status": "ok",
  "interpreted": {
    "intent": "need",
    "urgency": "none",
    "categories": ["Housing", "Food"],
    "keywords": ["rent", "food", "groceries"],
    "city": null
  },
  "ai": { "interpreted_by": "gemini" },
  "urgency": null,
  "city": "Surrey",
  "count": 1,
  "summary_available": true,
  "results": [
    {
      "resource_id": 8,
      "service_name": "Surrey Food Bank",
      "service_type": "Food",
      "description": "Provides food hampers and nutrition support ...",
      "physical_address": "Unit 1 - 13478 78th Avenue",
      "city": "Surrey",
      "contact_phone": "604-581-5443",
      "official_url": "https://surreyfoodbank.org",
      "operating_hours": "Distribution Mon, Tue, Thu, Fri 9:30am-1pm; ...",
      "eligibility_criteria": "Government-issued photo ID and proof of address required; ...",
      "language_support": "English (interpretation available on request)",
      "verification": {
        "status": "Verified",
        "last_reviewed_at": "2026-09-15T00:00:00.000Z"
      }
    }
  ]
}
```

- `urgency`: `"emergency"` (someone hurt or in danger) or `"self_harm"`, else `null`. The frontend
  shows a 9-1-1 banner (and 9-8-8 for self-harm) above the results.
- `summary_available`: `true` when the AI is working and there are results; the frontend then calls
  `POST /api/search/summary`.
- `no_results` adds `"message"` with the 211 BC referral.
- `irrelevant` (off-topic, gibberish, or no letters at all): no database search, `results` is
  empty, and `"message"` asks the user to describe what they need.

How a search runs (`services/searchService.js`, `ai/`):

1. **Pre-check.** Input with no letters (in any language) is `irrelevant`, without calling the AI.
2. **Interpret.** The AI returns `intent` (`need`, `off_topic`, `gibberish`), `urgency`, and
   `categories`, `keywords` and `city`, chosen only from values in the database. The query is sent
   as a JSON field, never mixed into the instructions. An emergency is always treated as a need.
3. **Search.** When the AI picks categories, they are a strict filter and keywords only rank the
   results. With no categories, any keyword can match. A `city` in the request wins over a city
   named in the query.

When every provider fails (rate limit, timeout, outage) or no API key is set, `interpreted` is
`null`, the database matches the query's own words with PostgreSQL full-text search, and
`summary_available` is `false`.

**Pausing.** Each `irrelevant` search counts against the client's IP address. The second within
15 minutes adds a warning to the message; the third pauses search for that IP for 30 minutes:
both search endpoints then return `429` with code `SEARCH_PAUSED` and a `Retry-After` header.
Only the IP address and timestamps are kept, in memory.

## Access and client IP

In production (`PROXY_SECRET` set), every `/api` request must carry the `x-proxy-secret` header,
which Vercel adds when forwarding (see `frontend/vercel.json`). Requests without it, such as calls
straight to the backend's own address, get `403` with code `DIRECT_ACCESS_FORBIDDEN`. `/health`
stays open.

The visitor's IP, used for the rate limits and the pause, comes from the header Vercel sets
(`CLIENT_IP_HEADER`, default `x-vercel-forwarded-for`). `X-Forwarded-For` is never trusted.
Locally (no secret), the IP is the connecting address.

### GET /api/client-ip

The IP this API sees for you: `{ "ip": "203.0.113.7" }`. Use it after deploying to check that
each visitor is told apart, rather than everyone appearing as Vercel's address.

## POST /api/search/summary

One AI-written summary of why a search's results were shown.

Request (the query and the `resource_id`s from the search response, at most 20):

```json
{
  "query": "I can't pay rent and I'm running low on food",
  "resource_ids": [8, 12, 3]
}
```

Response `200`:

```json
{
  "summary": "These food banks give free groceries to low-income residents. Most ask for photo ID and proof of address.",
  "ai": { "summarized_by": "gemini" }
}
```

The records are loaded again from the database by ID (only public ones), so the AI only sees
verified data. `summary` is `null` when the AI fails, or when the text contains web or email
addresses or numbers of three or more digits (so it can't add contact details).

The query text is never stored or logged by this API. It is sent to the AI provider; see the
privacy policy on the About page.

## GET /api/resources

Lists every public resource, for browsing. Optional query-string filters, both case-insensitive:

- `city`, e.g. `?city=Surrey`
- `type` (service type), e.g. `?type=Legal%20Aid`

Ordered by service type, then name. Same fields as a search result, without `match_explanation`.

```json
{
  "count": 25,
  "resources": [
    {
      "resource_id": 6,
      "service_name": "Guru Nanak’s Free Kitchen",
      "...": "..."
    }
  ]
}
```

## GET /api/resources/:id

Detail for one public resource (FR5). Same fields as a search result, without
`match_explanation`. Returns `404` if the resource does not exist or its latest review is not `Verified`.

```json
{ "resource": { "resource_id": 3, "service_name": "Atira", "...": "..." } }
```

## GET /api/cities

Cities that currently have public resources, for the city filter.

```json
{ "cities": ["Burnaby", "New Westminster", "Richmond", "Surrey", "Vancouver"] }
```

## GET /api/service-types

Service types that currently have public resources, for category filters.

```json
{
  "service_types": ["Food", "Health", "Housing", "Legal Aid", "Senior Support"]
}
```

## GET /health

```json
{ "status": "ok", "database": "ok" }
```

Returns `503` with `{ "status": "degraded", "database": "unreachable" }` if the database is down.

## Admin authentication

Admin routes live under `/api/admin` and are only enabled when `JWT_SECRET` is set (at least 32
characters). The session is a JWT in an **httpOnly, SameSite=Strict cookie** named `admin_session`
(path `/api/admin`, 1 hour). It is never returned in a response body, so page scripts can't read
it. All admin responses send `Cache-Control: no-store`.

Accounts are created from the command line (there is no sign-up endpoint):

```bash
npm run admin:create -- --username alice --role moderator    # or --role administrator
```

| Code                         | Status | When                                                                         |
| ---------------------------- | ------ | ---------------------------------------------------------------------------- |
| `INVALID_CREDENTIALS_FORMAT` | 400    | Username or password missing, not a string, or too long                      |
| `INVALID_CREDENTIALS`        | 401    | Wrong username or password (same message for both)                           |
| `UNAUTHENTICATED`            | 401    | No session cookie, or it is invalid/expired, or the account no longer exists |
| `FORBIDDEN`                  | 403    | Signed in, but the role is not allowed for this route                        |
| `RATE_LIMITED`               | 429    | 10 failed sign-ins from one IP within 15 minutes                             |

### POST /api/admin/login

```json
{ "username": "alice", "password": "a long password" }
```

Response `200` (plus `Set-Cookie: admin_session=...; HttpOnly; SameSite=Strict`):

```json
{ "user": { "user_id": 1, "username": "alice", "role": "moderator" } }
```

Usernames are matched case-insensitively. Both `administrator` and `moderator` can sign in.

### POST /api/admin/logout

Clears the session cookie. Response: `{ "status": "ok" }`.

### GET /api/admin/me

Requires a session. Returns the signed-in account, loaded fresh from the database:

```json
{ "user": { "user_id": 1, "username": "alice", "role": "moderator" } }
```

## Admin review dashboard

All three routes require a session (`administrator` or `moderator`) and return `401
UNAUTHENTICATED` without one. A resource's status is always its **latest** review (newest
`reviewed_at`, then newest `review_id`), the same rule the public view uses.

### GET /api/admin/stats

Counts of resources by latest review status, plus Verified resources whose `next_review_due` is
today or earlier (FR11):

```json
{
  "stats": {
    "Pending": 1,
    "Verified": 96,
    "Rejected": 1,
    "Flagged": 1,
    "due_for_review": 22
  }
}
```

### GET /api/admin/reviews?status=Pending,Flagged

The review queue: resources whose latest review has one of the given statuses, longest-waiting
first (never-reviewed first). `status` is optional and defaults to `Pending,Flagged`; any value
other than a comma-separated list of `Pending`, `Verified`, `Rejected`, `Flagged` returns `400
INVALID_STATUS`. At most 200 rows.

```json
{
  "statuses": ["Pending", "Flagged"],
  "count": 1,
  "reviews": [
    {
      "resource_id": 3,
      "service_type": "Housing",
      "service_name": "Atira",
      "city": "Vancouver",
      "official_url": "https://atira.bc.ca",
      "review_id": 100,
      "verification_status": "Pending",
      "reviewed_at": "2026-12-05T21:00:00.000Z",
      "next_review_due": null,
      "verification_evidence": null,
      "rejection_reason": null,
      "reviewed_by": null
    }
  ]
}
```

`reviewed_by` is the reviewer's username, or `null`.

### GET /api/admin/reviews/due

Verified resources due for their monthly review (`next_review_due` today or earlier), oldest due
date first. Same row shape as above: `{ "count": 22, "reviews": [...] }`. They stay public until a
reviewer records a new decision.

### GET /api/admin/resources/:id

One resource in **any** status (unlike the public `/api/resources/:id`), with its full review
history (newest first; `history[0]` is the current status) and the checklist to review it
against. `400 INVALID_ID` for a bad id, `404 NOT_FOUND` if it doesn't exist.

```json
{
  "resource": {
    "resource_id": 1,
    "service_name": "Lookout Society",
    "city": "New Westminster",
    "...": "all columns"
  },
  "history": [
    {
      "review_id": 1,
      "resource_id": 1,
      "verification_status": "Verified",
      "reviewed_at": "2026-09-15T00:00:00.000Z",
      "next_review_due": "2026-10-15T00:00:00.000Z",
      "verification_evidence": "211 BC agency listing ...",
      "rejection_reason": null,
      "checklist": null,
      "reviewed_by": null
    }
  ],
  "checklist_items": [
    {
      "id": "org_active",
      "label": "The organization exists and is currently operating"
    }
  ]
}
```

### POST /api/admin/resources/:id/reviews

Records a decision (FR10) as a **new** review by the signed-in account. Earlier reviews are
never changed. Any signed-in role can record one.

```json
{
  "verification_status": "Verified",
  "checklist": {
    "org_active": true,
    "address": true,
    "phone": true,
    "hours": true,
    "eligibility": true,
    "official_url": true,
    "evidence_source": true
  },
  "verification_evidence": "211 BC listing and official contact page, Dec 2026",
  "rejection_reason": null
}
```

| `verification_status` | Requires                                                 | Effect                                      |
| --------------------- | -------------------------------------------------------- | ------------------------------------------- |
| `Verified`            | Every checklist item `true`, and `verification_evidence` | Public; `next_review_due` = today + 1 month |
| `Flagged`             | `verification_evidence` (a note on what needs checking)  | Hidden from the public                      |
| `Rejected`            | `rejection_reason`                                       | Hidden from the public                      |

Checklist items left out are stored as `false`; unknown items are refused. Evidence is at
most 2000 characters and the reason at most 1000. `rejection_reason` is only stored for
`Rejected`. The reviewer always comes from the session, never from the body.

Response `201`: `{ "review": { ...the new review, same shape as history above } }`.
`400 INVALID_DECISION` (with a message saying what's missing), `400 INVALID_ID`,
`401 UNAUTHENTICATED`, `404 NOT_FOUND`.

### PATCH /api/admin/resources/:id

**Administrators only** (`403 FORBIDDEN` for moderators). Changes a listing's details. Send only
the fields to change; a field sent as `""` or `null` is cleared.

```json
{ "contact_phone": "604-555-0199", "operating_hours": "Mon-Fri 9am-5pm" }
```

| Field                                                    | Rules                                                        |
| -------------------------------------------------------- | ------------------------------------------------------------ |
| `service_name`, `city`                                   | Required, one line, at most 200 / 100 characters             |
| `service_type`                                           | Required: Housing, Food, Legal Aid, Health or Senior Support |
| `description`, `operating_hours`, `eligibility_criteria` | Optional, line breaks allowed, at most 2000 / 1000 / 1000    |
| `physical_address`, `contact_phone`, `language_support`  | Optional, one line, at most 300 / 200 / 500                  |
| `official_url`                                           | Optional, a full `http(s)://` address, at most 500           |

Any other field returns `400 INVALID_RESOURCE`, as do control characters.

**If anything actually changed**, the listing is put back to **Pending** in the same transaction
(a new review by the editor, with evidence "Details edited (fields). Needs re-verification."),
so it is hidden from the public until a reviewer verifies it again. If every value sent matches
what is stored, nothing is written.

Response `200`:

```json
{
  "resource": {
    "resource_id": 5,
    "contact_phone": "604-555-0199",
    "...": "all columns"
  },
  "changed": ["contact_phone"],
  "review": {
    "review_id": 120,
    "verification_status": "Pending",
    "reviewed_by": "alice",
    "...": ""
  }
}
```

`review` is `null` and `changed` is empty when nothing changed. `GET /api/admin/resources/:id`
also returns `service_types`, the categories the edit form offers.
