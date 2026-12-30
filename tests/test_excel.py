"""Verify a values-only, single-sheet BOM with the optional Excel runtime."""

from io import BytesIO
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from xml.etree import ElementTree as ET
from zipfile import ZipFile

from routeview import bom_excel


class ExcelExport(unittest.TestCase):
    def test_invalid_shape_or_review_index(self):
        for headers, rows, marked in [
            ([], [], []), (["Qty"], [[1, 2]], []), (["Qty"], [[1]], [-1]),
            (["Qty"], [[1]], [1]), (["Qty"], [[{"value": 1}]], []),
        ]:
            with self.assertRaises(ValueError):
                bom_excel.xlsx_bytes(headers, rows, review_rows=marked)

    def test_no_runtime(self):
        with patch.object(Path, "is_file", return_value=False):
            with self.assertRaisesRegex(RuntimeError, "CSV"):
                bom_excel.xlsx_bytes(["Designator"], [["R1"]])

    def test_xlsx_types_order_and_review_format(self):
        try:
            bom_excel._runtime()
        except RuntimeError as exc:
            self.skipTest(str(exc))
        headers = ["No.", "Quantity", "Comment", "Designator", "Footprint", "Value",
                   "Manufacturer Part", "Manufacturer", "LCSC", "Supplier", "库存码"]
        rows = [
            [1, 2, "=1+1", "R1,R2", "0402", "+5V", "0001234", "@source", "C123", "LCSC", "00008"],
            [2, 1, "-test", "U3", "QFN-32", "控制", "ABC-01", "测试", "", "", ""],
        ]
        local = Path(__file__).resolve().parents[1] / ".local"
        local.mkdir(exist_ok=True)
        with tempfile.TemporaryDirectory(dir=local) as tmp, patch.object(tempfile, "tempdir", tmp):
            payload = bom_excel.xlsx_bytes(headers, rows, review_rows=[1])
            self.assertEqual(list(Path(tmp).iterdir()), [])
        with ZipFile(BytesIO(payload)) as z:
            self.assertIsNone(z.testzip())
            sheets = ET.fromstring(z.read("xl/workbook.xml")).findall(".//{*}sheet")
            self.assertEqual([s.get("name") for s in sheets], ["BOM"])
            sheet = ET.fromstring(z.read("xl/worksheets/sheet1.xml"))
            styles = ET.fromstring(z.read("xl/styles.xml"))
            strings = ET.fromstring(z.read("xl/sharedStrings.xml"))
            self.assertFalse(sheet.findall(".//{*}f"))
            records = sheet.findall(".//{*}row")
            self.assertEqual(len(records), 3)
            for index, expected in enumerate([headers, *rows]):
                cells = records[index].findall("{*}c")
                self.assertEqual(len(cells), len(headers))
                for cell, value in zip(cells, expected):
                    typ = cell.get("t", "n")
                    raw = cell.findtext("{*}v", "")
                    if typ == "s":
                        raw = strings[int(raw)].findtext("{*}t")
                    if isinstance(value, int):
                        self.assertEqual(typ, "n")
                        self.assertEqual(int(raw), value)
                    else:
                        self.assertNotIn(typ, ("e", "b"))
                        self.assertEqual(raw, value)
                    style = styles.find("{*}cellXfs")[int(cell.get("s", 0))]
                    fill = styles.find("{*}fills")[int(style.get("fillId", 0))]
                    color = fill.find(".//{*}fgColor")
                    self.assertEqual(color is not None and color.get("rgb") == "FFFFE8CE", index == 2)
