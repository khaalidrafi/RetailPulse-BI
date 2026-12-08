# E-Commerce Sales, Retention & Growth Analytics

End-to-end data cleaning, executive reporting, and interactive BI dashboard pipeline for annual online retail line-item transactions (`541,909` raw rows → `524,878` validated commercial records across `38` countries and `3,922` SKUs, Dec 1 2010 – Dec 9 2011).

> **Single source of truth:** every number in the dashboard, the executive summary and the notebook is
> reconciled 100% against `data/cleaned_retail_data.csv` (verified by the deterministic assertions in
> `ecommerce_analysis.ipynb` — see the *Reconciliation Gate* appendix cell).

## Project Structure

```text
RetailPulse-BI/
├── README.md                   # This guide: methodology, metrics, quick start
├── requirements.txt            # Pinned Python dependencies for the notebook/pipeline
├── .gitignore
├── main.py                     # Raw-export -> cleaned CSV -> executive PDF pipeline (CLI)
├── ecommerce_dashboard.html    # Deliverable 1 — standalone dashboard (open directly, works offline)
├── executive_summary.pdf       # Deliverable 2 — 5-minute executive report
├── ecommerce_analysis.ipynb    # Deliverable 3a — reproducible EDA + cleaning gate
├── data/
│   └── cleaned_retail_data.csv # Deliverable 3b — cleaned dataset (524,878 rows)
└── ai-playbook-app/            # Optional add-on: React + Gemini AI strategic playbook app
    └── README.md               # App setup, security notes, API-key handling
```

## Quick Start

### 1. Open the Interactive Dashboard Immediately
Double-click **`ecommerce_dashboard.html`** in Chrome, Edge, or Firefox — no server, no internet needed.
Everything (data payload **and** Plotly.js) is embedded in the single file, so it works offline via `file://`.

**Filters:** Quarter (`All / Q1 / Q2 / Q3 / Q4` — calendar quarters, Dec 2010 counts as Q4) ×
Market (`All Markets / United Kingdom / International Ex-UK / top 8 individual countries`).
All five KPI cards and all five charts recompute from the embedded filter cube.

### 2. Re-Run the Analysis
1. Create a virtual environment and install pinned dependencies:
   ```bash
   python -m venv .venv
   source .venv/bin/activate        # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   ```
2. The cleaned dataset ships in `data/cleaned_retail_data.csv` — open the notebook directly:
   ```bash
   jupyter notebook ecommerce_analysis.ipynb
   ```
   It re-derives every headline metric from the CSV and hard-fails (assertions) if anything drifts.
   The appendix cell also extracts the JSON payload embedded inside `ecommerce_dashboard.html`
   and cross-checks it, so notebook, dashboard and PDF can never silently disagree.
3. To rebuild the deliverables from a raw client export (CSV or ZIP):
   ```bash
   python main.py --input path/to/e-commerce-data.zip --output-dir .
   ```

## Data Cleaning Rules Applied

| Step | Rule | Result on the reference export | Rationale |
| --- | --- | --- | --- |
| Cancellations | Drop `InvoiceNo` starting with `'C'` | 0 remaining (verified by assertion) | Removes credit notes and reversed orders |
| Invalid Entries | `Quantity > 0` and `UnitPrice > 0` | 0 violations remaining | Filters damaged write-offs, free samples, adjustment lines |
| Missing IDs | `CustomerID` must be present | 0 nulls; 132,186 line-items carry the `Guest` sentinel | Retains £1,754,901.91 in commercial totals while isolating anonymous buyers from customer-grain metrics |
| Guest Checkouts | Kept in revenue/order totals, excluded from retention & VIPs | 1,428 orders at £1,228.92 AOV | Prevents 1,428 anonymous orders from masquerading as one giant "customer" |

**Verified cleaning state:** `524,878` rows · `19,960` orders · `4,338` identified customers · `0` cancellations · `0` null IDs · `0` non-positive quantities/prices.

## Key Findings Summary (all reconciled against the CSV)

- **Commercial Baseline:** **£10,642,110.80** net sales across **19,960** unique orders (**£533.17** AOV) and **5,572,420** units sold.
- **Seasonality & Peak Windows:** Q4 surge peaks in November 2011 (**£1,503,866.78**). **92.42%** of revenue occurs Monday–Friday (zero Saturday orders), with **83.63%** landing between `09:00` and `15:00`.
- **Geographic Mix:** UK generates **84.59%** (`£9,001,744.09`), while 37 international markets contribute **15.41%** (`£1,640,366.71`) at a **69% higher AOV (£845.11)**, led by Netherlands, EIRE, Germany, France, and Australia.
- **Retention & VIPs:** Among **4,338** identified customers, **2,845** repeat buyers (`65.58%`) drive **93.09%** of identified revenue (`£8,273,219.33`), while **602** repeat accounts (`£676.3k` historical spend) have been inactive for >90 days — including 193 accounts worth ≥£1,000 (`£468.7k`).
- **Guest Blind Spot:** 1,428 anonymous checkouts = **£1,754,901.91 (16.49% of revenue)** at **£1,228.92 AOV** — capture IDs at checkout.

## Metric Definitions

| Metric | Definition |
| --- | --- |
| Net Sales | Σ `Quantity × UnitPrice` over all validated rows (incl. Guest) |
| Unique Orders | Distinct `InvoiceNo` (incl. Guest) |
| AOV | Net Sales ÷ Unique Orders |
| Identified Customers | Non-`Guest` `CustomerID` count |
| Repeat Buyer | Identified customer with ≥ 2 distinct invoices within the selected view |
| Days Inactive | Measured to `2011-12-10` (max invoice date + 1) |
| Non-merch SKUs | `DOT, POST, M, AMAZONFEE, BANK CHARGES, CRUK, S, D, B` — postage, manual adjustments, fees |

## Optional Add-On: AI Strategic Playbook App

`ai-playbook-app/` contains a self-contained React + Express web app that renders the same analytics
and generates **Gemini AI strategic recommendations** (anchored to this project's client priorities:
SKU bundling, inventory focus, win-back campaigns, VIP retention, international growth).

- The app aggregates every metric **live from `data/cleaned_retail_data.csv` at server startup** —
  it consumes the exact same reference file as the notebook, so there is no second data copy.
- **No API keys are committed.** The Gemini key is read from the `GEMINI_API_KEY` environment
  variable (see `ai-playbook-app/.env.example`); the only config file checked in is the public
  Firebase web-client config. See `ai-playbook-app/README.md` for setup and the security notes.
