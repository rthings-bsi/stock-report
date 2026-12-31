"""Client for SMART PPIC P3 Confirmation & Retrieval/Lead-Time Analytics APIs."""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
from datetime import datetime
from pathlib import Path
from typing import Any, Optional

import requests

BASE_URL = "https://smart-ppic.spindo.my.id/rest/v1"
USER_AGENT = "api-client/1.0"
REQUEST_TIMEOUT_SEC = 20
REQUEST_DELAY_SEC = 0.05
PAGE_SIZE = 1000
MAX_PAGES = 100
MAX_RETRIES = 3


def load_dotenv(env_path: Optional[Path] = None) -> dict[str, str]:
    """Load key=value pairs from .env; env vars only fill keys missing from .env."""
    path = env_path or (Path(__file__).resolve().parent / ".env")
    loaded: dict[str, str] = {}
    if path.is_file():
        for raw_line in path.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            k = k.strip()
            v = v.strip().strip('"').strip("'")
            if k:
                loaded[k] = v
    for k, v in loaded.items():
        os.environ[k] = v
    return loaded


def create_session(api_key: str) -> requests.Session:
    """Create a configured requests.Session for Supabase PostgREST endpoints."""
    session = requests.Session()
    session.headers.update(
        {
            "apikey": api_key,
            "Authorization": f"Bearer {api_key}",
            "Accept": "application/json",
            "Accept-Profile": "public",
            "User-Agent": USER_AGENT,
        }
    )
    return session


def _request_json(
    session: requests.Session,
    path: str,
    params: Optional[dict[str, Any]] = None,
    extra_headers: Optional[dict[str, str]] = None,
) -> tuple[Any, Optional[int]]:
    """Perform a GET request with retry/429 handling and return (json_data, exact_total)."""
    url = f"{BASE_URL}/{path.lstrip('/')}"
    headers = dict(extra_headers or {})

    for attempt in range(MAX_RETRIES + 1):
        if attempt > 0:
            time.sleep(1.0 * attempt)
        else:
            time.sleep(REQUEST_DELAY_SEC)

        resp = session.get(url, params=params, headers=headers, timeout=REQUEST_TIMEOUT_SEC)

        if resp.status_code == 429:
            retry_after = resp.headers.get("Retry-After")
            wait_sec = float(retry_after) if retry_after and retry_after.isdigit() else 5.0
            if attempt < MAX_RETRIES:
                print(
                    f"Rate limited (429) on {path}; waiting {wait_sec:.1f}s...",
                    file=sys.stderr,
                )
                time.sleep(wait_sec)
                continue
            raise RuntimeError(f"HTTP 429 rate limit exceeded on {path}")

        if resp.status_code in (401, 403):
            raise RuntimeError(
                f"Authentication/permission error ({resp.status_code}) on {path}: {resp.text[:200]}"
            )

        if resp.status_code >= 400:
            raise RuntimeError(f"HTTP {resp.status_code} on {path}: {resp.text[:300]}")

        total: Optional[int] = None
        content_range = resp.headers.get("content-range", "")
        if "/" in content_range:
            total_part = content_range.split("/", 1)[1]
            if total_part.isdigit():
                total = int(total_part)

        return resp.json(), total

    raise RuntimeError(f"Exhausted retries on {path}")


def _fetch_all_pages(
    session: requests.Session,
    path: str,
    params: Optional[dict[str, Any]] = None,
    page_size: int = PAGE_SIZE,
) -> tuple[list[dict[str, Any]], Optional[int]]:
    """Fetch all pages from a PostgREST table/view using limit/offset pagination."""
    all_rows: list[dict[str, Any]] = []
    exact_total: Optional[int] = None
    base_params = dict(params or {})

    for page_idx in range(MAX_PAGES):
        offset = page_idx * page_size
        page_params = {**base_params, "limit": page_size, "offset": offset}
        rows, total = _request_json(
            session,
            path,
            params=page_params,
            extra_headers={"Prefer": "count=exact"},
        )
        if total is not None:
            exact_total = total
        if not isinstance(rows, list) or not rows:
            break
        all_rows.extend(rows)
        if len(rows) < page_size:
            break
        if exact_total is not None and len(all_rows) >= exact_total:
            break

    return all_rows, exact_total


