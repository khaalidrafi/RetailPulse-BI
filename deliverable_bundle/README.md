# E-Commerce Sales, Retention & Growth Analytics

End-to-end data cleaning, executive reporting, and interactive BI dashboard pipeline for annual online retail line-item transactions (`541,909` raw rows → `524,878` validated commercial records across `38` countries and `3,922` SKUs).

## Project Structure

```text
ecommerce-sales-analytics/
├── README.md                   # Project setup, methodology, and deliverables guide
├── requirements.txt            # Python package dependencies
├── main.py                     # Reproducible CLI pipeline (clean CSV + JSON + PDF + HTML)
├── ecommerce_analysis.ipynb    # Interactive Jupyter Notebook with exploratory & visual outputs
├── ecommerce_dashboard.html    # Self-contained client dashboard (open directly in Chrome/Edge)
├── executive_summary.pdf       # 4-page plain-English executive summary & 5 recommendations
├── dashboard_data.json         # Pre-aggregated JSON metrics powering the dashboard
└── data/
    └── .gitkeep                # Place raw CSV/ZIP or cleaned_retail_data.csv here
```

## Quick Start

### 1. Open the Interactive Dashboard Immediately
Double-click **`ecommerce_dashboard.html`** in Chrome, Edge, or Firefox. All aggregated data is embedded directly in the HTML file—no local web server or CORS configuration is required.

### 2. Re-Run the Python Pipeline (Optional)
1. Create a virtual environment and install dependencies:
   ```bash
   python -m venv .venv
   source .venv/bin/activate        # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   ```
2. Place your raw retail export (`e-commerce-data.zip` or `online_retail.csv`) in `data/`.
3. Run the reproducible script or Jupyter Notebook:
   ```bash
   python main.py --input data/e-commerce-data.zip --output-dir .
   ```
   Or launch Jupyter:
   ```bash
   jupyter notebook ecommerce_analysis.ipynb
   ```

## Data Cleaning Rules Applied

| Step | Rule | Rows Impacted | Rationale |
| --- | --- | --- | --- |
| Encoding | `ISO-8859-1` | 541,909 raw rows | Safely parses UK/EU currency symbols and extended Latin descriptions |
| Deduplication | `drop_duplicates()` | 5,268 exact duplicates removed | Eliminates duplicate line-item exports |
| Cancellations | `Quantity > 0` & non-`'C'` `InvoiceNo` | 9,288 `'C'` invoices excluded | Removes credit notes and reversed orders |
| Invalid Entries | `Quantity > 0` & `UnitPrice > 0.0` | 10,624 qty ≤ 0 · 2,517 price ≤ 0 | Filters damaged write-offs, free samples, and adjustment lines |
| Guest Checkouts | Missing `CustomerID` → `'Guest'` | 135,080 raw rows (1,428 clean orders) | Retains £1,754,901.91 in commercial totals while isolating `'Guest'` from tracked VIP/repeat retention metrics |

## Key Findings Summary

- **Commercial Baseline:** **£10,642,110.80** net sales across **19,960** unique orders (**£533.17** AOV) and **5,572,420** units sold.
- **Seasonality & Peak Windows:** Q4 surge peaks in November 2011 (**£1,503,866.78**). **92.42%** of revenue occurs Monday–Friday (zero Saturday orders), with **83.63%** landing between `09:00` and `15:00`.
- **Geographic Mix:** UK generates **84.59%** (`£9,001,744.09`), while 37 international markets contribute **15.41%** (`£1,640,366.71`) at a **69% higher AOV (£845.11)**, led by Netherlands, EIRE, Germany, France, and Australia.
- **Retention & VIPs:** Among **4,338** identified customers, **2,845** repeat buyers (`65.58%`) drive **93.09%** of identified revenue (`£8,273,219.33`), while **602** repeat accounts (`£676.3k` historical spend) have been inactive for >90 days.
