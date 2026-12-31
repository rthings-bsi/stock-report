# Smart SMS Loading Report API Client

Python client for fetching Warehouse Loading SLA, productivity (minutes/ton), and shipment loading records from Smart SMS (`https://smart-sms.spindo.com/reports/loading`).

## Setup

1. Install dependencies:
   ```bash
   pip install -r requirements.txt
   ```
2. Copy `.env.example` to `.env` and set your `smart_sms_session` cookie (already populated if generated during a live capture):
   ```env
   SMARTSMS_SESSION_COOKIE=your_smart_sms_session_jwt_here
   SMARTSMS_PLANT_ID=5
   ```

## Usage

Fetch all loading report records as a JSON array on `stdout` (progress and summary on `stderr`):
```bash
python api_client.py
```

Filter, sort, and paginate:
```bash
python api_client.py --date-from 2026-12-01 --date-to 2026-12-31 --fg-type ST --status DELAY
python api_client.py --dock "GATE - 10.1" --sort-by minutesPerTon --sort-dir desc --page 1 --page-size 15
python api_client.py --search "6010297548"
```

Fetch KPI & breakdown summary (`kpi`, `fgTypeCounts`, `fgTypePerformance`, `dockPerformance`, `vehicleTypePerformance`, `plantComparison`, `timeTrends`, `delayPareto`, `loadingTargets`):
```bash
python api_client.py --summary-only
```

## APIs Discovered

- `GET /api/reports/loading`: Returns KPIs, breakdowns, and up to 500 `rows` per request. Supports `plantId`, `dateFrom` (`YYYY-MM-DD`), `dateTo` (`YYYY-MM-DD`), `fgType` (`ST`, `LT`, `MIX`), and `format=xlsx`. Because the backend caps `rows` at 500, `api_client.py` automatically partitions date ranges (using `timeTrends.daily` or recursive bisection, falling back to `fgType` if needed) to retrieve all matching rows without duplicates.
- `GET /api/auth/me`: Returns the authenticated user profile and issues a refreshed `smart_sms_session` cookie via `Set-Cookie`.

## Fields & Notes

Each row in `rows` includes:
- `id`, `shipmentNumber`, `shipmentDate`, `customerSummary`
- `plateNumber`, `vehicleType` (`id`, `typeCode`, `typeName`, `targetLoadingMinutes`)
- `fgType` (`ST`, `LT`, `MIX`), `plannedTonnage`
- `plant` (`id`, `plantCode`, `plantName`), `currentDock` (`id`, `dockCode`, `dockName`)
- `stage3LoadingStartedAt`, `stage4LoadingFinishedAt` (null when loading has not started/finished)
- `targetLoadingMinutes`, `actualLoadingMinutes`, `pureDockLoadingMinutes`
- `targetMinutesPerTon`, `minutesPerTon`, `deltaMinutesPerTon`, `isTargetAchieved`
- `loadingSlaStatus` (`ONTIME`, `DELAY`, etc.), `loadingDelayNotes`, `loadingDelayProblem`

**Fields not provided by `/api/reports/loading`**: Delivery Order (DO) numbers, driver names, and post-loading delivery timestamps are not present in the `/reports/loading` API response or table, so they are omitted rather than guessed.

## Permission and limits

- **Permission**: Reads authenticated Smart SMS loading report data from the user's own account (`SMARTSMS_SESSION_COOKIE`); whether the user owns the site or has written permission is to confirm before you run it.
- **Terms and robots.txt**: `https://smart-sms.spindo.com/robots.txt` redirected (HTTP 307) to `/login?next=%2Frobots.txt` when checked on 2026-12-30, so no `robots.txt` rules or terms URL were readable without login; the user should review the organization's internal usage policy.
- **Pace**: `REQUEST_DELAY_SECONDS = 0.2` (0.2s between requests) and `MAX_REQUESTS = 100` in `api_client.py`.
- **When it stops**: Raises `PermissionError` immediately on HTTP `401` or `403`; on HTTP `429`, waits `Retry-After` seconds (default 5s) up to 3 attempts before failing.
- **How it presents itself**: Sends `User-Agent: api-client/1.0`.
- **What it changes**: It only reads (`GET` requests only).
- **Personal data**: Returns shipment/customer summaries and vehicle plate numbers (no personal emails or driver names); retention is to be decided by the user.
