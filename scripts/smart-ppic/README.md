# SMART PPIC — P3 Confirmation & Lead-Time API Client

Python client for the private Supabase PostgREST APIs behind `https://smart-ppic.spindo.my.id/#/p3-confirmation`.

## Discovered Endpoints

All endpoints are served under `https://smart-ppic.spindo.my.id/rest/v1` using Supabase PostgREST authentication (`apikey` and `Authorization: Bearer <token>`):

| Endpoint | Method | Purpose |
| :--- | :--- | :--- |
| `/rest/v1/p3_confirmations` | `GET` | Warehouse P3 confirmation summaries (`act_fg`, `confirm_status`, `confirm_remark`, `confirmed_by`, `confirmed_at`, `area`, `problem`, `pic`, `updated_by`, `updated_at`) |
| `/rest/v1/p3_confirmation_entries` | `GET` | Active (`deleted_at=is.null`) multi-area / multi-PIC confirmation line entries |
| `/rest/v1/p3` | `GET` | PPIC P3 upload records (`p3_id`, `p3_no`, `so_number`, `so_item`, `p3_qty`, `loo_qty`, `uploaded_by`, `uploaded_at`, `created_at`) |
| `/rest/v1/v_p3_vs_stock_with_bom` | `GET` | P3 plan vs. FG/WIP stock & BOM view (`p3_pcs`, `p3_kg`, `stock_fg_pcs`, `stock_wip_pcs`, `material_name`, `material_kategori`, `customer_short_name`) |
| `/rest/v1/material_family_setup` | `GET` | Material-to-family mapping used to align `p3` upload rows with `v_p3_vs_stock_with_bom` |
| `/rest/v1/master_customer` | `GET` | Customer code-to-name and short-name lookup |

## Setup

1. Install dependencies:
   ```bash
   pip install -r requirements.txt
   ```
2. Configure `.env` in the same directory as `api_client.py` (see `.env.example`):
   ```env
   SPINDO_SUPABASE_KEY=your_supabase_anon_or_jwt_key_here
   ```

## Usage

Fetch all P3 confirmation records (enriched with PPIC upload timestamps, SO/P3 numbers, stock, entries, and LT1/LT2/Total lead times) as JSON on `stdout`:

```bash
python api_client.py
```

Filter by date (includes unconfirmed `NO DATA` rows from `v_p3_vs_stock_with_bom`), plant, customer, status, search, sorting, and pagination:

```bash
# Latest available P3 date for plant 1105
python api_client.py --latest --plant-id 1105

# Specific date
python api_client.py --date 2027-01-07 --plant-id 1105

# Date range, status, and search
python api_client.py --date-from 2026-12-01 --date-to 2026-12-31 --status MINUS --search YAMAHA --limit 50
```

## Field Notes

- **`uploaded_at` / `uploaded_by`**: Earliest PPIC upload timestamp (`p3.uploaded_at` falling back to `p3.created_at`) across matching `p3` rows.
- **`confirmed_at` / `confirmed_by`**: Warehouse confirmation timestamp and user from `p3_confirmations`.
- **`lead_time_upload_to_act_min` (LT1)**: Rounded minutes between `uploaded_at` and `updated_at` (minimum 0).
- **`lead_time_act_to_confirm_min` (LT2)**: Rounded minutes between `updated_at` and `confirmed_at` (minimum 0).
- **`lead_time_total_min` (TOT)**: Rounded minutes between `uploaded_at` and `confirmed_at` (minimum 0).
- **`stock_wip_pcs`**: Total converted WIP from `v_p3_vs_stock_with_bom.stock_wip_pcs` (`converted_wip_lt_pcs + converted_wip_st_pcs`).
- **`keterangan`**: Always `null` in observed records (`0/765` filled); the UI primarily uses `problem` and `confirm_remark`.

## Permission and limits

- **Permission**: Reads P3 confirmation, PPIC upload, and stock/BOM tables exposed by the site's PostgREST API using the application's Supabase key; whether the user owns the site or has its written permission is to confirm before you run it.
- **Terms and robots.txt**: `https://smart-ppic.spindo.my.id/robots.txt` was requested on 2026-12-31 and returned the SPA HTML fallback (`200 OK`, no `robots.txt` rules or `Crawl-delay`); no terms-of-service link was observed on the site.
- **Pace**: `REQUEST_DELAY_SEC = 0.05` (50 ms) between requests, `PAGE_SIZE = 1000`, and `MAX_PAGES = 100` per table in `api_client.py`.
- **When it stops**: Raises an error and exits non-zero on `401`, `403`, or any `4xx`/`5xx` after retries; on `429`, waits `Retry-After` seconds (default `5.0`s) up to `MAX_RETRIES = 3`.
- **How it presents itself**: Sends `User-Agent: api-client/1.0` with no personal or company contact details.
- **What it changes**: It only reads (`GET` requests only; no `POST`/`PATCH`/`DELETE` calls).
- **Personal data**: Returns operator/staff names (`uploaded_by`, `pic`, `updated_by`, `confirmed_by`); how long to keep them is to be decided by the user.
