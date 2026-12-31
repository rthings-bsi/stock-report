"""Smart SMS Loading & Delivery Report API Client.

Fetches loading SLA, productivity (minutes/ton), and OTD-related shipment
records from Smart SMS (https://smart-sms.spindo.com/reports/loading).
"""

from __future__ import annotations

import argparse
import datetime
import json
import os
import sys
import time
from pathlib import Path
from typing import Any

import requests

BASE_URL = "https://smart-sms.spindo.com"
USER_AGENT = "api-client/1.0"
PAGE_SIZE_CAP = 500
REQUEST_DELAY_SECONDS = 0.2
MAX_REQUESTS = 100
REQUEST_TIMEOUT_SECONDS = 30


def load_env(env_path: Path | None = None) -> dict[str, str]:
    """Load key=value pairs from .env; os.environ fills in only unset keys."""
    path = env_path or (Path(__file__).resolve().parent / ".env")
    values: dict[str, str] = {}
    if path.is_file():
        for raw in path.read_text(encoding="utf-8").splitlines():
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            values[k.strip()] = v.strip().strip('"').strip("'")
    for k, v in os.environ.items():
        values.setdefault(k, v)
    return values


def _persist_session_cookie(new_cookie: str, env_path: Path | None = None) -> None:
    """Update SMARTSMS_SESSION_COOKIE in .env if the server issued a new one."""
    path = env_path or (Path(__file__).resolve().parent / ".env")
    if not new_cookie or not path.is_file():
        return
    lines = path.read_text(encoding="utf-8").splitlines()
    updated = False
    out: list[str] = []
    for line in lines:
        if line.startswith("SMARTSMS_SESSION_COOKIE="):
            if line.split("=", 1)[1].strip() == new_cookie:
                return
            out.append(f"SMARTSMS_SESSION_COOKIE={new_cookie}")
            updated = True
        else:
            out.append(line)
    if not updated:
        out.append(f"SMARTSMS_SESSION_COOKIE={new_cookie}")
    path.write_text("\n".join(out) + "\n", encoding="utf-8")