def get_latest_p3_date(session: requests.Session, plant_id: Optional[str] = None) -> str:
    """Return the latest P3 date (YYYY-MM-DD) from v_p3_vs_stock_with_bom."""
    params: dict[str, Any] = {
        "select": "tanggal",
        "order": "tanggal.desc",
        "limit": 1,
    }
    if plant_id and plant_id.upper() != "ALL":
        params["plant_id"] = f"eq.{plant_id}"
    rows, _ = _request_json(session, "v_p3_vs_stock_with_bom", params=params)
    if isinstance(rows, list) and rows and rows[0].get("tanggal"):
        return str(rows[0]["tanggal"])
    raise RuntimeError("Could not determine latest P3 date from v_p3_vs_stock_with_bom")


def fetch_p3_confirmations(
    session: requests.Session,
    tanggal: Optional[str] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    plant_id: Optional[str] = None,
) -> tuple[list[dict[str, Any]], Optional[int]]:
    """Fetch P3 confirmation summary records from /rest/v1/p3_confirmations."""
    params: dict[str, Any] = {
        "select": "*",
        "order": "tanggal.desc,updated_at.desc.nullslast,created_at.desc",
    }
    if tanggal:
        params["tanggal"] = f"eq.{tanggal}"
    else:
        if date_from and date_to:
            params["and"] = f"(tanggal.gte.{date_from},tanggal.lte.{date_to})"
        elif date_from:
            params["tanggal"] = f"gte.{date_from}"
        elif date_to:
            params["tanggal"] = f"lte.{date_to}"
    if plant_id and plant_id.upper() != "ALL":
        params["plant_id"] = f"eq.{plant_id}"
    return _fetch_all_pages(session, "p3_confirmations", params=params)


def fetch_p3_confirmation_entries(
    session: requests.Session,
    tanggal: Optional[str] = None,
    dates: Optional[list[str]] = None,
    plant_id: Optional[str] = None,
) -> tuple[list[dict[str, Any]], Optional[int]]:
    """Fetch active multi-area/PIC confirmation entries from /rest/v1/p3_confirmation_entries."""
    params: dict[str, Any] = {
        "select": "*",
        "deleted_at": "is.null",
        "order": "created_at.asc",
    }
    if tanggal:
        params["tanggal"] = f"eq.{tanggal}"
    elif dates:
        params["tanggal"] = f"in.({','.join(dates)})"
    if plant_id and plant_id.upper() != "ALL":
        params["plant_id"] = f"eq.{plant_id}"
    return _fetch_all_pages(session, "p3_confirmation_entries", params=params)


def fetch_p3_uploads(
    session: requests.Session,
    tanggal: Optional[str] = None,
    dates: Optional[list[str]] = None,
    plant_id: Optional[str] = None,
) -> list[dict[str, Any]]:
    """Fetch raw PPIC P3 upload rows (timestamps, uploader, SO/P3 numbers) from /rest/v1/p3."""
    select_cols = (
        "p3_id,p3_no,so_number,so_item,kode_material,customer_code,"
        "tanggal,plant_id,p3_qty,loo_qty,uploaded_by,uploaded_at,created_at"
    )
    all_rows: list[dict[str, Any]] = []
    date_batches = [dates[i : i + 8] for i in range(0, len(dates), 8)] if dates else [None]

    for batch in date_batches:
        params: dict[str, Any] = {"select": select_cols, "order": "tanggal.desc,created_at.asc"}
        if tanggal:
            params["tanggal"] = f"eq.{tanggal}"
        elif batch:
            params["tanggal"] = f"in.({','.join(batch)})"
        if plant_id and plant_id.upper() != "ALL":
            params["plant_id"] = f"eq.{plant_id}"
        rows, _ = _fetch_all_pages(session, "p3", params=params)
        all_rows.extend(rows)

    return all_rows


