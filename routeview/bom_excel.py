"""Export the same ordered BOM matrix used by the CLI and the KiCad plugin."""

import json
from pathlib import Path
import shutil
import subprocess
import tempfile

from .kicad import CREATE_HIDDEN

BUILDER = Path(__file__).resolve().with_name("bom.mjs")
BUNDLED = Path.home() / ".cache/codex-runtimes/codex-primary-runtime/dependencies/node"


def _runtime():
    bundled = BUNDLED / "bin" / ("node.exe" if (BUNDLED / "bin/node.exe").is_file() else "node")
    local = BUILDER.parents[1] / "node_modules"
    for modules in (local, BUNDLED / "node_modules"):
        if (modules / "@oai/artifact-tool/package.json").is_file():
            node = bundled if bundled.is_file() else shutil.which("node")
            if node:
                return node, modules
    raise RuntimeError("Excel 导出需要 Node.js 和 @oai/artifact-tool，请改用 CSV")


def xlsx_bytes(headers, rows, *, review_rows=()):
    """Return one values-only BOM worksheet. Review indexes start at the first data row."""
    headers, rows, review = list(headers), list(rows), list(review_rows)
    if not headers or not all(isinstance(h, str) and h for h in headers):
        raise ValueError("Excel 表头必须为非空字符串")
    if any(not isinstance(row, (tuple, list)) or len(row) != len(headers) for row in rows):
        raise ValueError("Excel 数据行列数与表头不符")
    if any(type(i) is not int or not 0 <= i < len(rows) for i in review):
        raise ValueError("Excel 复核行号超出数据范围")
    matrix = [headers, *rows]
    if any(v is not None and not isinstance(v, (str, int, float)) for row in matrix for v in row):
        raise ValueError("Excel 数据只能包含文本、数值、布尔值或空值")
    data = json.dumps(dict(matrix=matrix, review=review), allow_nan=False, ensure_ascii=False)
    node, modules = _runtime()
    try:
        with tempfile.TemporaryDirectory(prefix="rv-xlsx-") as tmp:
            root = Path(tmp)
            script = root / BUILDER.name
            shutil.copyfile(BUILDER, script)
            result = subprocess.run([node, script, modules], cwd=root, input=data.encode("utf-8"),
                                    capture_output=True, creationflags=CREATE_HIDDEN, timeout=120)
            if result.returncode:
                detail = result.stderr.decode("utf-8", "replace").strip()[-400:]
                raise RuntimeError(f"Excel 导出失败，可改用 CSV。{detail}")
            return (root / "bom.xlsx").read_bytes()
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise RuntimeError(f"Excel 导出失败，可改用 CSV。{exc}") from exc