class SmartSMSClient:
    """HTTP client for Smart SMS loading report endpoints."""

    def __init__(
        self,
        session_cookie: str,
        plant_id: str | int = "5",
        delay_seconds: float = REQUEST_DELAY_SECONDS,
        max_requests: int = MAX_REQUESTS,
    ) -> None:
        if not session_cookie:
            raise ValueError("SMARTSMS_SESSION_COOKIE is required in .env or environment.")
        self.plant_id = str(plant_id)
        self.delay_seconds = delay_seconds
        self.max_requests = max_requests
        self.request_count = 0
        self._last_request_ts = 0.0
        self.session = requests.Session()
        self.session.headers.update(
            {
                "User-Agent": USER_AGENT,
                "Accept": "application/json, */*",
            }
        )
        self.session.cookies.set(
            "smart_sms_session",
            session_cookie,
            domain="smart-sms.spindo.com",
            path="/",
        )

    def _get(self, path: str, params: dict[str, Any] | None = None) -> dict[str, Any]:
        """Perform a rate-limited GET request with 429 retry and cookie persistence."""
        if self.request_count >= self.max_requests:
            raise RuntimeError(f"Reached MAX_REQUESTS limit ({self.max_requests}).")

        elapsed = time.monotonic() - self._last_request_ts
        if self.request_count > 0 and elapsed < self.delay_seconds:
            time.sleep(self.delay_seconds - elapsed)

        url = f"{BASE_URL}{path}"
        for attempt in range(3):
            self._last_request_ts = time.monotonic()
            self.request_count += 1
            resp = self.session.get(url, params=params, timeout=REQUEST_TIMEOUT_SECONDS)

            new_cookie = resp.cookies.get("smart_sms_session")
            if new_cookie:
                _persist_session_cookie(new_cookie)

            if resp.status_code == 429:
                retry_after = resp.headers.get("Retry-After", "5")
                wait_sec = int(retry_after) if retry_after.isdigit() else 5
                print(
                    f"[warn] 429 rate limited; waiting {wait_sec}s (attempt {attempt + 1}/3)",
                    file=sys.stderr,
                )
                time.sleep(wait_sec)
                continue

            if resp.status_code in (401, 403):
                msg = resp.text[:300]
                try:
                    msg = resp.json().get("message", msg)
                except ValueError:
                    pass
                raise PermissionError(f"HTTP {resp.status_code} on {path}: {msg}")

            resp.raise_for_status()
            payload = resp.json()
            if not payload.get("success", True):
                raise RuntimeError(f"API error on {path}: {payload.get('message')}")
            return payload

        raise RuntimeError(f"Failed after 3 rate-limit retries on {path}.")

    def get_auth_me(self) -> dict[str, Any]:
        """Fetch current authenticated user profile and refresh sliding session cookie."""
        return self._get("/api/auth/me").get("data", {})

    def get_loading_report(
        self,
        plant_id: str | int | None = None,
        date_from: str | None = None,
        date_to: str | None = None,
        fg_type: str | None = None,
    ) -> dict[str, Any]:
        """Fetch loading report KPIs, breakdowns, and up to 500 shipment rows."""
        params: dict[str, Any] = {"plantId": str(plant_id or self.plant_id)}
        if date_from:
            params["dateFrom"] = date_from
        if date_to:
            params["dateTo"] = date_to
        if fg_type and fg_type.upper() != "ALL":
            params["fgType"] = fg_type.upper()
        return self._get("/api/reports/loading", params=params).get("data", {})

    def fetch_all_loading_rows(
        self,
        plant_id: str | int | None = None,
        date_from: str | None = None,
        date_to: str | None = None,
        fg_type: str | None = None,
    ) -> tuple[list[dict[str, Any]], dict[str, Any]]:
        """Fetch all loading report rows, splitting date ranges when the 500-row cap hits."""
        pid = str(plant_id or self.plant_id)
        fg_key = fg_type.upper() if fg_type and fg_type.upper() != "ALL" else "ALL"

        initial = self.get_loading_report(
            plant_id=pid,
            date_from=date_from,
            date_to=date_to,
            fg_type=None if fg_key == "ALL" else fg_key,
        )
        rows = initial.get("rows", [])
        counts = initial.get("fgTypeCounts", {})
        expected_total = counts.get(fg_key, len(rows))

        if len(rows) < PAGE_SIZE_CAP and len(rows) >= expected_total:
            return rows, initial

        daily = initial.get("timeTrends", {}).get("daily", [])
        if date_from and date_to:
            d_start = datetime.date.fromisoformat(date_from)
            d_end = datetime.date.fromisoformat(date_to)
        elif daily:
            d_start = datetime.date.fromisoformat(daily[0]["key"])
            d_end = datetime.date.fromisoformat(daily[-1]["key"])
        else:
            d_start = datetime.date(2020, 1, 1)
            d_end = datetime.date(2035, 12, 31)

        seen: dict[int, dict[str, Any]] = {}

        def _collect(start: datetime.date, end: datetime.date, sub_fg: str | None) -> None:
            sub_key = sub_fg or "ALL"
            data = self.get_loading_report(
                plant_id=pid,
                date_from=start.isoformat(),
                date_to=end.isoformat(),
                fg_type=sub_fg,
            )
            batch = data.get("rows", [])
            sub_total = data.get("fgTypeCounts", {}).get(sub_key, len(batch))
            if len(batch) >= PAGE_SIZE_CAP and sub_total > len(batch):
                if start < end:
                    mid = start + (end - start) // 2
                    _collect(start, mid, sub_fg)
                    _collect(mid + datetime.timedelta(days=1), end, sub_fg)
                    return
                if sub_fg is None:
                    for fg_opt in ("ST", "LT", "MIX"):
                        _collect(start, end, fg_opt)
                    return
                raise RuntimeError(
                    f"500-row cap exceeded on single day {start.isoformat()} for fgType={sub_fg}."
                )
            for item in batch:
                seen[item["id"]] = item

        # Use daily trend counts to batch into < 450-row windows when available
        if daily and fg_key == "ALL" and not date_from and not date_to:
            windows: list[tuple[datetime.date, datetime.date]] = []
            win_start = datetime.date.fromisoformat(daily[0]["key"])
            acc = 0
            for idx, entry in enumerate(daily):
                day = datetime.date.fromisoformat(entry["key"])
                cnt = int(entry.get("ritCount", 0))
                if acc > 0 and acc + cnt >= 400:
                    prev_day = datetime.date.fromisoformat(daily[idx - 1]["key"])
                    windows.append((win_start, prev_day))
                    win_start = day
                    acc = cnt
                else:
                    acc += cnt
            windows.append((win_start, datetime.date.fromisoformat(daily[-1]["key"])))
            for w_start, w_end in windows:
                _collect(w_start, w_end, None)
        else:
            _collect(d_start, d_end, None if fg_key == "ALL" else fg_key)

        all_rows = list(seen.values())
        if len(all_rows) != expected_total:
            print(
                f"[warn] Expected {expected_total} rows from fgTypeCounts[{fg_key}], got {len(all_rows)}.",
                file=sys.stderr,
            )
        return all_rows, initial


