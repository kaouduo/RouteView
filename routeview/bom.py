"""Audit saved PCB fields and produce a single SMT / stock reference table."""
from collections import Counter, defaultdict
import csv
import io
import re
import tempfile
from pathlib import Path

HEADERS = ["No.", "Quantity", "Comment", "Designator", "Footprint", "Value",
           "Manufacturer Part", "Manufacturer", "LCSC", "Supplier"]
PARAMS = ("Voltage", "Power", "Tolerance", "Dielectric", "Isat", "Irms", "DCR")
LEGACY = {"lcsc", "lcsc part", "lcsc part #", "lcsc part number", "lcsc id", "lcsc part#"}
AUDIT_HEADERS = ("ref", "value", "footprint", "side", "LCSC", "manufacturer", "mpn",
                 "dnp", "excluded", "noPosition", "smd", "issues")


def extract_items(snap, tools):
    with tempfile.TemporaryDirectory(prefix="rv-bom-") as tmp:
        return tools.worker("bom", snap.stage(Path(tmp)))


def ref_key(ref):
    return [int(s) if s.isdigit() else s.casefold() for s in re.split(r"([0-9]+)", ref)]


def audit(items, lcsc_field="LCSC"):
    if not isinstance(lcsc_field, str) or not lcsc_field:
        raise ValueError("lcsc_field 必须为非空字符串")
    refs = Counter(p["ref"].strip().upper() for p in items)
    by_code = defaultdict(list)
    rows = []
    for p in items:
        fields = {k: v.strip() for k, v in p["fields"].items() if v.strip()}
        issues = []
        ref = p["ref"]
        if refs[ref.strip().upper()] > 1:
            issues.append("duplicateRef")
        if not ref.strip() or any(c in ref for c in ",;， \r\n\t?") or len(ref) > 600:
            issues.append("invalidRef")
        included = not (p["dnp"] or p["excluded"])
        # Legacy keys are diagnostics only. Do not take an order code from them.
        code = fields.get(lcsc_field, "").upper()
        legacy = {v.upper() for k, v in fields.items() if k != lcsc_field and k.strip().casefold() in LEGACY}
        if legacy:
            issues.append("legacyField")
        if not code:
            if included:
                issues.append("missingLCSC")
        elif not re.fullmatch(r"C[1-9]\d*", code, re.ASCII):
            issues.append("invalidLCSC")
            code = ""
        elif legacy - {code}:
            issues.append("conflictingLCSC")
        row = {k: p[k] for k in ("ref", "value", "footprint", "side", "dnp", "excluded", "noPosition", "smd")}
        row.update(LCSC=code, manufacturer=fields.get("Manufacturer", ""), mpn=fields.get("MPN", ""),
                   params=[fields[k] for k in PARAMS if k in fields], stock=fields.get("库存码", ""),
                   issues=issues)
        if included and (not row["footprint"].split(":")[-1] or not (row["mpn"] or row["value"])):
            issues.append("missingPartInfo")
        rows.append(row)
        if included and code:
            by_code[code].append(row)
    for group in by_code.values():
        for key in ("mpn", "footprint", "manufacturer", "value", "stock"):
            values = {p[key].strip() for p in group if p[key].strip()}
            if len(values) > 1:
                for p in group:
                    p["issues"].append("multiple" + ("MPN" if key == "mpn" else key.capitalize()))
    rows.sort(key=lambda r: (not r["issues"], ref_key(r["ref"])))
    included = [r for r in rows if not r["dnp"] and not r["excluded"]]
    return dict(footprints=len(rows), included=len(included),
                withCode=sum(bool(p["LCSC"]) for p in included), distinctCodes=len(by_code),
                issueCounts=dict(Counter(issue for p in rows for issue in p["issues"])), rows=rows)


def order_table(rows, all_parts=False):
    """Keep every eligible reference, including blank codes. Never use ranges."""
    groups = defaultdict(list)
    review = {}
    stock = False
    for p in sorted(rows, key=lambda r: ref_key(r["ref"])):
        if p["dnp"] or p["excluded"] or (not all_parts and (not p["smd"] or p["noPosition"])):
            continue
        if {"duplicateRef", "invalidRef"}.intersection(p["issues"]):
            raise ValueError(f"位号 {p['ref']!r} 重复或格式不适用于下单，请先核对")
        if p["issues"]:
            review[p["ref"]] = p["issues"]
        stock |= bool(p["stock"])
        # Preserve precision, voltage and dielectric distinctions even when
        # a passive has only a nominal value and no MPN or catalogue number.
        value = p["value"]
        comment = p["mpn"] or " ".join([value, *p["params"]]).strip()
        package = p["footprint"].split(":", 1)[-1]
        fields = (package, value, p["mpn"], p["manufacturer"], p["LCSC"],
                  "LCSC" if p["LCSC"] else "", p["stock"])
        groups[comment, fields, p["footprint"], tuple(p["params"])].append(p["ref"])
    if not groups:
        raise ValueError("没有符合范围的器件，请核对贴片属性或改用 --all-parts")
    headers = HEADERS + (["库存码"] if stock else [])
    body, flagged = [], []
    for (comment, fields, _, _params), refs in groups.items():
        chunk = []
        def flush():
            if any(ref in review for ref in chunk):
                flagged.append(len(body))
            body.append([len(body) + 1, len(chunk), comment, ",".join(chunk),
                         *(fields if stock else fields[:-1])])
        for ref in refs:
            if len(chunk) >= 200 or len(",".join([*chunk, ref])) > 600:
                flush()
                chunk = []
            chunk.append(ref)
        flush()
    return headers, body, flagged, review


def csv_bytes(headers, rows):
    def safe(v):
        if isinstance(v, list):
            v = " | ".join(v)
        if isinstance(v, str) and v.lstrip().startswith(("=", "+", "-", "@")):
            return "'" + v
        return v
    buffer = io.StringIO(newline="")
    writer = csv.writer(buffer)
    writer.writerow(headers)
    writer.writerows([safe(v) for v in row] for row in rows)
    return buffer.getvalue().encode("utf-8-sig")
