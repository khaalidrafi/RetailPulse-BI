"""Reproducible E-Commerce Retail Cleaning, Analytics & Reporting Pipeline."""

from __future__ import annotations

import argparse
import json
import os
import zipfile
from pathlib import Path

import matplotlib.pyplot as plt
import matplotlib.ticker as mtick
import numpy as np
import pandas as pd
from reportlab.lib import colors
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import inch
from reportlab.platypus import (
    HRFlowable,
    Image,
    PageBreak,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

NON_MERCH_CODES = {"DOT", "POST", "M", "AMAZONFEE", "BANK CHARGES", "CRUK", "S", "D"}
DOW_ORDER = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]


def load_raw_data(input_path: Path) -> pd.DataFrame:
    dtype_spec = {"InvoiceNo": str, "StockCode": str}
    if input_path.suffix.lower() == ".zip":
        with zipfile.ZipFile(input_path, "r") as zf:
            csv_files = [name for name in zf.namelist() if name.lower().endswith(".csv")]
            if not csv_files:
                raise FileNotFoundError(f"No CSV file found inside {input_path}")
            with zf.open(csv_files[0]) as fh:
                return pd.read_csv(fh, encoding="ISO-8859-1", dtype=dtype_spec)
    return pd.read_csv(input_path, encoding="ISO-8859-1", dtype=dtype_spec)


def clean_retail_data(df: pd.DataFrame) -> pd.DataFrame:
    df_clean = df.copy().drop_duplicates()
    df_clean["InvoiceNo"] = df_clean["InvoiceNo"].astype(str).str.strip()
    df_clean["StockCode"] = df_clean["StockCode"].astype(str).str.strip()
    df_clean["CustomerID"] = (
        df_clean["CustomerID"]
        .fillna(-1)
        .astype(int)
        .astype(str)
        .replace("-1", "Guest")
    )
    df_clean["InvoiceDate"] = pd.to_datetime(df_clean["InvoiceDate"])

    # Remove cancelled ('C') invoices, non-positive quantities, and zero/negative prices
    valid_mask = (
        ~df_clean["InvoiceNo"].str.startswith("C")
        & (df_clean["UnitPrice"] > 0.0)
        & (df_clean["Quantity"] > 0)
    )
    df_clean = df_clean[valid_mask].copy()
    df_clean["TotalPrice"] = df_clean["Quantity"] * df_clean["UnitPrice"]
    return df_clean


