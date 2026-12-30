# 通过 MCP 操作 KiCad 当前画布

当前画布由 KiCad 维护。MCP 必须通过 [KiCad IPC](https://dev-docs.kicad.org/en/apis-and-binding/ipc-api/for-addon-developers/) 读取和修改正在编辑的板。KiCad 10 需要打开 PCB 编辑器并启用 API 服务。仅提供文件读写的 MCP 无法满足要求。

## 操作顺序

1. **只读确认。** 先查版本和能力，再读取工程路径、板名、层数。用户提到选区时读取当前选中对象。空选区不能扩大为全板。多实例、同名板或路径不符时先消除歧义。
2. **界定改动。** 记录目标 UUID、位号、网络、层、位置、尺寸和锁定状态。只处理用户指定的对象。移动时区分相对偏移和绝对坐标。写前重读目标和相关选区，若状态改变，重新核对计划。预览显式使用 `dry_run=true`。
3. **提交到画布。** 仅在用户要求修改且已启用对应工具时执行。选用支持 [KiCad 事务](https://docs.kicad.org/kicad-python/board.html#kipy.board.Board.begin_commit) 的操作，一组相关修改尽量在单次调用中提交并给出撤销说明。多次调用可能产生多步撤销。失败时由工具取消尚未提交的事务。写入超时或结果不明时先回读，禁止重复提交。
4. **回读结果。** 按 UUID 重新获取实际对象，对照数量、网络、层和几何参数，报告已改范围及未验证项。预览、工具返回成功和 DRC 通过是不同的结果。只有用户明确要求保存时才让 KiCad 保存，保存会包含当前板上其他未保存的改动。

MCP 断开、只读、缺少所需接口或无法确认事务支持时，停止写入。不得直接改板文件、用副本覆盖、强制重载或绕过 MCP 调用脚本改板。外部布线结果只能先分析为变更计划，再按指定范围通过实时 MCP 写入。离线审阅、试走及生产导出沿用 RouteView 的单向快照。

## KiPilot 示例

[KiPilot v0.4.0](https://github.com/belaszalontai/kipilot-mcp/tree/v0.4.0) 是一个使用官方 `kicad-python` 绑定的社区 MCP 服务。以下为 [Codex MCP 配置](https://developers.openai.com/codex/mcp/) 示例，留在本文不会自动生效。首次启动需要 `uvx`、Python 3.12 和下载依赖的网络连接。示例只开放查询工具，不授权写板。

```toml
[mcp_servers.kicad_live]
command = "uvx"
args = [
  "--no-config", "--python", "3.12",
  "--from", "https://github.com/belaszalontai/kipilot-mcp/archive/8b7e00a61eec2593f7453975248e98edde866c5e.zip",
  "--with", "kicad-python==0.9.3", "--with", "mcp==1.30.0",
  "kipilot-mcp"
]
startup_timeout_sec = 60
enabled_tools = [
  "get_kicad_version", "kicad_get_board_summary", "kicad_get_selection",
  "kicad_get_items_by_id", "kicad_get_items_by_net", "kicad_get_items"
]

[mcp_servers.kicad_live.env]
KIPILOT_ENABLE_MUTATIONS = "0"
```

在 KiCad 10.0.9 上实测通过了版本、当前板摘要和选区查询。该绑定报告 API 版本 10.0.8，存在小版本提示。未实测写入、撤销或保存。不能根据工具列表推断本机支持全部功能。

若后续明确启用编辑，需同时允许服务写入和开放指定工具。先用专用测试板验证编辑、回读、撤销和不自动保存。保留保存、另存和重载的独立权限。

| 操作 | KiPilot 工具 | 注意事项 |
| --- | --- | --- |
| 查看当前板和选区 | `kicad_get_board_summary`、`kicad_get_selection` | 核对路径和实际选中数量 |
| 移动封装 | `kicad_move_footprint` | 使用绝对毫米坐标及唯一目标 |
| 布线、过孔 | `kicad_create_track_segments`、`kicad_create_via` | 核对已有网络、有效铜层、线宽和孔径 |
| 批量修改 | `kicad_update_items` | 仅支持部分封装、走线及铜区属性，按 UUID 回读 |
| 验证 | `kicad_get_items_by_id` | 独立查询，不用写入响应替代验证 |
