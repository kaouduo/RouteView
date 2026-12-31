"""Regression tests for the single-table LCSC workflow."""
import csv
import io
from pathlib import Path
import tempfile
import unittest

from ai import parse, write_new
from routeview.bom import audit, csv_bytes, order_table


def item(ref="C1", code="C10", *, fields=None, **flags):
    return dict(dict(ref=ref, value="100nF", footprint="Device:C_0603", side="F.Cu",
                     dnp=False, excluded=False, noPosition=False, smd=True,
                     fields={"LCSC": code, **(fields or {})}), **flags)


class AuditTests(unittest.TestCase):
    def test_only_exact_LCSC_key_may_supply_an_order_code(self):
        report = audit([item(code="", fields={"LCSC Part": "C111"}), item("C2", "c20"),
                        item("C3", "C30", fields={"LCSC Part": "C33"}),
                        item("C4", "C?", fields={"LCSC Part": "C44"}),
                        item("C5", "", fields={"lcsc": "C55"})])
        by_ref = {r["ref"]: r for r in report["rows"]}
        self.assertEqual(report["withCode"], 2)
        for ref in ["C1", "C4", "C5"]:
            self.assertEqual(by_ref[ref]["LCSC"], "")
            self.assertIn("legacyField", by_ref[ref]["issues"])
        self.assertIn("conflictingLCSC", by_ref["C3"]["issues"])
        self.assertEqual(by_ref["C2"]["LCSC"], "C20")

    def test_smt_and_full_board_do_not_duplicate_or_lose_references(self):
        rows = audit([item("C12"), item("C2", side="B.Cu"), item("C1", smd=False),
                      item("C3", excluded=True), item("C4", dnp=True), item("C5", noPosition=True)])["rows"]
        headers, table, flags, review = order_table(rows)
        self.assertEqual(table[0][:4], [1, 2, "100nF", "C2,C12"])
        self.assertEqual(headers.count("LCSC"), 1)
        self.assertEqual(headers.index("LCSC"), 8)
        self.assertNotIn("LCSC Part", headers)
        self.assertFalse(flags or review)
        self.assertEqual(order_table(rows, True)[1][0][3], "C1,C2,C5,C12")

    def test_inventory_metadata_and_missing_code(self):
        data = audit([item(fields={"MPN": "A", "库存码": "0010"}), item("C2", fields={"MPN": "B"}),
                      item("C3", "", fields={"Voltage": "16V"}), item("C4", "", fields={"Voltage": "25V"})])
        headers, rows, flags, reviews = order_table(data["rows"])
        self.assertEqual(len(rows), 4)
        self.assertEqual(rows[0][headers.index("库存码")], "0010")
        self.assertEqual(rows[0][headers.index("LCSC")], "C10")
        self.assertEqual(rows[2][headers.index("LCSC")], "")
        self.assertEqual(flags, list(range(4)))
        self.assertIn("multipleMPN", reviews["C2"])
        self.assertIn("missingLCSC", reviews["C3"])

    def test_large_group_splits_within_jlc_cell_limits(self):
        for refs in (["C"+str(i) for i in range(405)], ["SWITCH"+str(i) for i in range(205)]):
            rows = order_table(audit([item(r) for r in refs])["rows"])[1]
            self.assertTrue(all(len(r[3]) <= 600 and r[1] <= 200 for r in rows))
            self.assertEqual(sum(r[1] for r in rows), len(refs))
            self.assertEqual([ref for row in rows for ref in row[3].split(",")], refs)

    def test_ambiguous_refs_rejected_and_csv_text_safe(self):
        for rows in ([item("C1"), item("c1")], [item("C1,C3")], [item("R?")]):
            with self.assertRaisesRegex(ValueError, "位号"):
                order_table(audit(rows)["rows"])
        payload = csv_bytes(["LCSC", "Value"], [["C10", '=1+2'], ["C12", "4,7 µF"]])
        data = list(csv.reader(io.StringIO(payload.decode("utf-8-sig"))))
        self.assertEqual(data[1], ["C10", "'=1+2"])
        self.assertEqual(data[2], ["C12", "4,7 µF"])

    def test_refuse_filtered_orders_and_overwrite(self):
        with self.assertRaisesRegex(ValueError, "缺件"):
            parse(["bom", "x.kicad_pcb", "--format", "smt", "--match", "C1"])
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "new.csv"
            write_new(path, b"old")
            with self.assertRaises(FileExistsError):
                write_new(path, b"new")
            self.assertEqual(path.read_bytes(), b"old")


    def test_custom_lcsc_field_option(self):
        items = [item("R1", code="", fields={"LCSC Part": "C25744"}),
                 item("R2", code="", fields={"LCSC Part #": "C25744"})]
        res_part = audit(items, lcsc_field="LCSC Part")
        by_ref = {r["ref"]: r for r in res_part["rows"]}
        self.assertEqual(by_ref["R1"]["LCSC"], "C25744")
        self.assertNotIn("legacyField", by_ref["R1"]["issues"])
        self.assertEqual(by_ref["R2"]["LCSC"], "")
        self.assertIn("legacyField", by_ref["R2"]["issues"])
        self.assertIn("missingLCSC", by_ref["R2"]["issues"])
        headers, body, _, _ = order_table(res_part["rows"])
        self.assertIn("LCSC", headers)
        self.assertNotIn("LCSC Part", headers)
        self.assertEqual(parse(["bom", "x.kicad_pcb", "--lcsc-field", "LCSC Part"]).lcsc_field, "LCSC Part")
        with self.assertRaises(ValueError):
            audit(items, lcsc_field="")

if __name__ == "__main__":
    unittest.main()