def filter_rows(
    rows: list[dict[str, Any]],
    dock: str | None = None,
    status: str | None = None,
    search: str | None = None,
) -> list[dict[str, Any]]:
    """Filter loading rows by dock code/name, SLA status, or search term."""
    result = rows
    if dock:
        q = dock.lower().strip()
        result = [
            r
            for r in result
            if r.get("currentDock")
            and (
                q in (r["currentDock"].get("dockCode") or "").lower()
                or q in (r["currentDock"].get("dockName") or "").lower()
            )
        ]
    if status:
        s = status.upper().strip()
        if s in ("ONTIME", "DELAY"):
            result = [r for r in result if (r.get("loadingSlaStatus") or "").upper() == s]
        elif s == "COMPLETED":
            result = [r for r in result if r.get("stage4LoadingFinishedAt") is not None]
        elif s == "WAITING":
            result = [r for r in result if r.get("stage4LoadingFinishedAt") is None]
    if search:
        q = search.lower().strip()
        result = [
            r
            for r in result
            if q in (r.get("shipmentNumber") or "").lower()
            or q in (r.get("plateNumber") or "").lower()
            or q in (r.get("customerSummary") or "").lower()
            or q in (r.get("fgType") or "").lower()
            or (r.get("currentDock") and q in (r["currentDock"].get("dockCode") or "").lower())
            or (r.get("vehicleType") and q in (r["vehicleType"].get("typeName") or "").lower())
        ]
    return result


def sort_rows(
    rows: list[dict[str, Any]],
    sort_by: str = "shipmentDate",
    descending: bool = True,
) -> list[dict[str, Any]]:
    """Sort loading rows by a top-level field, placing None values last."""
    present = [r for r in rows if r.get(sort_by) is not None]
    missing = [r for r in rows if r.get(sort_by) is None]
    present.sort(key=lambda r: r[sort_by], reverse=descending)
    return present + missing


def paginate_rows(
    rows: list[dict[str, Any]],
    page: int = 1,
    page_size: int = 15,
) -> list[dict[str, Any]]:
    """Return a 1-indexed page slice of loading rows."""
    start = max(0, (page - 1) * page_size)
    return rows[start : start + page_size]


def main() -> None:
    parser = argparse.ArgumentParser(description="Fetch Smart SMS loading report records.")
    parser.add_argument("--plant-id", default=None, help="Plant ID (default from .env or 5)")
    parser.add_argument("--date-from", default=None, help="Start date (YYYY-MM-DD)")
    parser.add_argument("--date-to", default=None, help="End date (YYYY-MM-DD)")
    parser.add_argument("--fg-type", default=None, choices=["ALL", "ST", "LT", "MIX"])
    parser.add_argument("--dock", default=None, help="Filter by dock code/name substring")
    parser.add_argument("--status", default=None, help="ONTIME, DELAY, COMPLETED, or WAITING")
    parser.add_argument("--search", default=None, help="Search shipment, plate, customer, dock")
    parser.add_argument("--sort-by", default=None, help="Field name to sort by")
    parser.add_argument("--sort-dir", default="desc", choices=["asc", "desc"])
    parser.add_argument("--page", type=int, default=None, help="1-based page number")
    parser.add_argument("--page-size", type=int, default=15, help="Rows per page when --page is set")
    parser.add_argument("--summary-only", action="store_true", help="Output KPI/summary JSON instead of rows")
    args = parser.parse_args()

    env = load_env()
    cookie = env.get("SMARTSMS_SESSION_COOKIE", "")
    plant_id = args.plant_id or env.get("SMARTSMS_PLANT_ID", "5")

    client = SmartSMSClient(session_cookie=cookie, plant_id=plant_id)
    rows, report_data = client.fetch_all_loading_rows(
        plant_id=plant_id,
        date_from=args.date_from,
        date_to=args.date_to,
        fg_type=args.fg_type,
    )

    if args.summary_only:
        summary = {k: v for k, v in report_data.items() if k != "rows"}
        print(
            f"[info] Fetched loading summary for plantId={plant_id} in {client.request_count} request(s).",
            file=sys.stderr,
        )
        print(json.dumps(summary, ensure_ascii=False))
        return

    filtered = filter_rows(rows, dock=args.dock, status=args.status, search=args.search)
    if args.sort_by:
        filtered = sort_rows(filtered, sort_by=args.sort_by, descending=(args.sort_dir == "desc"))
    if args.page is not None:
        output_rows = paginate_rows(filtered, page=args.page, page_size=args.page_size)
    else:
        output_rows = filtered

    kpi = report_data.get("kpi", {})
    print(
        f"[info] Returned {len(output_rows)}/{len(filtered)} rows "
        f"(total_unfiltered={len(rows)}, ontimeRate={kpi.get('ontimeRatePercent')}%, "
        f"requests={client.request_count}).",
        file=sys.stderr,
    )
    print(json.dumps(output_rows, ensure_ascii=False))


if __name__ == "__main__":
    main()