def fetch_p3_vs_stock(
    session: requests.Session,
    tanggal: Optional[str] = None,
    dates: Optional[list[str]] = None,
    plant_id: Optional[str] = None,
) -> list[dict[str, Any]]:
    """Fetch P3 plan vs stock & BOM rows from /rest/v1/v_p3_vs_stock_with_bom."""
    all_rows: list[dict[str, Any]] = []
    date_batches = [dates[i : i + 8] for i in range(0, len(dates), 8)] if dates else [None]

    for batch in date_batches:
        params: dict[str, Any] = {"select": "*", "order": "tanggal.desc,customer.asc,kode_material.asc"}
        if tanggal:
            params["tanggal"] = f"eq.{tanggal}"
        elif batch:
            params["tanggal"] = f"in.({','.join(batch)})"
        if plant_id and plant_id.upper() != "ALL":
            params["plant_id"] = f"eq.{plant_id}"
        rows, _ = _fetch_all_pages(session, "v_p3_vs_stock_with_bom", params=params)
        all_rows.extend(rows)

    return all_rows


def fetch_material_family_setup(session: requests.Session) -> list[dict[str, Any]]:
    """Fetch material-to-family mappings from /rest/v1/material_family_setup."""
    rows, _ = _fetch_all_pages(
        session,
        "material_family_setup",
        params={"select": "kode_material,family_name,customer_code"},
    )
    return rows


def fetch_master_customers(session: requests.Session) -> list[dict[str, Any]]:
    """Fetch customer code-to-name mappings from /rest/v1/master_customer."""
    rows, _ = _fetch_all_pages(
        session,
        "master_customer",
        params={"select": "customer_code,customer_name,customer_short_name,customer_status"},
    )
    return rows


def _parse_iso_ms(ts: Optional[str]) -> Optional[float]:
    if not ts:
        return None
    try:
        dt = datetime.fromisoformat(ts.replace("Z", "+00:00"))
        return dt.timestamp() * 1000.0
    except ValueError:
        return None


def compute_lead_time_minutes(start_ts: Optional[str], end_ts: Optional[str]) -> Optional[int]:
    """Match frontend Ve(start, end): max(0, round((end_ms - start_ms) / 60000))."""
    s_ms = _parse_iso_ms(start_ts)
    e_ms = _parse_iso_ms(end_ts)
    if s_ms is None or e_ms is None:
        return None
    return max(0, round((e_ms - s_ms) / 60000.0))


def compute_qty_status(act_fg: Optional[float], p3_pcs: Optional[float]) -> str:
    """Match frontend status: PASS, MINUS, OVER, or NO DATA."""
    if act_fg is None:
        return "NO DATA"
    p3_val = float(p3_pcs or 0)
    act_val = float(act_fg)
    if act_val == p3_val:
        return "PASS"
    return "MINUS" if act_val < p3_val else "OVER"


