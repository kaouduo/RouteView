# KiCad RouteView

读取保存的 KiCad PCB，按问题查询布线、生成可交互的审阅图、核对 LCSC 物料和导出本地生产资料。命令行、KiCad 插件和原有浏览器审阅工具使用相同的板图快照与 KiCad 子进程。

## AI 调用和项目工作流

从本仓库开始对话时，工作流记录在 [AGENTS.md](AGENTS.md)。[Codex 技能](skills/kicad-routeview/SKILL.md) 和 [KiCad 10 插件](kicad_plugin/README.md) 作为源码随仓库提供。仓库中的副本不会为其他工程自动启用插件或技能。

**正在 KiCad 中画板时**，查看选区、移动器件、布线和打孔都通过连接编辑器的实时 MCP 完成。连接中断就停止写入，禁止用副本覆盖原板。修改默认留在画布上，由用户决定何时保存。需要单独配置 MCP，见 [KiPilot 只读配置示例与编辑约定](skills/kicad-routeview/references/kipilot.md)。现有 `ai.py` 和菜单导出读取已保存版本，无法看到画布中未保存的修改。

在仓库根目录运行以下示例。将文件名换成实际路径。命令不记住板图路径，不启动 Web 服务。每次读取磁盘上的已保存版本，输出一条 UTF-8 JSON。成功时包含 `ok`、版本、板名与 SHA-256，失败时返回非零退出码和 `error`。查询成功不代表检查合格。

~~~powershell
$pcb = '.\current.kicad_pcb'
python -X utf8 ai.py info $pcb
python -X utf8 ai.py parts $pcb --ref U1
python -X utf8 ai.py nets $pcb --group power --layer L4
python -X utf8 ai.py pairs $pcb --group usb --limit 10
python -X utf8 ai.py compare $pcb --before .\before.kicad_pcb --net RESET_L
python -X utf8 ai.py view $pcb --layer L3 --layer L4 -o .\planes.html
python -X utf8 ai.py view $pcb --net USB_DP --before .\before.kicad_pcb -o .\usb.html
python -X utf8 ai.py drc $pcb --severity error
~~~

- `info` 列出实际铜层顺序、层别名、组名和统计。网络分组依据网名、网络类和图页推断，协议组可能重叠。网络查询默认省略自动命名的未接引脚。用 `--match` 匹配子串，或重复使用 `--net`、`--ref`、`--layer` 指定多个目标。列表默认 20 行，使用 `--offset` 和 `--limit` 翻页。指定明确网名或位号时会带焊盘坐标。
- `nets` 的层筛选考虑焊盘、过孔、走线和已经填充的铜区，长度统计仍是整网。分层看 `layerMm`，单位 mm。对比按同名网络统计长度和过孔数量的增减，不判断等长改道或连通。布局变更仍可用浏览器按 UUID 和位号查看。
- `pairs` 按 P/N、DP/DM 等命名规则识别分段，沿两极成对的同值串联 R/C 推断链路。可用 `--sections` 分段查看。环路、分叉和不能确定的配对会保留为分段或不配对。长度为平面铜线中心线累计，包含支线，圆弧采用离散近似，不含过孔桶和器件内部。差值不等于时延或阻抗。
- `view` 生成自包含 HTML，可按层、网络和前后版本切换，拖动、滚轮缩放，点选走线、焊盘、过孔或填充铜区。网络默认联动差分链路，`--single` 只看命中网。`--no-zones` 省略铜区。`--ref` 与 `--box x1 y1 x2 y2` 只设置起始画面，文件内仍可能有画面外的工程数据。坐标为 KiCad 绝对 mm。
- `view --inline` 面向支持 HTML 交互图的对话，生成小于 1 MB 的片段。当前宿主支持时可带着网络选择继续提问。超过大小上限时请限定层或网络，或导出独立 HTML。大板需要完整导航、器件操作、试走和 DRC 面板时仍可使用 `app.py`。
- `info / nets / parts / pairs / compare / view` 需要 Node.js 18 或更高版本，无需安装 npm 包。交互图使用现代 Edge 或 Chrome。所有命令需要 Python 和 KiCad 10，完整环境说明见下文。

