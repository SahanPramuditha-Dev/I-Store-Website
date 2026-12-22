"""One look for every printed document: the A4 page, the till roll, and the barcode.

A document is described once as facts, lines and totals. `document_html` lays that out for A4 or for a till roll, so an
invoice, a receipt and a job card always look like they come from the same shop.
"""

from datetime import datetime, timezone
from html import escape
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from app.utils.time import DEFAULT_TIMEZONE

DEFAULT_SHOP_NAME = "Your shop"
DEFAULT_ACCENT = "#4338ca"

# What the shop can choose in Settings > Invoices and receipts.
PRINT_OPTIONS = {
    "accent": DEFAULT_ACCENT,
    "invoice_title": "Invoice",
    "thank_you": "",
    "return_policy": "",
    "show_logo": True,
    "show_address": True,
    "show_contact": True,
    "show_tax_number": True,
    "show_served_by": True,
    "show_customer_phone": True,
    "show_serials": True,
    "show_warranty_days": True,
    "show_return_policy": True,
    "show_warranty_terms": True,
    "show_qr": True,
    "job_show_condition": True,
    "job_show_accessories": True,
    "job_show_technician": True,
    "job_show_parts": True,
    "job_show_costs": True,
    "job_show_barcode": True,
    "job_show_signatures": True,
}

_CODE128 = (
    "212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 "
    "123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 "
    "232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 "
    "313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 "
    "111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 "
    "111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 "
    "114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112"
).split()


def text(value) -> str:
    return escape(str(value if value is not None else ""))


def number(value) -> float:
    try:
        return float(value or 0)
    except (TypeError, ValueError):
        return 0.0


def money(value) -> str:
    return f"{number(value):,.2f}"


def label(value) -> str:
    """A saved code such as "bank_transfer" as words: "Bank transfer"."""
    return str(value or "").replace("_", " ").strip().capitalize()


def printed_datetime(value, zone: str | None = None, *, time: bool = True) -> str:
    """A saved UTC time as the shop's own date and time, such as 22 Dec 2026, 6:20 PM."""
    if not value:
        return ""
    try:
        moment = value if isinstance(value, datetime) else datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return str(value)
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=timezone.utc)
    try:
        local = moment.astimezone(ZoneInfo(zone or DEFAULT_TIMEZONE))
    except (ZoneInfoNotFoundError, ValueError):
        local = moment.astimezone(ZoneInfo(DEFAULT_TIMEZONE))
    day = f"{local.day} {local:%b %Y}"
    return f"{day}, {local.hour % 12 or 12}:{local:%M %p}" if time else day


def barcode_svg(value, *, height: int = 40) -> str:
    """A Code 128 barcode any scanner reads. Text that Code 128 cannot hold gives no barcode."""
    value = str(value or "").strip()
    if not value or any(not 32 <= ord(char) <= 126 for char in value):
        return ""
    digits = value.isdigit() and len(value) >= 4
    if digits and len(value) % 2 == 0:
        codes = [105] + [int(value[i:i + 2]) for i in range(0, len(value), 2)]
    elif digits:
        codes = [104, ord(value[0]) - 32, 99] + [int(value[i:i + 2]) for i in range(1, len(value), 2)]
    else:
        codes = [104] + [ord(char) - 32 for char in value]
    codes += [(codes[0] + sum(place * code for place, code in enumerate(codes[1:], 1))) % 103, 106]
    bars, x = [], 10
    for code in codes:
        for index, width in enumerate(map(int, _CODE128[code])):
            if index % 2 == 0:
                bars.append(f"M{x} 0h{width}v{height}h-{width}z")
            x += width
    return (f'<svg class="barcode" role="img" aria-label="Barcode {escape(value)}" viewBox="0 0 {x + 10} {height}" '
            f'preserveAspectRatio="none" shape-rendering="crispEdges"><path d="{"".join(bars)}"/></svg>')