def build_p3_confirmation_records(
    confirmations: list[dict[str, Any]],
    entries: list[dict[str, Any]],
    p3_uploads: list[dict[str, Any]],
    stock_rows: list[dict[str, Any]],
    family_setup: list[dict[str, Any]],
    customers: list[dict[str, Any]],
    include_unconfirmed_from_stock: bool = False,
) -> list[dict[str, Any]]:
    """Join confirmations, entries, PPIC upload metadata, and stock/BOM rows."""
    cust_name_by_code: dict[str, str] = {}
    cust_short_by_name: dict[str, str] = {}
    for c in customers:
        code = str(c.get("customer_code") or "").strip()
        name = str(c.get("customer_name") or "").strip()
        short = str(c.get("customer_short_name") or "").strip()
        if code and name:
            cust_name_by_code[code] = name
        if name and short:
            cust_short_by_name[name] = short

    fam_by_cust_mat: dict[str, str] = {}
    fam_by_mat: dict[str, str] = {}
    for f in family_setup:
        mat = str(f.get("kode_material") or "").strip()
        fam = str(f.get("family_name") or "").strip()
        ccode = str(f.get("customer_code") or "").strip()
        if mat and fam:
            fam_by_mat[mat] = fam
            if ccode:
                fam_by_cust_mat[f"{ccode}__{mat}"] = fam

    # Index PPIC p3 upload metadata by (tanggal, material_or_family, customer, plant_id)
    upload_meta: dict[tuple[str, str, str, str], dict[str, Any]] = {}
    upload_meta_fallback: dict[tuple[str, str, str], dict[str, Any]] = {}

    for row in p3_uploads:
        tgl = str(row.get("tanggal") or "")
        plant = str(row.get("plant_id") or "1105")
        raw_mat = str(row.get("kode_material") or "").strip()
        ccode = str(row.get("customer_code") or "").strip()
        mat_key = fam_by_cust_mat.get(f"{ccode}__{raw_mat}") or fam_by_mat.get(raw_mat) or raw_mat
        cname = cust_name_by_code.get(ccode) or ccode or "-"
        up_at = row.get("uploaded_at") or row.get("created_at")
        up_by = row.get("uploaded_by")
        p3_qty = float(row.get("p3_qty") or 0)
        loo_raw = row.get("loo_qty")
        loo_val = float(loo_raw) if loo_raw is not None and str(loo_raw).strip() != "" else p3_qty

        for key_tuple, store in [
            ((tgl, mat_key, cname, plant), upload_meta),
            ((tgl, mat_key, plant), upload_meta_fallback),
        ]:
            cur = store.get(key_tuple)
            if not cur:
                cur = {
                    "uploaded_at": up_at,
                    "uploaded_by": up_by,
                    "loo_qty": 0.0,
                    "p3_qty_sum": 0.0,
                    "p3_nos": set(),
                    "so_numbers": set(),
                }
                store[key_tuple] = cur
            else:
                cur_ms = _parse_iso_ms(cur["uploaded_at"])
                new_ms = _parse_iso_ms(up_at)
                if new_ms is not None and (cur_ms is None or new_ms < cur_ms):
                    cur["uploaded_at"] = up_at
                    if up_by:
                        cur["uploaded_by"] = up_by
                elif not cur["uploaded_by"] and up_by:
                    cur["uploaded_by"] = up_by

            cur["loo_qty"] += loo_val
            cur["p3_qty_sum"] += p3_qty
            if row.get("p3_no"):
                cur["p3_nos"].add(str(row["p3_no"]))
            if row.get("so_number"):
                so = str(row["so_number"])
                so_item = row.get("so_item")
                cur["so_numbers"].add(f"{so}-{so_item}" if so_item else so)

    # Index entries by (tanggal, kode_material, customer, plant_id)
    entries_map: dict[tuple[str, str, str, str], list[dict[str, Any]]] = {}
    for ent in entries:
        key_tuple = (
            str(ent.get("tanggal") or ""),
            str(ent.get("kode_material") or ""),
            str(ent.get("customer") or "-"),
            str(ent.get("plant_id") or "1105"),
        )
        entries_map.setdefault(key_tuple, []).append(ent)

    # Index stock/BOM view rows
    stock_map: dict[tuple[str, str, str, str], dict[str, Any]] = {}
    for st in stock_rows:
        key_tuple = (
            str(st.get("tanggal") or ""),
            str(st.get("kode_material") or ""),
            str(st.get("customer") or "-"),
            str(st.get("plant_id") or "1105"),
        )
        stock_map[key_tuple] = st

    # Index confirmations
    conf_map: dict[tuple[str, str, str, str], dict[str, Any]] = {}
    for cf in confirmations:
        key_tuple = (
            str(cf.get("tanggal") or ""),
            str(cf.get("kode_material") or ""),
            str(cf.get("customer") or "-"),
            str(cf.get("plant_id") or "1105"),
        )
        conf_map[key_tuple] = cf

    if include_unconfirmed_from_stock:
        ordered_keys = list(stock_map.keys())
        for k in conf_map:
            if k not in stock_map:
                ordered_keys.append(k)
    else:
        ordered_keys = list(conf_map.keys())

    records: list[dict[str, Any]] = []
    for key_tuple in ordered_keys:
        tgl, mat, cname, plant = key_tuple
        cf = conf_map.get(key_tuple) or {}
        st = stock_map.get(key_tuple) or {}
        row_entries = entries_map.get(key_tuple, [])
        up = (
            upload_meta.get(key_tuple)
            or upload_meta_fallback.get((tgl, mat, plant))
            or {}
        )

        # Aggregate entries if present, else fall back to p3_confirmations summary
        if row_entries:
            act_fg: Optional[float] = sum(float(e.get("act_fg") or 0) for e in row_entries)
            areas = [str(e["area"]).strip() for e in row_entries if str(e.get("area") or "").strip()]
            problems = [
                str(e["problem"]).strip()
                for e in row_entries
                if str(e.get("problem") or "").strip()
            ]
            pics = list(
                dict.fromkeys(
                    str(e.get("pic") or e.get("updated_by") or "").strip()
                    for e in row_entries
                    if str(e.get("pic") or e.get("updated_by") or "").strip()
                )
            )
            area = ", ".join(dict.fromkeys(areas))
            problem = " | ".join(dict.fromkeys(problems))
            pic = ", ".join(pics)
            latest_entry = max(
                row_entries,
                key=lambda e: _parse_iso_ms(e.get("updated_at") or e.get("created_at")) or 0.0,
            )
            updated_at = latest_entry.get("updated_at") or cf.get("updated_at")
            updated_by = pic or cf.get("updated_by")
        else:
            raw_act = cf.get("act_fg")
            act_fg = float(raw_act) if raw_act is not None else None
            area = str(cf.get("area") or "")
            problem = str(cf.get("problem") or "")
            pic = str(cf.get("pic") or "")
            updated_at = cf.get("updated_at")
            updated_by = cf.get("updated_by") or (pic or None)

        p3_pcs = float(st["p3_pcs"]) if st.get("p3_pcs") is not None else up.get("p3_qty_sum")
        p3_kg = float(st["p3_kg"]) if st.get("p3_kg") is not None else None
        loo_qty = up.get("loo_qty") if up else p3_pcs

        uploaded_at = up.get("uploaded_at")
        uploaded_by = up.get("uploaded_by")
        confirmed_at = cf.get("confirmed_at")

        lt1 = compute_lead_time_minutes(uploaded_at, updated_at)
        lt2 = compute_lead_time_minutes(updated_at, confirmed_at)
        lt_tot = compute_lead_time_minutes(uploaded_at, confirmed_at)

        stock_fg = float(st.get("stock_fg_pcs") or st.get("raw_stock_fg_pcs") or 0) if st else None
        stock_wip = float(st.get("stock_wip_pcs") or 0) if st else None
        total_stock = (
            (stock_fg + stock_wip)
            if (stock_fg is not None and stock_wip is not None)
            else None
        )

        record_id = cf.get("id") or f"{tgl}__{mat}__{cname}__{plant}"
        records.append(
            {
                "id": record_id,
                "tanggal": tgl,
                "plant_id": plant,
                "customer": cname,
                "customer_short_name": st.get("customer_short_name")
                or cust_short_by_name.get(cname),
                "kode_material": mat,
                "material_name": st.get("material_name") or mat,
                "material_kategori": st.get("material_kategori"),
                "p3_nos": sorted(up.get("p3_nos", set())),
                "so_numbers": sorted(up.get("so_numbers", set())),
                "p3_pcs": p3_pcs,
                "p3_kg": p3_kg,
                "loo_qty": loo_qty,
                "stock_fg_pcs": stock_fg,
                "stock_wip_pcs": stock_wip,
                "total_stock_pcs": total_stock,
                "act_fg": act_fg,
                "status": compute_qty_status(act_fg, p3_pcs) if p3_pcs is not None else (
                    "PASS" if act_fg is not None else "NO DATA"
                ),
                "area": area or None,
                "problem": problem or None,
                "keterangan": cf.get("keterangan") or None,
                "confirm_status": cf.get("confirm_status")
                if cf.get("confirm_status") in ("YES", "NO")
                else None,
                "confirm_remark": cf.get("confirm_remark") or None,
                "confirmed_by": cf.get("confirmed_by"),
                "confirmed_at": confirmed_at,
                "uploaded_by": uploaded_by,
                "uploaded_at": uploaded_at,
                "pic": pic or None,
                "updated_by": updated_by,
                "updated_at": updated_at,
                "lead_time_upload_to_act_min": lt1,
                "lead_time_act_to_confirm_min": lt2,
                "lead_time_total_min": lt_tot,
                "entries_count": len(row_entries),
                "entries": row_entries,
            }
        )

    return records


