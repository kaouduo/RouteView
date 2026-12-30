"""Build a single KiCad 10 action plugin. By default it stays in this checkout."""

import argparse
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
PREVIEW = ROOT / ".local" / "kicad-plugin" / "plugins"


def install(folder, root=ROOT, python=sys.executable):
    root = Path(root).resolve()
    for entry in (root / "app.py", root / "ai.py", Path(python)):
        if not entry.is_file():
            raise FileNotFoundError(f"找不到 {entry}")
    source = Path(__file__).with_name("actions.py").read_text(encoding="utf-8")
    # The editor imports this single file, without changing its sys.path or
    # installing RouteView's dependencies into KiCad's embedded interpreter.
    source += f"\nregister({str(root)!r}, {str(Path(python).absolute())!r})\n"
    path = Path(folder).expanduser().resolve() / "routeview_action.py"
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("x", encoding="utf-8") as out:
        out.write(source)
    return path


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--plugin-dir", type=Path, default=PREVIEW,
                        help="明确指定 KiCad 10 的 scripting/plugins 目录以安装。默认只在仓库 .local 生成。")
    args = parser.parse_args()
    try:
        path = install(args.plugin_dir)
    except FileExistsError as exc:
        sys.exit(f"路径已存在，未覆盖。请先将旧文件移出插件目录。\n{exc.filename}")
    except OSError as exc:
        sys.exit(f"安装失败。{exc}")
    print(f"已生成 {path}")
    if path.parent == PREVIEW.resolve():
        print("仅在仓库内生成，未安装到 KiCad。")