def print_options(store: dict) -> dict:
    saved = (store.get("invoice_receipt_design") or {}).get("print_options") or {}
    options = {**PRINT_OPTIONS, **{key: value for key, value in saved.items() if key in PRINT_OPTIONS}}
    accent = str(options["accent"])
    if not (len(accent) == 7 and accent[0] == "#" and all(char in "0123456789abcdefABCDEF" for char in accent[1:])):
        options["accent"] = DEFAULT_ACCENT
    return options


A4_STYLE = """
  @page { size: A4; margin: 0; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 12mm; background: #fff; color: #1b1b2f; font: 13px/1.5 Figtree, 'Segoe UI', 'Noto Sans Sinhala', 'Noto Sans Tamil', Arial, sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .wrap { max-width: 210mm; margin: 0 auto; }
  .head { display: flex; justify-content: space-between; gap: 24px; padding-bottom: 20px; border-bottom: 3px solid var(--accent); }
  .head img { display: block; max-height: 60px; max-width: 220px; object-fit: contain; margin-bottom: 10px; }
  .right { text-align: right; }
  .shop { font-size: 22px; font-weight: 700; }
  .soft { color: #5a5a72; }
  .title { font-size: 26px; font-weight: 700; color: var(--accent); line-height: 1.2; }
  .strong { font-weight: 700; font-size: 14px; }
  .status { display: inline-block; margin-top: 8px; padding: 3px 12px; border-radius: 999px; font-weight: 700; font-size: 12px; }
  .good { background: #dcf5e7; color: #0b6b43; }
  .wait { background: #fdf0d2; color: #85520a; }
  .bad { background: #fde3e6; color: #a31632; }
  .facts { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px 24px; padding: 20px 0; }
  .label { color: #5a5a72; font-size: 12px; margin-bottom: 2px; }
  .facts .soft { overflow-wrap: anywhere; }
  .panel { border: 1px solid #e4e3ee; border-radius: 8px; padding: 12px 14px; margin-bottom: 12px; break-inside: avoid; white-space: pre-line; overflow-wrap: anywhere; }
  .panels { display: grid; grid-template-columns: 1fr 1fr; gap: 0 12px; }
  .panels .wide { grid-column: 1 / -1; }
  table { width: 100%; border-collapse: collapse; }
  thead { display: table-header-group; }
  tr { break-inside: avoid; }
  th { background: #f1f0fb; color: #37346b; font-size: 12px; font-weight: 700; padding: 10px; text-align: left; }
  td { padding: 11px 10px; border-bottom: 1px solid #e4e3ee; vertical-align: top; font-variant-numeric: tabular-nums; }
  small { display: block; color: #5a5a72; font-size: 11.5px; }
  .num { text-align: right; white-space: nowrap; }
  .end { display: flex; justify-content: space-between; gap: 32px; margin-top: 20px; break-inside: avoid; }
  .notes { flex: 1; color: #5a5a72; white-space: pre-line; }
  .notes > div { margin-bottom: 12px; }
  .sums { width: 290px; }
  .row { display: flex; justify-content: space-between; gap: 12px; padding: 5px 10px; font-variant-numeric: tabular-nums; }
  .total { background: var(--accent); color: #fff; font-weight: 700; font-size: 16px; padding: 10px; border-radius: 6px; margin: 6px 0; }
  .owing { color: #a31632; font-weight: 700; }
  .signs { display: grid; grid-template-columns: 1fr 1fr; gap: 48px; margin-top: 56px; break-inside: avoid; }
  .signs div { border-top: 1px solid #1b1b2f; padding-top: 6px; color: #5a5a72; font-size: 12px; }
  .codes { display: flex; justify-content: center; margin-top: 16px; text-align: center; font-size: 11px; color: #5a5a72; break-inside: avoid; }
  .barcode { display: block; width: 200px; height: 40px; margin-top: 10px; }
  .right .barcode { margin-left: auto; }
  .foot { margin-top: 28px; padding-top: 14px; border-top: 1px solid #e4e3ee; text-align: center; color: #5a5a72; font-size: 12px; white-space: pre-line; }
"""