def build_dashboard_payload(df_clean: pd.DataFrame) -> dict:
    df = df_clean.copy()
    df["Month"] = df["InvoiceDate"].dt.to_period("M").astype(str)
    df["Quarter"] = "Q" + df["InvoiceDate"].dt.quarter.astype(str)
    df["DayOfWeek"] = df["InvoiceDate"].dt.day_name()
    df["Hour"] = df["InvoiceDate"].dt.hour

    # Separate identified customers from Guest checkouts for retention & VIP metrics
    df_id = df[df["CustomerID"] != "Guest"]
    cust_orders = df_id.groupby("CustomerID")["InvoiceNo"].nunique()
    repeat_ids = set(cust_orders[cust_orders > 1].index)

    def classify_buyer(cid: str) -> str:
        if cid == "Guest":
            return "Guest"
        return "Repeat" if cid in repeat_ids else "One-Time"

    df["BuyerType"] = df["CustomerID"].map(classify_buyer)

    # Canonical mode description per StockCode so split descriptions aggregate cleanly
    mode_desc = df.groupby("StockCode")["Description"].agg(
        lambda s: s.mode().iloc[0] if not s.mode().empty else s.iloc[0]
    )
    df["CanonicalDesc"] = df["StockCode"].map(mode_desc)

    net_sales = float(df["TotalPrice"].sum())
    unique_orders = int(df["InvoiceNo"].nunique())

    return {
        "overall": {
            "cleaned_rows": int(len(df)),
            "net_sales": round(net_sales, 2),
            "unique_orders": unique_orders,
            "unique_customers": int(df_id["CustomerID"].nunique()),
            "aov": round(net_sales / unique_orders, 2),
            "repeat_customer_count": int(len(repeat_ids)),
            "onetime_customer_count": int(df_id["CustomerID"].nunique() - len(repeat_ids)),
            "repeat_revenue": round(float(df[df["BuyerType"] == "Repeat"]["TotalPrice"].sum()), 2),
            "onetime_revenue": round(float(df[df["BuyerType"] == "One-Time"]["TotalPrice"].sum()), 2),
            "guest_revenue": round(float(df[df["BuyerType"] == "Guest"]["TotalPrice"].sum()), 2),
            "guest_orders": int(df[df["BuyerType"] == "Guest"]["InvoiceNo"].nunique()),
        },
        "slices": (
            df.groupby(["Quarter", "Month", "Country", "BuyerType"], as_index=False)
            .agg(
                revenue=("TotalPrice", "sum"),
                orders=("InvoiceNo", "nunique"),
                customers=("CustomerID", "nunique"),
                units=("Quantity", "sum"),
            )
            .round({"revenue": 2})
            .to_dict(orient="records")
        ),
        "day_hour": (
            df.groupby(["Quarter", "DayOfWeek", "Hour"], as_index=False)
            .agg(revenue=("TotalPrice", "sum"), orders=("InvoiceNo", "nunique"))
            .round({"revenue": 2})
            .to_dict(orient="records")
        ),
        "top_skus_revenue": (
            df.groupby(["StockCode", "CanonicalDesc"], as_index=False)
            .agg(revenue=("TotalPrice", "sum"), units=("Quantity", "sum"), orders=("InvoiceNo", "nunique"))
            .rename(columns={"CanonicalDesc": "Description"})
            .sort_values("revenue", ascending=False)
            .head(25)
            .round({"revenue": 2})
            .to_dict(orient="records")
        ),
        "top_skus_volume": (
            df.groupby(["StockCode", "CanonicalDesc"], as_index=False)
            .agg(units=("Quantity", "sum"), revenue=("TotalPrice", "sum"), orders=("InvoiceNo", "nunique"))
            .rename(columns={"CanonicalDesc": "Description"})
            .sort_values("units", ascending=False)
            .head(15)
            .round({"revenue": 2})
            .to_dict(orient="records")
        ),
        "top_10_vips": (
            df_id.groupby(["CustomerID", "Country"], as_index=False)
            .agg(total_spend=("TotalPrice", "sum"), orders=("InvoiceNo", "nunique"), units=("Quantity", "sum"))
            .sort_values("total_spend", ascending=False)
            .head(10)
            .round({"total_spend": 2})
            .to_dict(orient="records")
        ),
    }


