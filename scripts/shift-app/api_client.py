"""ShiftApp Supervisor Manpower & Overtime API Client.

Fetches read-only Manpower, Shift Schedule, Team Roster, Approval Queue,
Revision Request, and Overtime Analytics data from the Next.js App Router
endpoints of https://shift-app-alpha.vercel.app/supervisor.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
from pathlib import Path
from typing import Any

import requests

BASE_URL = "https://shift-app-alpha.vercel.app"
USER_AGENT = "api-client/1.0"
REQUEST_DELAY_SECONDS = 0.3
MAX_REQUESTS_PER_RUN = 200
NOTIFICATIONS_NEXT_ACTION = "00e798655b1d2514b24677a03751c05597b6b5e5eb"


def load_env(env_path: Path | None = None) -> dict[str, str]:
    """Load key=value pairs from .env beside this script; os.environ fills unset keys."""
    path = env_path or (Path(__file__).resolve().parent / ".env")
    values: dict[str, str] = {}
    if path.is_file():
        for raw_line in path.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, val = line.split("=", 1)
            key = key.strip()
            val = val.strip().strip('"').strip("'")
            if key:
                values[key] = val
    for key, val in os.environ.items():
        if key not in values and val:
            values[key] = val
    return values


def _clean_rsc_value(obj: Any) -> Any:
    """Recursively normalize Next.js RSC special encodings ($D dates, $undefined)."""
    if isinstance(obj, str):
        if obj.startswith("$D") and len(obj) > 2:
            return obj[2:]
        if obj == "$undefined":
            return None
        return obj
    if isinstance(obj, list):
        return [_clean_rsc_value(item) for item in obj]
    if isinstance(obj, dict):
        return {k: _clean_rsc_value(v) for k, v in obj.items()}
    return obj


def _parse_rsc_records(text: str) -> dict[str, Any]:
    """Parse line-delimited Next.js RSC (text/x-component) payload into a map of record ID -> JSON."""
    records: dict[str, Any] = {}
    for line in text.splitlines():
        if ":" not in line:
            continue
        rec_id, rest = line.split(":", 1)
        if not rest or rest[0] not in "[{":
            continue
        try:
            records[rec_id] = _clean_rsc_value(json.loads(rest))
        except json.JSONDecodeError:
            continue
    return records


def _find_props(obj: Any, required_keys: set[str]) -> dict[str, Any] | None:
    """Recursively locate the first dict containing all required_keys inside an RSC tree."""
    if isinstance(obj, dict):
        if required_keys.issubset(obj.keys()):
            return obj
        for val in obj.values():
            found = _find_props(val, required_keys)
            if found is not None:
                return found
    elif isinstance(obj, list):
        for item in obj:
            found = _find_props(item, required_keys)
            if found is not None:
                return found
    return None


class ShiftAppClient:
    """Read-only HTTP client for ShiftApp Supervisor endpoints."""

    def __init__(
        self,
        auth_token: str | None = None,
        delay_seconds: float = REQUEST_DELAY_SECONDS,
        max_requests: int = MAX_REQUESTS_PER_RUN,
        timeout: int = 30,
    ) -> None:
        env = load_env()
        token = auth_token or env.get("SHIFTAPP_AUTH_TOKEN", "")
        if not token or token.startswith("hidden_") or token == "your_shift_auth_token_here":
            raise RuntimeError(
                "Missing SHIFTAPP_AUTH_TOKEN in .env or environment variables."
            )

        self.delay_seconds = delay_seconds
        self.max_requests = max_requests
        self.timeout = timeout
        self._request_count = 0
        self._last_request_at = 0.0

        self.session = requests.Session()
        self.session.cookies.set(
            "shift-auth-token",
            token,
            domain="shift-app-alpha.vercel.app",
            path="/",
        )
        self.session.headers.update({"User-Agent": USER_AGENT})

    def _pace(self) -> None:
        if self._request_count >= self.max_requests:
            raise RuntimeError(
                f"Reached max requests per run ({self.max_requests})."
            )
        if self._last_request_at > 0 and self.delay_seconds > 0:
            elapsed = time.monotonic() - self._last_request_at
            if elapsed < self.delay_seconds:
                time.sleep(self.delay_seconds - elapsed)
        self._last_request_at = time.monotonic()
        self._request_count += 1

    def _request(
        self,
        method: str,
        path: str,
        *,
        params: dict[str, str] | None = None,
        headers: dict[str, str] | None = None,
        data: str | None = None,
    ) -> requests.Response:
        self._pace()
        url = f"{BASE_URL}{path}"
        resp = self.session.request(
            method,
            url,
            params=params,
            headers=headers,
            data=data,
            allow_redirects=False,
            timeout=self.timeout,
        )

        if resp.status_code in (301, 302, 303, 307, 308):
            location = resp.headers.get("Location", "")
            if "/login" in location:
                raise RuntimeError(
                    "Authentication failed or session expired (redirected to /login). "
                    "Update SHIFTAPP_AUTH_TOKEN in .env."
                )
            raise RuntimeError(f"Unexpected redirect ({resp.status_code}) to {location}")

        if resp.status_code in (401, 403):
            raise RuntimeError(
                f"Access denied ({resp.status_code}) on {path}. "
                "Update SHIFTAPP_AUTH_TOKEN in .env."
            )

        if resp.status_code == 429:
            retry_after = resp.headers.get("Retry-After")
            wait_s = int(retry_after) if retry_after and retry_after.isdigit() else 5
            print(
                f"[warn] Rate limited (429) on {path}, waiting {wait_s}s...",
                file=sys.stderr,
            )
            time.sleep(wait_s)
            resp = self.session.request(
                method,
                url,
                params=params,
                headers=headers,
                data=data,
                allow_redirects=False,
                timeout=self.timeout,
            )
            if resp.status_code == 429:
                raise RuntimeError(f"Rate limited (429) on {path} after retry.")

        resp.raise_for_status()
        return resp

    def _fetch_rsc(
        self, path: str, params: dict[str, str] | None = None
    ) -> dict[str, Any]:
        resp = self._request("GET", path, params=params, headers={"rsc": "1"})
        return _parse_rsc_records(resp.text)

    def get_overtime_summary(
        self, from_date: str | None = None, to_date: str | None = None
    ) -> dict[str, Any]:
        """Fetch overtime monitoring summary, employee totals, and 6-month trend."""
        params: dict[str, str] = {}
        if from_date:
            params["from"] = from_date
        if to_date:
            params["to"] = to_date
        records = self._fetch_rsc("/supervisor/monitoring/overtime", params or None)
        props = _find_props(records, {"initialData", "monthlyTrend", "from", "to"})
        if props is None:
            raise RuntimeError("Could not parse overtime summary from RSC response.")
        return {
            "from": props.get("from"),
            "to": props.get("to"),
            "employees": props.get("initialData", []),
            "monthlyTrend": props.get("monthlyTrend", []),
        }

    def get_employee_overtime_details(
        self,
        employee_id: str,
        from_date: str | None = None,
        to_date: str | None = None,
    ) -> dict[str, Any]:
        """Fetch daily overtime breakdown for a specific employee."""
        params: dict[str, str] = {}
        if from_date:
            params["from"] = from_date
        if to_date:
            params["to"] = to_date
        records = self._fetch_rsc(
            f"/supervisor/monitoring/overtime/{employee_id}", params or None
        )
        props = _find_props(records, {"employee", "details", "from", "to"})
        if props is None:
            raise RuntimeError(
                f"Could not parse overtime details for employee {employee_id}."
            )
        return {
            "from": props.get("from"),
            "to": props.get("to"),
            "employee": props.get("employee"),
            "details": props.get("details", []),
        }

    def get_all_schedules(
        self, from_date: str | None = None, to_date: str | None = None
    ) -> dict[str, Any]:
        """Fetch all shift schedule rows for the given date range (defaults to current month)."""
        params: dict[str, str] = {}
        if from_date:
            params["from"] = from_date
        if to_date:
            params["to"] = to_date
        records = self._fetch_rsc("/supervisor/all-schedules", params or None)
        props = _find_props(records, {"items", "currentMonth", "departmentNames"})
        if props is None:
            raise RuntimeError("Could not parse all-schedules from RSC response.")
        return {
            "currentMonth": props.get("currentMonth"),
            "departmentNames": props.get("departmentNames", []),
            "holidays": props.get("holidays", []),
            "items": props.get("items", []),
        }

    def get_team(self) -> list[dict[str, Any]]:
        """Fetch the active employee roster supervised by the logged-in supervisor."""
        records = self._fetch_rsc("/supervisor/team")
        props = _find_props(records, {"employees"})
        if props is None:
            raise RuntimeError("Could not parse team roster from RSC response.")
        return props.get("employees", [])

    def get_review_queue(self) -> dict[str, Any]:
        """Fetch pending shift approvals, period ranges, and review history."""
        records = self._fetch_rsc("/supervisor/review")
        props = _find_props(records, {"ranges", "pendingSchedules", "history"})
        if props is None:
            raise RuntimeError("Could not parse review queue from RSC response.")
        return {
            "ranges": props.get("ranges", []),
            "pendingSchedules": props.get("pendingSchedules", []),
            "history": props.get("history", []),
        }

    def get_revision_requests(self) -> dict[str, Any]:
        """Fetch schedule revision requests and supervised sections."""
        records = self._fetch_rsc("/supervisor/revision-requests")
        props = _find_props(records, {"initialRequests", "sections"})
        if props is None:
            raise RuntimeError("Could not parse revision requests from RSC response.")
        return {
            "sections": props.get("sections", []),
            "requests": props.get("initialRequests", []),
        }

    def get_profile(self) -> dict[str, Any]:
        """Fetch the supervisor profile and assigned sections."""
        records = self._fetch_rsc("/supervisor/profile")
        props = _find_props(records, {"profile"})
        if props is None:
            raise RuntimeError("Could not parse profile from RSC response.")
        return props.get("profile", {})

    def get_notifications(self) -> list[dict[str, Any]]:
        """Fetch supervisor notifications via the read-only Next.js Server Action."""
        resp = self._request(
            "POST",
            "/supervisor",
            headers={
                "accept": "text/x-component",
                "content-type": "text/plain;charset=UTF-8",
                "next-action": NOTIFICATIONS_NEXT_ACTION,
            },
            data="[]",
        )
        records = _parse_rsc_records(resp.text)
        props = _find_props(records, {"notifications"})
        if props is None:
            return []
        return props.get("notifications", [])


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Fetch ShiftApp Supervisor Manpower & Overtime data as JSON."
    )
    parser.add_argument(
        "--mode",
        choices=[
            "all",
            "overtime",
            "overtime-detail",
            "schedules",
            "team",
            "review",
            "revisions",
            "profile",
            "notifications",
        ],
        default="all",
        help="Which endpoint/dataset to fetch (default: all).",
    )
    parser.add_argument("--from", dest="from_date", help="Start date (YYYY-MM-DD).")
    parser.add_argument("--to", dest="to_date", help="End date (YYYY-MM-DD).")
    parser.add_argument("--employee-id", help="Employee UUID for overtime-detail mode.")
    args = parser.parse_args()

    try:
        client = ShiftAppClient()
        if args.mode == "overtime":
            result: Any = client.get_overtime_summary(args.from_date, args.to_date)
        elif args.mode == "overtime-detail":
            if not args.employee_id:
                raise ValueError("--employee-id is required for overtime-detail mode.")
            result = client.get_employee_overtime_details(
                args.employee_id, args.from_date, args.to_date
            )
        elif args.mode == "schedules":
            result = client.get_all_schedules(args.from_date, args.to_date)
        elif args.mode == "team":
            result = client.get_team()
        elif args.mode == "review":
            result = client.get_review_queue()
        elif args.mode == "revisions":
            result = client.get_revision_requests()
        elif args.mode == "profile":
            result = client.get_profile()
        elif args.mode == "notifications":
            result = client.get_notifications()
        else:
            print("[info] Fetching profile...", file=sys.stderr)
            profile = client.get_profile()
            print("[info] Fetching team roster...", file=sys.stderr)
            team = client.get_team()
            print("[info] Fetching overtime summary...", file=sys.stderr)
            overtime = client.get_overtime_summary(args.from_date, args.to_date)
            print("[info] Fetching all schedules...", file=sys.stderr)
            schedules = client.get_all_schedules(args.from_date, args.to_date)
            print("[info] Fetching review queue...", file=sys.stderr)
            review = client.get_review_queue()
            print("[info] Fetching revision requests...", file=sys.stderr)
            revisions = client.get_revision_requests()
            result = {
                "profile": profile,
                "team": team,
                "overtime": overtime,
                "schedules": schedules,
                "review": review,
                "revisionRequests": revisions,
            }
            print(
                f"[info] Done: team={len(team)}, overtime_employees={len(overtime['employees'])}, "
                f"schedules={len(schedules['items'])}, pending_reviews={len(review['pendingSchedules'])}, "
                f"revisions={len(revisions['requests'])}",
                file=sys.stderr,
            )

        print(json.dumps(result, ensure_ascii=False))
        return 0
    except Exception as exc:
        print(f"[error] {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