def filter_and_sort_records(
    records: list[dict[str, Any]],
    customer: Optional[str] = None,
    status: Optional[str] = None,
    confirm_status: Optional[str] = None,
    search: Optional[str] = None,
    sort_by: str = "tanggal",
    descending: bool = True,
    offset: int = 0,
    limit: Optional[int] = None,
) -> list[dict[str, Any]]:
    """Apply client-side customer, status, search, sorting, and pagination filters."""
    filtered = records

    if customer:
        q = customer.strip().lower()
        filtered = [
            r
            for r in filtered
            if q in (r.get("customer") or "").lower()
            or q in (r.get("customer_short_name") or "").lower()
        ]

    if status:
        s_upper = status.strip().upper()
        filtered = [r for r in filtered if (r.get("status") or "").upper() == s_upper]

    if confirm_status:
        c_upper = confirm_status.strip().upper()
        filtered = [
            r for r in filtered if (r.get("confirm_status") or "").upper() == c_upper
        ]

    if search:
        term = search.strip().lower()
        searchable_fields = (
            "kode_material",
            "material_name",
            "material_kategori",
            "customer",
            "customer_short_name",
            "area",
            "problem",
            "pic",
            "confirmed_by",
            "uploaded_by",
            "confirm_remark",
        )
        filtered = [
            r
            for r in filtered
            if any(term in str(r.get(f) or "").lower() for f in searchable_fields)
            or any(term in x.lower() for x in (r.get("p3_nos") or []))
            or any(term in x.lower() for x in (r.get("so_numbers") or []))
        ]

    def sort_key(r: dict[str, Any]) -> tuple[int, Any]:
        val = r.get(sort_by)
        if val is None:
            return (1, "")
        return (0, val)

    filtered = sorted(filtered, key=sort_key, reverse=descending)

    if offset > 0:
        filtered = filtered[offset:]
    if limit is not None:
        filtered = filtered[:limit]
    return filtered


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Fetch SMART PPIC P3 Confirmation & Lead-Time records."
    )
    parser.add_argument("--date", help="Exact P3 date (YYYY-MM-DD); includes unconfirmed rows")
    parser.add_argument("--latest", action="store_true", help="Use latest available P3 date")
    parser.add_argument("--date-from", help="Start P3 date (YYYY-MM-DD)")
    parser.add_argument("--date-to", help="End P3 date (YYYY-MM-DD)")
    parser.add_argument("--plant-id", default="ALL", help="Plant ID (e.g. 1105 or ALL)")
    parser.add_argument("--customer", help="Filter by customer name or short name")
    parser.add_argument("--status", choices=["PASS", "MINUS", "OVER", "NO DATA"])
    parser.add_argument("--confirm-status", choices=["YES", "NO"])
    parser.add_argument("--search", help="Search material, customer, area, PIC, SO/P3 no")
    parser.add_argument("--sort", default="tanggal", help="Field to sort by (default: tanggal)")
    parser.add_argument("--asc", action="store_true", help="Sort ascending instead of descending")
    parser.add_argument("--limit", type=int, help="Max records to output")
    parser.add_argument("--offset", type=int, default=0, help="Offset into sorted records")
    return parser.parse_args()