ROLL_STYLE = """
  @page { margin: 0; }
  * { box-sizing: border-box; }
  body { margin: 0 auto; width: 80mm; background: #fff; color: #000; font: 12px/1.4 'Segoe UI', 'Noto Sans Sinhala', 'Noto Sans Tamil', Arial, sans-serif; }
  .wrap { width: 100%; padding: 4mm; overflow-wrap: anywhere; }
  .head { text-align: center; }
  .head img { display: block; max-height: 48px; max-width: 60%; object-fit: contain; margin: 0 auto 6px; filter: grayscale(1) contrast(1.4); }
  .shop { font-size: 17px; font-weight: 700; }
  .title { font-size: 14px; font-weight: 700; margin-top: 8px; padding: 5px 0; border: solid #000; border-width: 1.5px 0; text-align: center; }
  .facts { padding: 8px 0; border-bottom: 1px dashed #000; }
  .fact, .row { display: flex; justify-content: space-between; gap: 10px; font-variant-numeric: tabular-nums; }
  .fact span:last-child { text-align: right; font-weight: 600; }
  .panel { padding: 6px 0; border-bottom: 1px dashed #000; white-space: pre-line; }
  .label { font-weight: 700; }
  .line { padding: 6px 0; border-bottom: 1px dotted #000; break-inside: avoid; }
  .line b { display: block; }
  small { display: block; font-size: 11px; }
  .sums { padding: 6px 0; }
  .total { font-size: 17px; font-weight: 700; padding: 5px 0; margin: 4px 0; border: solid #000; border-width: 1.5px 0; }
  .owing { font-weight: 700; }
  .notes { font-size: 11px; white-space: pre-line; }
  .notes > div { margin-top: 6px; }
  .signs div { border-top: 1px solid #000; margin-top: 44px; padding-top: 3px; font-size: 11px; }
  .codes { text-align: center; margin-top: 10px; font-size: 10px; }
  .barcode { display: block; width: 88%; height: 42px; margin: 8px auto 0; }
  .foot { margin-top: 10px; padding-top: 8px; border-top: 1px dashed #000; text-align: center; white-space: pre-line; }
"""