## 立创 BOM 和公司库存核对

~~~powershell
python -X utf8 ai.py bom $pcb --issues
python -X utf8 ai.py bom $pcb --match C20526
python -X utf8 ai.py bom $pcb --format smt -o .\board-LCSC.xlsx
~~~

**只出一张表。** 对照立创导出的列顺序，以 `LCSC` 为唯一采购编号列，保留数量、型号、逐个位号、封装、标称值、厂商型号、厂商和供应商。已有独立 `库存码` 字段时在末列保留，原样输出，不查询或写入公司库存。数量按单块 PCB 计算。用 [嘉立创 BOM 格式说明](https://www.jlc.com/portal/server_guide_19337.html) 核对下单导入映射，尤其要确认 C 编号。

- 默认取双面 SMD，排除 DNP、从 BOM 排除和排除坐标项。核对全板时加 `--all-parts` 纳入非贴片及排除坐标的器件，仍排除 DNP 和从 BOM 排除项。贴片坐标按 KiCad 自有设置导出，投产前核对两者的位号集合。
- 只有 PCB 精确字段 `LCSC` 可提供 C 编号。旧字段只报告迁移提示，缺号不猜，冲突保留复核。按采购号、厂商、MPN、封装、标称值、参数和库存码等合并，相同物料按位号自然排序，单行最多 200 个位号、600 字符。不使用位号范围。不允许用部分筛选结果导出贴片表。
- `quantity` 为纳入位号数，`total` 为合并后行数，`reviewCount` 为待复核位号数，`reviewTypes` 按本次范围列出问题。Excel 用浅橙色标记待核对行。出现提示时请先复核，不能直接下单。默认的 `bom` 查询逐位号显示 PCB 字段及问题，`summary` 覆盖全板。可加 `--issues -o .\audit.csv` 保存筛选后的明细。
- XLSX 需 Node.js 和项目或本机 Codex 运行时中的 `@oai/artifact-tool`。选择 `.csv` 可直接用 Python 导出 UTF-8 表格。所有导出都使用新文件名。BOM 生成不联网，也不检查商城实际型号或库存。若刚在原理图修改过属性，请在 KiCad 中核对 PCB 版本。

## 生产包

~~~powershell
python -X utf8 ai.py fab $pcb -o .\bare-board.zip
python -X utf8 ai.py fab $pcb --assembly -o .\with-positions.zip
~~~

使用同一临时副本执行 DRC 和导出，保留已保存的铜区，不重新铺铜。板框无效、DRC 错误或未连接时停止。警告默认停止，已复核后可明确添加 `--allow-warnings`。输出全部启用铜层、双面阻焊与丝印、板框、Gerber 作业文件、分开的 PTH/NPTH 钻孔、报告与校验清单。导出后核对层数、孔型和文件完整性。

`--assembly` 增加双面钢网和默认变体的双面 SMD 贴片坐标，坐标按 KiCad 原始方向，单位 mm，绝对原点。BOM 从上方独立命令或插件动作导出。检查 DNP 钢网开窗、工程规则、特殊孔槽、叠层、旋转角和板厂要求后再决定是否使用。该命令只生成本地 ZIP。


## 打开

Windows 下双击 **启动.cmd**。浏览器自动打开本机页面，工作时保留启动窗口，结束时在窗口按 Ctrl+C。也可以把一份 `.kicad_pcb` 拖到启动脚本上。

1. 在 **文件 → 打开 PCB** 选择当前板图。若目录中有同名 `.kicad_pro` 和 `.kicad_dru`，工具会同时读取项目规则。
2. 在 **文件 → 选择对照板** 打开调整前的 PCB。进入 **变更对比**，按位号、移动、换面、换型或移除筛选。点一行会同时显示新旧位置。
3. 在 **文件 → 导入试走 JSON / ZIP** 加载已有方案。也可以直接进入 **试走 → 选择两端焊盘**，在板图上选同网起点和终点。
4. 切换 **试走预览** 和 **当前布局**，点击 **运行检查**。检查面板会分列原有问题、新增问题和未连接项。点击带坐标的问题可放大定位。
5. **导出 → 离线审阅 HTML** 可保存为单文件，带到没有 KiCad 的电脑上继续缩放、搜索、切层和查看已完成的检查结果。要继续编辑试走，请另存 **试走方案 JSON**。

启动脚本只把上次打开的路径记在 `.local/workspace.json`。本机工程、审阅文件和配置均无需加入 Git。使用 `python app.py --blank` 可从空白窗口启动，保留已有设置。

## 运行环境

- Windows 10 / 11，Python 3.10 或更高版本，包含 Tk 文件对话框。
- KiCad 10，包含自带的 `python.exe`、`pcbnew` 和 `kicad-cli.exe`。程序会查找用户目录及 Program Files 下的常见安装路径，也可以设置 `KICAD_BIN` 或传入 `--kicad-bin`。
- Edge 或 Chrome。网页直接使用 Canvas 2D，无须安装 Node 或启动前端构建工具。
- 点选试走使用 Shapely 2。仅查看、比较、导入、导出和检查时无需安装 Shapely。

在项目目录中安装选点试走所需的依赖，可使用系统 Python 的虚拟环境。启动脚本会优先使用本目录下的 `.venv`。

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\启动.cmd
```

无需向 KiCad 自带的 Python 安装依赖。读取与生成 PCB 由独立的 KiCad 子进程处理。

## 看图和选点

| 操作 | 方式 |
| --- | --- |
| 全板适配、缩放和平移 | F、滚轮、按住拖动。双击器件可放大 |
| 区域定位 | 通过原理图子页、试走通道或网络类定位。结果按实际坐标包围框取景 |
| 顶层、底层、全部铜层 | T、B、A。下拉框可选内层和双面投影 |
| 查看板底 | 默认沿用 KiCad 正视坐标。用镜像按钮左右翻转，坐标仍为原始 mm |
| 切换版本 | 1 试走、2 当前、3 调整前、4 变更 |
| 查找 | Ctrl+K 或 /，输入位号、型号或网络，方向键和回车选择 |
| 网络与器件 | 点击焊盘、走线或过孔高亮网络，点击器件本体查看焊盘表 |
| 测量 | M 后依次点两点，显示直线距离及 ΔX、ΔY。Esc 退出 |
| 图层显示 | 点击下方图例可隐藏对应走线。左上角可开关器件、焊盘、标注、铜区和背景点阵 |

选中只有两个焊盘且没有轨迹或过孔的网络时，虚线仅表示焊盘间直线参考。已有走线和试走的长度均为平面线段之和，未计过孔垂直长度。对多分支网络，这个总和不代表单一端到端路径长度。

## 如何理解试走

- **输入保护**。程序先把 PCB 和可用的同名规则文件读入内存，再复制到临时目录交给 KiCad。生成试走板、回读和 DRC 均在独立副本上完成。不会铺铜、改布局、写入源板或调用原理图同步。
- **布局比较**。优先按封装 UUID 匹配，其次使用双方唯一且未被其他 UUID 占用的位号。位置与角度采用 KiCad 绝对坐标。对照前请使两版板图的基准一致。
- **选点试走**。取网络类默认线宽或用户输入值，先尝试直线和 45° 折线，受阻时在局部网格上用有界 A* 搜索。会考虑其他网络的焊盘、已有铜线、试走线、过孔、孔槽、已填充铜区、禁布区和板框。两端异面时尝试一颗贯通孔，通孔按各铜层检查。相同板面不自动跳层。无解时可调小网格或另选端点。
- **适用范围**。候选通道只针对单个网络，不执行差分成对布线、等长、阻抗计算、回流路径分析或电气仿真。几何搜索不能解释全部 KiCad 自定义规则，复杂焊盘、铜层图形及未填充铜区也需在 KiCad 中复核。
- **检查**。对当前板与试走副本执行 `kicad-cli pcb drc`，不强制重填铜区。小型板载入后会在后台自动检查，较大板可手动运行。同一份快照会复用结果。未连接总数来自 KiCad 连接引擎，命令行报告可能只列出部分项目。新增问题按类别、严重性、描述和坐标匹配，属于差异提示。未连接数和 DRC 错误数分别统计。
- **版本保护**。试走文件绑定源 PCB 内容的 SHA-256。源板重新保存后若内容变化，旧方案会被拒绝。程序检测到板图或规则更新时会提示重新载入。修改后请先导出方案，再刷新或关闭页面。
- **隐私**。服务仅监听 `127.0.0.1`，浏览器与本机服务交互，页面不使用远程资源。离线 HTML、CSV 和 ZIP 可能含器件、网络、规则等设计资料，请按工程资料管理。

## 导出

| 文件 | 内容 |
| --- | --- |
| `*.review.html` | 当前、对照板和试走的交互式审阅页。包含已完成的结果，离线时不能运行 KiCad 或新建试走 |
| `*.png` | 当前可见视图，含版本、板面、比例尺和图例 |
| `*-changes.csv` | 位号、值、封装、板面、位置和旋转角度的前后对照 |
| `*-routes.csv` | 试走网络、分组、平面长度、过孔及检查后的连通统计 |
| `*.routeview.json` | 可在同一源板上重新导入的试走数据 |
| `*-trial.zip` | 独立 KiCad 试走板、可用的同名项目规则、试走 JSON、KiCad DRC 和对比结果 |

**请将 ZIP 解压到新的目录。** 包中的 `trial/` 已包含试走铜线，供 KiCad 复核使用。原理图、外部模型及符号库不在包内。检查通过也不能替代投板前的完整评审。

## 命令行

```powershell
# 交互式运行，文件名包含空格时使用引号
python app.py --board .\current.kicad_pcb --compare .\before.kicad_pcb --trial .\trial.routeview.json

# 只检查并生成离线文件。输出使用新文件名，避免覆盖已有文件
python app.py --board .\current.kicad_pcb --trial .\trial.routeview.json --check --snapshot .\board.review.html --archive .\board-trial.zip

# 用本机已记住的文件，指定端口，不自动打开浏览器
python app.py --no-browser --port 8765
```

`--check` 的退出码表示执行是否成功，具体错误、警告和未连接请看输出统计。`--snapshot` 单独使用可跳过检查。`--archive` 会自动复核。`--remember` 用来保存一次本机选择。

### 试走数据格式

JSON 使用 KiCad 绝对毫米坐标、Y 轴向下和标准铜层 ID。以下仅为字段示意，请使用实际 PCB 的完整指纹和网络名。

```json
{
  "format": "routeview/1",
  "boardSha": "源 PCB 的 SHA-256",
  "tracks": [
    {"group": "USB", "net": "USB_DP", "layer": "F.Cu", "w": 0.155, "xy": [[10, 10], [12, 10], [14, 12]]}
  ],
  "vias": [
    {"group": "USB", "net": "USB_DP", "w": 0.45, "drill": 0.3, "at": [14, 12]}
  ]
}
```

也支持含 `review_summary.json` 和配套路径数据的旧检查包。旧格式会应用包内原点偏移，按 0 为顶层、1 为底层解析，通孔按旧方案的 0.45 / 0.30 mm 还原。程序仅在内存中读取指定 JSON，不会将输入 ZIP 解压到工程目录。

## 测试

```powershell
python -m unittest discover -s tests -v
node --test tests/*.test.cjs
```

Python 测试包含一块临时生成的两层板。它用真实 KiCad 验证正常连通、故意触碰板边的违规、源文件隔离和 ZIP 回读，不需要业务板图。未安装 KiCad 或 Shapely 时对应测试会跳过。另有生产包、物料导出、临时插件加载、几何查询和交互图测试。第二行运行 Node 测试。