def main() -> int:
    load_dotenv()
    api_key = os.environ.get("SPINDO_SUPABASE_KEY", "").strip()
    if not api_key:
        print("Error: SPINDO_SUPABASE_KEY is not set in .env or environment.", file=sys.stderr)
        return 1

    args = parse_args()
    session = create_session(api_key)

    target_date = args.date
    if args.latest:
        target_date = get_latest_p3_date(session, plant_id=args.plant_id)
        print(f"Latest P3 date: {target_date}", file=sys.stderr)

    confirmations, conf_total = fetch_p3_confirmations(
        session,
        tanggal=target_date,
        date_from=args.date_from,
        date_to=args.date_to,
        plant_id=args.plant_id,
    )

    if target_date:
        dates_to_fetch = [target_date]
    else:
        dates_to_fetch = sorted({str(c["tanggal"]) for c in confirmations if c.get("tanggal")})

    entries, _ = fetch_p3_confirmation_entries(
        session,
        tanggal=target_date,
        dates=None if target_date else dates_to_fetch,
        plant_id=args.plant_id,
    )

    if dates_to_fetch:
        p3_uploads = fetch_p3_uploads(
            session,
            tanggal=target_date,
            dates=None if target_date else dates_to_fetch,
            plant_id=args.plant_id,
        )
        stock_rows = fetch_p3_vs_stock(
            session,
            tanggal=target_date,
            dates=None if target_date else dates_to_fetch,
            plant_id=args.plant_id,
        )
    else:
        p3_uploads = []
        stock_rows = []

    family_setup = fetch_material_family_setup(session)
    customers = fetch_master_customers(session)

    records = build_p3_confirmation_records(
        confirmations=confirmations,
        entries=entries,
        p3_uploads=p3_uploads,
        stock_rows=stock_rows,
        family_setup=family_setup,
        customers=customers,
        include_unconfirmed_from_stock=bool(target_date),
    )

    result = filter_and_sort_records(
        records,
        customer=args.customer,
        status=args.status,
        confirm_status=args.confirm_status,
        search=args.search,
        sort_by=args.sort,
        descending=not args.asc,
        offset=args.offset,
        limit=args.limit,
    )

    lt1_vals = [r["lead_time_upload_to_act_min"] for r in result if r["lead_time_upload_to_act_min"] is not None]
    lt2_vals = [r["lead_time_act_to_confirm_min"] for r in result if r["lead_time_act_to_confirm_min"] is not None]
    tot_vals = [r["lead_time_total_min"] for r in result if r["lead_time_total_min"] is not None]
    avg_lt1 = round(sum(lt1_vals) / len(lt1_vals), 1) if lt1_vals else None
    avg_lt2 = round(sum(lt2_vals) / len(lt2_vals), 1) if lt2_vals else None
    avg_tot = round(sum(tot_vals) / len(tot_vals), 1) if tot_vals else None

    print(
        f"Fetched {len(result)} records (confirmations total={conf_total}, "
        f"entries={len(entries)}, p3_uploads={len(p3_uploads)}, stock_rows={len(stock_rows)}). "
        f"Avg LT1={avg_lt1}m ({len(lt1_vals)}), LT2={avg_lt2}m ({len(lt2_vals)}), TOT={avg_tot}m ({len(tot_vals)}).",
        file=sys.stderr,
    )
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