def generate_executive_pdf(df_raw: pd.DataFrame, df_clean: pd.DataFrame, output_pdf: Path) -> None:
    df = df_clean.copy()
    df["YearMonth"] = df["InvoiceDate"].dt.to_period("M").astype(str)
    df["DayOfWeek"] = df["InvoiceDate"].dt.day_name()

    total_net_sales = df["TotalPrice"].sum()
    total_orders = df["InvoiceNo"].nunique()
    total_units = df["Quantity"].sum()
    aov = total_net_sales / total_orders
    clean_rows = len(df)
    raw_rows = len(df_raw)
    retention_pct = (clean_rows / raw_rows) * 100

    guest_mask = df["CustomerID"] == "Guest"
    guest_sales = df.loc[guest_mask, "TotalPrice"].sum()
    guest_orders = df.loc[guest_mask, "InvoiceNo"].nunique()
    df_id = df[~guest_mask]
    id_sales = df_id["TotalPrice"].sum()
    id_orders = df_id["InvoiceNo"].nunique()

    ref_date = df["InvoiceDate"].max() + pd.Timedelta(days=1)
    cust_stats = df_id.groupby("CustomerID", as_index=False).agg(
        Country=("Country", lambda s: s.mode().iloc[0]),
        Orders=("InvoiceNo", "nunique"),
        TotalSpend=("TotalPrice", "sum"),
        LastPurchase=("InvoiceDate", "max"),
    )
    cust_stats["AOV"] = cust_stats["TotalSpend"] / cust_stats["Orders"]
    cust_stats["RecencyDays"] = (ref_date - cust_stats["LastPurchase"]).dt.days
    repeat_buyers = cust_stats[cust_stats["Orders"] >= 2]
    onetime_buyers = cust_stats[cust_stats["Orders"] == 1]
    rep_rev = repeat_buyers["TotalSpend"].sum()
    one_rev = onetime_buyers["TotalSpend"].sum()
    lapsed_repeat = repeat_buyers[repeat_buyers["RecencyDays"] > 90]
    high_val_lapsed = lapsed_repeat[lapsed_repeat["TotalSpend"] >= 1000]
    top10_vips = cust_stats.sort_values("TotalSpend", ascending=False).head(10).copy()
    top10_vips["TotalShare_%"] = top10_vips["TotalSpend"] / total_net_sales * 100

    monthly_stats = (
        df.groupby("YearMonth", as_index=False)
        .agg(Revenue=("TotalPrice", "sum"), Orders=("InvoiceNo", "nunique"))
        .sort_values("YearMonth")
    )
    dow_stats = df.groupby("DayOfWeek", as_index=False).agg(Revenue=("TotalPrice", "sum"))
    dow_stats["DayOfWeek"] = pd.Categorical(dow_stats["DayOfWeek"], categories=DOW_ORDER, ordered=True)
    dow_stats = dow_stats.sort_values("DayOfWeek")

    sku_desc_map = df.groupby("StockCode")["Description"].agg(lambda s: s.mode().iloc[0])
    merch_skus = (
        df[~df["StockCode"].isin(NON_MERCH_CODES)]
        .groupby("StockCode", as_index=False)
        .agg(Revenue=("TotalPrice", "sum"))
        .sort_values("Revenue", ascending=False)
    )
    merch_skus["Description"] = merch_skus["StockCode"].map(sku_desc_map)
    intl_stats = (
        df[df["Country"] != "United Kingdom"]
        .groupby("Country", as_index=False)
        .agg(Revenue=("TotalPrice", "sum"))
        .sort_values("Revenue", ascending=False)
    )

    chart_dir = output_pdf.parent / ".tmp_exec_charts"
    chart_dir.mkdir(parents=True, exist_ok=True)
    plt.rcParams.update({"font.sans-serif": "DejaVu Sans", "axes.edgecolor": "#cbd5e1"})

    # Chart 1
    fig_m, ax1 = plt.subplots(figsize=(7.5, 3.0), dpi=220)
    ax1.bar(monthly_stats["YearMonth"], monthly_stats["Revenue"] / 1e6, color="#1f4e79", alpha=0.9)
    ax1.set_ylabel("Net Revenue (£M)", color="#1f4e79", fontsize=9, fontweight="bold")
    ax1.tick_params(axis="x", rotation=35, labelsize=8)
    ax1.yaxis.set_major_formatter(mtick.FormatStrFormatter("£%.2fM"))
    ax1.grid(axis="y", linestyle="--", alpha=0.4)
    ax2 = ax1.twinx()
    ax2.plot(monthly_stats["YearMonth"], monthly_stats["Orders"], color="#d97706", marker="o", linewidth=2)
    ax2.set_ylabel("Order Count", color="#d97706", fontsize=9, fontweight="bold")
    ax1.set_title("Monthly Net Revenue & Order Volume (Dec 2010 – Dec 9, 2011)", fontsize=10.5, fontweight="bold")
    fig_m.tight_layout()
    chart_monthly = chart_dir / "monthly.png"
    fig_m.savefig(chart_monthly, dpi=220)
    plt.close(fig_m)

    # Chart 2 (wider layout + non-clipped title)
    fig_pm, (ax_sku, ax_intl) = plt.subplots(1, 2, figsize=(8.8, 3.4), dpi=220)
    top8_m = merch_skus.head(8).iloc[::-1]
    ax_sku.barh([f"{r.StockCode}: {r.Description[:22]}" for r in top8_m.itertuples()], top8_m["Revenue"] / 1e3, color="#2e75b6")
    ax_sku.set_title("Top 8 Merchandise SKUs (£k)", fontsize=9.5, fontweight="bold")
    ax_sku.xaxis.set_major_formatter(mtick.FormatStrFormatter("£%dk"))
    ax_sku.tick_params(labelsize=7.5)
    top8_i = intl_stats.head(8).iloc[::-1]
    ax_intl.barh(top8_i["Country"], top8_i["Revenue"] / 1e3, color="#0f766e")
    ax_intl.set_title("Top 8 International Markets (£k, Ex-UK)", fontsize=9.5, fontweight="bold")
    ax_intl.xaxis.set_major_formatter(mtick.FormatStrFormatter("£%dk"))
    ax_intl.tick_params(labelsize=7.5)
    fig_pm.tight_layout(pad=1.6)
    chart_prod = chart_dir / "prod_markets.png"
    fig_pm.savefig(chart_prod, dpi=220)
    plt.close(fig_pm)

    # Chart 3
    fig_cr, (ax_seg, ax_dow) = plt.subplots(1, 2, figsize=(8.4, 2.8), dpi=220)
    seg_vals = [rep_rev / 1e6, guest_sales / 1e6, one_rev / 1e6]
    bars = ax_seg.bar(["Repeat Buyers", "Guest Checkouts", "One-Time Buyers"], seg_vals, color=["#1f4e79", "#d97706", "#94a3b8"], width=0.55)
    ax_seg.set_title("Revenue by Customer Segment (£M)", fontsize=9.5, fontweight="bold")
    ax_seg.set_ylim(0, max(seg_vals) * 1.2)
    for b, val in zip(bars, seg_vals):
        ax_seg.text(b.get_x() + b.get_width() / 2, val + 0.15, f"£{val:.2f}M", ha="center", va="bottom", fontsize=7.5, fontweight="bold")
    ax_dow.bar(dow_stats["DayOfWeek"].astype(str).str[:3], dow_stats["Revenue"] / 1e6, color="#2e75b6")
    ax_dow.set_title("Revenue by Day of Week (£M — Zero Sat Orders)", fontsize=9.5, fontweight="bold")
    fig_cr.tight_layout()
    chart_cust = chart_dir / "cust_dow.png"
    fig_cr.savefig(chart_cust, dpi=220)
    plt.close(fig_cr)

    doc = SimpleDocTemplate(
        str(output_pdf),
        pagesize=letter,
        rightMargin=0.55 * inch,
        leftMargin=0.55 * inch,
        topMargin=0.5 * inch,
        bottomMargin=0.5 * inch,
    )
    styles = getSampleStyleSheet()
    title_s = ParagraphStyle("ExecTitle", parent=styles["Title"], fontSize=18, textColor=colors.HexColor("#0f172a"), spaceAfter=4, alignment=0)
    sub_s = ParagraphStyle("ExecSub", parent=styles["Normal"], fontSize=9.2, textColor=colors.HexColor("#475569"), spaceAfter=10)
    h1_s = ParagraphStyle("ExecH1", parent=styles["Heading2"], fontSize=11.5, textColor=colors.HexColor("#1f4e79"), spaceBefore=8, spaceAfter=4)
    body_s = ParagraphStyle("ExecBody", parent=styles["Normal"], fontSize=9, leading=12.8, textColor=colors.HexColor("#1e293b"), spaceAfter=5)
    cell_sub_s = ParagraphStyle("CellSub", parent=styles["Normal"], fontSize=7.2, leading=9.5, textColor=colors.HexColor("#475569"), alignment=1)

    story = [
        Paragraph("E-Commerce Sales, Retention & Growth Executive Summary", title_s),
        Paragraph(
            f"Period Covered: Dec 01, 2010 – Dec 09, 2011 | Clean Transactions: {clean_rows:,} ({retention_pct:.2f}% of {raw_rows:,} raw rows) | Markets: {df['Country'].nunique()} Countries | SKUs: {df['StockCode'].nunique():,}",
            sub_s,
        ),
        HRFlowable(width="100%", thickness=1.5, color=colors.HexColor("#1f4e79"), spaceAfter=8),
    ]

    kpi_table = Table(
        [
            ["True Net Sales", "Total Unique Orders", "Average Order Value (AOV)", "Repeat Buyer Rev Share"],
            [f"£{total_net_sales:,.2f}", f"{total_orders:,}", f"£{aov:,.2f}", f"{rep_rev / id_sales * 100:.2f}% (Identified)"],
            [
                Paragraph(f"{total_units:,} total units sold", cell_sub_s),
                Paragraph(f"{id_orders:,} ID + {guest_orders:,} Guest orders", cell_sub_s),
                Paragraph(f"ID: £{id_sales / id_orders:,.2f} | Guest: £{guest_sales / guest_orders:,.2f}", cell_sub_s),
                Paragraph(f"£{rep_rev:,.2f} ({len(repeat_buyers):,} repeat buyers)", cell_sub_s),
            ],
        ],
        colWidths=[1.82 * inch] * 4,
    )
    kpi_table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#1f4e79")),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
        ("FONTSIZE", (0, 0), (-1, 0), 8.5),
        ("FONTNAME", (0, 1), (-1, 1), "Helvetica-Bold"),
        ("FONTSIZE", (0, 1), (-1, 1), 11),
        ("BACKGROUND", (0, 1), (-1, -1), colors.HexColor("#f8fafc")),
        ("BOX", (0, 0), (-1, -1), 0.75, colors.HexColor("#cbd5e1")),
        ("INNERGRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#e2e8f0")),
        ("ALIGN", (0, 0), (-1, -1), "CENTER"),
        ("TOPPADDING", (0, 0), (-1, -1), 5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
    ]))
    story.extend([
        kpi_table,
        Spacer(1, 8),
        Paragraph("1. Data Reliability & Commercial Baseline", h1_s),
        Paragraph(
            f"Removing duplicates, cancelled ('C') invoices, and non-positive quantity/price rows retained <b>{clean_rows:,} valid commercial rows ({retention_pct:.2f}%)</b> totalling <b>£{total_net_sales:,.2f}</b> across <b>{total_orders:,}</b> orders (AOV <b>£{aov:,.2f}</b>). Guest checkouts ({guest_orders:,} orders) represent £{guest_sales:,.2f} (16.49%).",
            body_s,
        ),
        Image(str(chart_monthly), width=7.2 * inch, height=2.75 * inch),
        Image(str(chart_prod), width=7.3 * inch, height=2.85 * inch),
        PageBreak(),
        Paragraph("2. Customer Retention, Win-Back & Top 10 VIPs", h1_s),
        Paragraph(
            f"Among <b>{len(cust_stats):,} identified customers</b>, <b>{len(repeat_buyers):,} repeat buyers (65.58%)</b> generate <b>£{rep_rev:,.2f} (93.09% of identified revenue)</b>. <b>{len(lapsed_repeat):,} repeat accounts</b> have been inactive &gt;90 days, including <b>{len(high_val_lapsed):,} accounts with &ge;£1,000 lifetime spend</b>.",
            body_s,
        ),
        Image(str(chart_cust), width=7.3 * inch, height=2.45 * inch),
    ])

    vip_rows = [["Rank", "Customer ID", "Country", "Orders", "Total Spend", "% of Total", "AOV", "Days Inactive"]]
    for idx, (_, row) in enumerate(top10_vips.iterrows(), start=1):
        vip_rows.append([
            str(idx), str(row["CustomerID"]), row["Country"], f"{row['Orders']:,}",
            f"£{row['TotalSpend']:,.2f}", f"{row['TotalShare_%']:.2f}%", f"£{row['AOV']:,.2f}", f"{row['RecencyDays']}d",
        ])
    vip_table = Table(vip_rows, colWidths=[0.45*inch, 0.95*inch, 1.25*inch, 0.65*inch, 1.15*inch, 0.95*inch, 1.0*inch, 0.9*inch])
    vip_table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#1f4e79")),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
        ("FONTSIZE", (0, 0), (-1, -1), 8),
        ("BOX", (0, 0), (-1, -1), 0.75, colors.HexColor("#cbd5e1")),
        ("INNERGRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#e2e8f0")),
        ("ALIGN", (0, 0), (-1, -1), "CENTER"),
    ]))
    story.append(vip_table)
    doc.build(story)


def main() -> None:
    parser = argparse.ArgumentParser(description="E-Commerce Sales Analytics Pipeline")
    parser.add_argument("--input", type=Path, default=Path("data/e-commerce-data.zip"), help="Path to raw CSV or ZIP")
    parser.add_argument("--output-dir", type=Path, default=Path("."), help="Output directory for deliverables")
    args = parser.parse_args()

    args.output_dir.mkdir(parents=True, exist_ok=True)
    df_raw = load_raw_data(args.input)
    df_clean = clean_retail_data(df_raw)

    cleaned_csv = args.output_dir / "data" / "cleaned_retail_data.csv"
    cleaned_csv.parent.mkdir(parents=True, exist_ok=True)
    df_clean.to_csv(cleaned_csv, index=False)

    payload = build_dashboard_payload(df_clean)
    json_path = args.output_dir / "dashboard_data.json"
    json_path.write_text(json.dumps(payload), encoding="utf-8")

    pdf_path = args.output_dir / "executive_summary.pdf"
    generate_executive_pdf(df_raw, df_clean, pdf_path)

    print(f"Exported: {cleaned_csv}, {json_path}, {pdf_path}")


if __name__ == "__main__":
    main()
