# ShiftApp Supervisor API Client

Python client for fetching read-only Manpower, Shift Schedule, Team Roster, Approval Queue, Revision Request, and Overtime Analytics data from ShiftApp (`https://shift-app-alpha.vercel.app/supervisor`).

## Setup

1. Install dependencies:
   ```bash
   pip install -r requirements.txt
   ```
2. Configure `.env` beside `api_client.py` (see `.env.example`):
   ```env
   SHIFTAPP_AUTH_TOKEN=your_shift_auth_token_here
   ```
   The client reads `SHIFTAPP_AUTH_TOKEN` from `.env` first and falls back to environment variables if a key is not set in `.env`.

## Usage

Run with no arguments to fetch all supervisor datasets (profile, team roster, overtime summary + 6-month trend, all shift schedules for the current month, approval queue, and revision requests) as JSON on `stdout`:

```bash
python api_client.py
```

Filter by mode or date range:

```bash
# Overtime summary & 6-month trend for a custom date range
python api_client.py --mode overtime --from 2026-11-01 --to 2026-11-30

# Daily overtime breakdown for a single employee
python api_client.py --mode overtime-detail --employee-id <EMPLOYEE_UUID> --from 2026-12-01 --to 2026-12-31

# All shift schedules for a specific date range / month
python api_client.py --mode schedules --from 2026-11-01 --to 2026-11-30

# Supervised team roster (75 employees)
python api_client.py --mode team

# Pending shift approvals and review history
python api_client.py --mode review

# Schedule revision requests
python api_client.py --mode revisions

# Read-only notifications via Next.js Server Action
python api_client.py --mode notifications
```

Progress, counts, and errors are written to `stderr`; JSON output is written to `stdout`.

## Discovered Endpoints

All data is served by Next.js App Router Server Components (`GET` with `rsc: 1` header returning `text/x-component`) and one read-only Server Action (`POST` with `next-action` header), authenticated via the `shift-auth-token` HTTP-only JWT cookie:

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/supervisor/profile` | Supervisor profile and assigned sections |
| `GET` | `/supervisor/team` | Active employee roster under the supervisor |
| `GET` | `/supervisor/monitoring/overtime?from=YYYY-MM-DD&to=YYYY-MM-DD` | Overtime summary per employee (`initialData`) and 6-month trend (`monthlyTrend`) |
| `GET` | `/supervisor/monitoring/overtime/{employeeId}?from=YYYY-MM-DD&to=YYYY-MM-DD` | Daily overtime breakdown for one employee |
| `GET` | `/supervisor/all-schedules?from=YYYY-MM-DD&to=YYYY-MM-DD` | Full shift schedule rows (`items`), department names, and holidays (unpaginated per range) |
| `GET` | `/supervisor/review` | Pending shift approval ranges, pending schedule rows, and review history |
| `GET` | `/supervisor/revision-requests` | Schedule revision requests and supervised sections |
| `POST` | `/supervisor` (`next-action: 00e798655b1d2514b24677a03751c05597b6b5e5eb`) | Supervisor notifications list |

## Data Coverage & Caveats

- **Available**: Shift schedules (`workDate`, `shiftCode`, `shiftName`, `shiftTimeRange`, `shiftDayType`, `shiftGroup`, `jobRoleTitle`, `overtimeHours`, `status`), employee roster (`id`, `employeeCode`, `name`, `sectionName`, `isActive`), overtime man-hours (`totalOvertime`, `totalConvertedOvertime`, weekday/weekend/holiday breakdown, 6-month trend by section and employee), pending approvals, and revision requests.
- **Not present on the site**: Actual attendance / clock-in-out logs (hadir, izin, sakit, alpha, cuti), required manpower targets, overtime budget, overtime cost (`biaya lembur`), and overtime output/tonnage are not exposed by any endpoint on the supervisor dashboard.
- **Authentication**: `shift-auth-token` is a 7-day JWT (`604800` seconds). No automatic token-refresh endpoint was observed; when the token expires, the server responds with `307` redirecting to `/login` and the client exits with a non-zero status.

## Permission and limits

- **Permission**: Reads the authenticated supervisor's own account and supervised warehouse/section schedules and overtime pages via Next.js Server Component endpoints; whether the user owns the site or has its written permission is to confirm before you run it.
- **Terms and robots.txt**: `https://shift-app-alpha.vercel.app/robots.txt` returned HTTP 404 (none) when checked on 2026-12-31; no terms-of-service link was observed on the site.
- **Pace**: `0.3` seconds between requests (`REQUEST_DELAY_SECONDS`) and a maximum of `200` requests per run (`MAX_REQUESTS_PER_RUN`), both configurable at the top of `api_client.py`.
- **When it stops**: Stops immediately with a non-zero exit code on `301`/`302`/`303`/`307`/`308` redirects to `/login`, `401`, or `403`; on `429`, waits as many seconds as the `Retry-After` header asks (defaulting to `5` seconds if absent), retries once, and stops if still `429`.
- **How it presents itself**: Sends `User-Agent: api-client/1.0` with no contact address or user-identifying metadata.
- **What it changes**: It only reads.
- **Personal data**: Returns employee names, employee NIK codes, supervisor/requester/reviewer names, section names, job titles, and shift/overtime records; how long to keep them is to be decided by the user.