def document_html(
    store: dict,
    *,
    title: str,
    reference: str,
    status: tuple[str, str] | None = None,
    facts: list[tuple] = (),
    panels: list[tuple[str, str]] = (),
    columns: list[str] = (),
    lines: list[dict] = (),
    empty_lines: str = "",
    sums: list[tuple[str, str, str]] = (),
    notes: list[tuple[str, str]] = (),
    signatures: list[str] = (),
    barcode: str = "",
    qr_html: str = "",
    foot: str = "",
    roll: bool = False,
) -> str:
    """The full page.

    facts: (label, value, small text under it). panels: (label, long text). lines: {"name", "details", "cells"}, with
    name already safe HTML and one cell for each column after the first. sums: (label, amount, "", "total" or "owing").
    """
    options = print_options(store)
    logo = f'<img src="{text(store["shop_logo"])}" alt="">' if options["show_logo"] and store.get("shop_logo") else ""
    contact = " · ".join(text(store[key]) for key in ("phone", "email", "website") if store.get(key))
    shop = [f'<div class="shop">{text(store.get("shop_name") or DEFAULT_SHOP_NAME)}</div>']
    if options["show_address"] and store.get("address"):
        shop.append(f'<div class="soft">{text(store["address"])}</div>')
    if options["show_contact"] and contact:
        shop.append(f'<div class="soft">{contact}</div>')
    if options["show_tax_number"] and store.get("tax_number"):
        shop.append(f'<div class="soft">Tax number: {text(store["tax_number"])}</div>')
    shop_html = logo + "".join(shop)
    code = barcode_svg(barcode) if barcode else ""
    facts = [(name, value, more) for name, value, more in facts if value or more]
    sums_html = "".join(f'<div class="row {css}"><span>{name}</span><span>{amount}</span></div>' for name, amount, css in sums)
    notes_html = "".join(f'<div><div class="label">{text(name)}</div>{text(note)}</div>' for name, note in notes if note)
    signs = f'<div class="signs">{"".join(f"<div>{text(name)}</div>" for name in signatures)}</div>' if signatures else ""
    foot_html = f'<div class="foot">{text(foot)}</div>' if foot else ""

    if roll:
        fact_rows = [("No.", reference, "")] + ([("Status", status[0], "")] if status else []) + list(facts)
        facts_html = "".join(
            f'<div class="fact"><span>{text(name)}</span><span>{text(value)}{f"<small>{text(more)}</small>" if more else ""}</span></div>'
            for name, value, more in fact_rows)
        panels_html = "".join(f'<div class="panel"><div class="label">{text(name)}</div>{text(value)}</div>' for name, value in panels if value)
        rows = []
        for line in lines:
            *middle, last = line["cells"] or [""]
            detail = " × ".join(middle) if len(middle) > 1 else f"Qty {middle[0] if middle else last}"
            last = last if middle else ""
            rows.append(f'<div class="line"><b>{line["name"]}</b>{"".join(f"<small>{item}</small>" for item in line.get("details", []))}'
                        f'<div class="row"><span>{detail}</span><span>{last}</span></div></div>')
        body = (f'<div class="head">{shop_html}</div><div class="title">{text(title)}</div><div class="facts">{facts_html}</div>'
                f'{panels_html}{"".join(rows) or (f"<p>{text(empty_lines)}</p>" if empty_lines else "")}<div class="sums">{sums_html}</div>'
                f'<div class="notes">{notes_html}</div>{signs}{code}{qr_html}{foot_html}')
        style = ROLL_STYLE
    else:
        facts_html = "".join(
            f'<div><div class="label">{text(name)}</div><div class="strong">{text(value)}</div><div class="soft">{text(more)}</div></div>'
            for name, value, more in facts)
        shown = [(name, value) for name, value in panels if value]
        panels_html = "".join(
            f'<div class="panel{" wide" if index == 0 or len(shown) == 2 or (index == len(shown) - 1 and index % 2) else ""}"><div class="label">{text(name)}</div>{text(value)}</div>'
            for index, (name, value) in enumerate(shown))
        table = ""
        if columns:
            head = "".join(f'<th{" class=num" if index else ""}>{text(name)}</th>' for index, name in enumerate(columns))
            rows = "".join(
                f'<tr><td>{line["name"]}{"".join(f"<small>{item}</small>" for item in line.get("details", []))}</td>'
                + "".join(f'<td class="num">{cell}</td>' for cell in line["cells"]) + "</tr>" for line in lines)
            rows = rows or f'<tr><td colspan="{len(columns)}">{text(empty_lines)}</td></tr>'
            table = f"<table><thead><tr>{head}</tr></thead><tbody>{rows}</tbody></table>"
        badge = f'<div class="status {status[1]}">{text(status[0])}</div>' if status else ""
        body = (f'<div class="head"><div>{shop_html}</div><div class="right"><div class="title">{text(title)}</div>'
                f'<div class="strong">{text(reference)}</div>{badge}{code}</div></div><div class="facts">{facts_html}</div>'
                f'<div class="panels">{panels_html}</div>{table}'
                f'<div class="end"><div class="notes">{notes_html}</div><div class="sums">{sums_html}</div></div>{signs}{qr_html}{foot_html}')
        style = A4_STYLE
    return (f'<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<title>{text(f"{title} {reference}".strip())}</title>\n'
            f'<style>:root {{ --accent: {options["accent"]}; }}{style}</style>\n</head>\n<body><div class="wrap">{body}</div></body>\n</html>')
