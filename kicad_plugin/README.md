# KiCad 10 PCB 编辑器入口

三个动作共用 RouteView 的命令行。插件只取得当前板的文件路径，**只读磁盘版本**。如需包含编辑器内的改动，请自行保存后再调用。未保存过的新板无法使用。

| 动作 | 运行方式 |
| --- | --- |
| RouteView · 打开板图 | 确认文件名后，运行 `app.py --board`。浏览器连接本机服务，结束时在新控制台按 Ctrl+C |
| RouteView · 导出生产包 | 调用 `ai.py fab` 后台检查，写入新的本地 ZIP。默认遇到 DRC 警告即停。已复核警告时可勾选允许。双面钢网和 SMD 坐标需单独勾选，不含 BOM |
| RouteView · 导出立创 BOM | 调用 `ai.py bom --format smt` 导出一张表。默认 Excel 工作簿 `.xlsx`，另可选 UTF-8 `.csv` |

插件不自动保存、覆盖文件、上传或下单。后台导出结束后会显示结果，选择目标文件后请保留 PCB 编辑器窗口。

## 立创 BOM 和库存核对

默认仅统计双面 SMD，跳过排除坐标的位号。勾选 **包含非贴片和排除坐标的物料（核对全板库存）** 时追加 `--all-parts`。两种范围都排除 DNP 和从 BOM 排除的物料。立创料号仅采用 PCB 上的 `LCSC` 字段。有 `库存码` 时在同一张表中列出，不读取或写入库存系统。

Excel 导出使用 Node.js 和 `@oai/artifact-tool`，由 RouteView 查找项目或 Codex 运行时中的依赖。没有这些依赖时，可在保存对话框改选 UTF-8 CSV。

导出结果显示位号数、合并后的行数及待复核位号数。**有待复核项的表不能直接下单。** 可以在仓库目录运行 `python -X utf8 ai.py bom .\board.kicad_pcb --issues` 查看具体问题，替换为实际板图路径。

## 只在仓库里测试

在仓库根目录使用平时运行 RouteView 的外部 Python 3.10 或更高版本。若已有项目虚拟环境，可将 `python` 换为 `.\.venv\Scripts\python.exe`。

```powershell
python -X utf8 -m unittest discover -s tests -p test_plugin.py -v
python -X utf8 kicad_plugin/install.py
```

第二条只在仓库的 `.local/kicad-plugin/plugins/` 生成一个 `routeview_action.py`。该文件记录本机仓库和 Python 的绝对路径。测试使用独立临时文件夹，通过 KiCad 自带 Python 执行插件加载器，以测试替身接收向编辑器注册的三个动作，不打开编辑器界面。

## 手动启用（可选）

确认需要启用后，将生成的单个 `routeview_action.py` 复制到 KiCad 的 Python 动作插件目录。也可明确指定该目录直接生成文件。Windows 默认路径见 [KiCad 10 PCB 编辑器手册](https://docs.kicad.org/10.0/zh/pcbnew/pcbnew.html)。若文档文件夹经过重定向，以编辑器设置中“动作插件”页的目录为准。

```powershell
python -X utf8 kicad_plugin/install.py --plugin-dir "$env:USERPROFILE\Documents\KiCad\10.0\scripting\plugins"
```

重新启动 PCB 编辑器，从 **工具 → 外部插件** 选择动作。安装脚本遇到同名文件会停止。停用时将该文件移出插件目录，再重启编辑器。更换仓库位置、Python 环境或更新适配器源码后，需要移出旧文件并重新生成。
