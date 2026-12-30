---
name: kicad-routeview
description: "用于 KiCad PCB 绘制、布局布线、过孔、铺铜、选区和审板。查看当前画布或编辑 PCB 必须通过连接 KiCad IPC 的实时 MCP，禁止用副本覆盖原板。用 RouteView 审阅已保存版本，在对话展示交互板图、比较差分和布线、核对 LCSC 料号、导出立创贴片与库存共用的单表 BOM 或本地生产包。"
---

# KiCad RouteView

## 当前画布和 PCB 编辑

用户提到“正在画的板”“我选中的线”“刚移动的器件”或要求修改 PCB 时，先走 [实时 MCP 工作流](references/kipilot.md)。本技能不自带 MCP 服务。必须确认工具通过 KiCad IPC 操作当前编辑器。不能连接、只有文件编辑工具或无法确认目标时，说明缺口并停止写入。禁止直接改写板文件、用副本覆盖原板或重载工程。

按工程路径和板名核对目标，写前重读选区和对象，核对 UUID、网络、层、尺寸及锁定状态。按用户范围做可撤销的成组修改，提交后独立回读。写入超时先复查，禁止盲目重试。默认不保存，只有用户明确要求时才通过 KiCad 保存。

## 已保存的版本

在仓库根目录运行 `python -X utf8 ai.py`。也可以直接用仓库中 `ai.py` 的绝对路径。当前仓库内的技能目录向上两级即为根目录。每条命令接受已保存的 `.kicad_pcb` 或同名 `.kicad_pro`。不启动服务。读取 UTF-8 JSON，先核对 `ok`、板名和 `sha`，再引用结果。不要凭文件名把两次保存当成同一版。审阅、试走和导出使用的快照不得回写。用户希望导出未保存的改动时，说明版本差异，等用户保存或授权保存后再导出。

## 物料约定

先用 LCSC 确认具体物料和 C 编号，通过 SeEx 导出供 KiCad 使用，减少 SMT 下单匹配工作，并方便公司库存核对。新资源按项目现有库规则暂存和核对。**采购号只使用精确字段 `LCSC`**。不从旧字段、封装名或型号猜号。厂商和完整型号用 `Manufacturer`、`MPN`。已有独立的 `库存码` 仅作内部联系，不能替代采购号。

## 选择命令

以下示例中 `$pcb` 为本次明确的板图路径，输出名应为新文件。先用 `info` 查层别名和分组，无须针对板子写解析脚本。

~~~powershell
python -X utf8 ai.py info $pcb
python -X utf8 ai.py parts $pcb --ref U1
python -X utf8 ai.py nets $pcb --group power --layer L4
python -X utf8 ai.py pairs $pcb --group usb --limit 8
python -X utf8 ai.py compare $pcb --before $old --net RESET_L
python -X utf8 ai.py drc $pcb --severity error
python -X utf8 ai.py bom $pcb --issues
python -X utf8 ai.py bom $pcb --format smt --output $xlsx
python -X utf8 ai.py view $pcb --layer L3 --layer L4 --inline --output $fragment
python -X utf8 ai.py view $pcb --before $old --net RESET_L --output $html
python -X utf8 ai.py fab $pcb --assembly --output $zip
~~~

- `--match` 搜索子串，`--ref`、`--net` 和 `--layer` 可重复。分页用 `--limit` 和 `--offset`。查配对用 `pairs`，只看单段时加 `--sections`。总长按整网平面铜线累计，包含分支，不含孔深。配对和串联 R/C 是推断，不能据此声称连通、阻抗或时序合格。
- 在支持 Visualize 的对话内展示板图时遵循该技能。把 `--inline` 输出直接写到本次对话可用的可视化目录，文件名用小写英文和连字符。用该技能的内容引用展示。大于 1 MB 时减少层、网络或用 `--no-zones`。展示电源分割要保留铺铜。`--ref` 和 `--box` 只改变取景，不限制分享的数据。独立 HTML 不加 `--inline`。
- 单表 `bom --format smt` 同时供贴片和库存核对。默认双面 SMD，排除 DNP、排除 BOM 和排除坐标项。核对全板时加 `--all-parts`，仍排除 DNP 和排除 BOM 项。查看 `quantity`、`reviewCount` 和 `bom --issues`。有问题时说明待复核原因，不把缺料号或冲突的表当成可直接下单。单表基于 PCB 字段，未核对原理图、商城实物和实际库存。
- 仅在请求导出时生成本地生产包。用 `drc` 核对错误、警告及未连接。仅在用户明确接受警告后使用 `--allow-warnings`。保留已保存的铜区，未重铺。钢网、坐标、DNP、孔槽和板厂工艺仍需复核。不要上传、下单或写库存。
