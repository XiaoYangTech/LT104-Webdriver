# LT104（1A2C:8280）灯控协议分析

本文记录 **LT104 Beta 1.0.3.1** 灯效命令族的静态逆向结论，以及把同一命令交给真实 Edge WebHID 时观察到的报告描述符差异。所有地址是 `D:\Software\LT104\DeviceDriver.exe` 装入镜像基址 `0x400000` 后的虚拟地址。

## 1. 样本与设备

| 项目 | 观测值 |
| --- | --- |
| 主程序 | `D:\Software\LT104\DeviceDriver.exe`，32 位 PE，Ghidra/REA 函数数 5405、已定义字符串 3011 |
| 程序 SHA-256 | `82a560fba3c75ed3810776b05b1ed87c6ba7e93bf6efacf5550ed67bb2f176ab` |
| `XYUI.dll` SHA-256 | `5207866ca88cf1c0b6358db801e0640b398100f68f7592b92c04ca82d8a21db1`，UI 库，未见 HID 导入 |
| 安装标识 | `LT104 Beta 1.0.3.1`，发布者深圳市跬步电子有限公司；`config.xml` 的软件版权行指向深圳市跬步电子有限公司 |
| 主程序签名 | 有效，签名者 `SHENZHEN SHINETEK TECHNOLOGY CO.,LTD` |
| 配置 | `name="LT104" layout_file="KB-K102" type="101" vid="1A2C" pid="8280"` |
| 物理 HID 产品串 | `USB Gaming Keyboard `（尾部一个空格），VID `1A2C` / PID `8280` / bcdDevice `0111` |
| 固件镜像 | 官方目录的 `firmware` 子目录为空；没有固件文件可供分析 |

`vhidflt.sys`（SHA-256 `3011efa77b37181a29d9c5887d6582478699de4184fa3245ec7eca2102853528`）随驱动安装，服务处于 Running，INF 把该驱动绑定到 `USB\VID_1A2C&PID_8280&MI_00`、`MI_01`，并创建单独的 `vhidev` 虚拟设备。这个事实容易把分析带偏：**网页驱动控制的是物理键盘的厂商集合，不是 `DEED:FEED` 虚拟设备**。

## 2. HID 拓扑：先找对集合

本机 `SetupDiGetClassDevsW` 枚举 `GUID_DEVINTERFACE_HID` 后，LT104 产生八条接口。只列关键项：

| 路径片段 | Usage Page / Usage | Input | Output | Feature | 用途判断 |
| --- | --- | --- | --- | --- | --- |
| `MI_00` | `0x0001 / 0x0006` | 9 | 2 | 0 | 启动键盘 |
| `MI_01&Col03` | `0xFF00 / 1` | 2 | 0 | 0 | 厂商输入/事件，非本灯控入口 |
| `MI_01&Col07` | **`0xFF01 / 1`** | 0 | 8 | 8 | **配置/灯控 Feature 集合** |

`MI_01` 其余 `Col01` 为 Consumer、`Col02` 为 System Control、`Col04/05/06` 为键盘类集合。完整枚举在 [hid-devices.json](../evidence/hid-devices.json)。

`vhidflt` 生成另一个 `DEED:FEED` 的 `vhidev`，其 Col05 为 `0xFF00 / 1`、Input 64/Output 64/Feature 0。它与物理 `Col07` 的 `0xFF01` 不同；不能因为官方程序打开过 `\\.\vhidflt` 或给虚拟键盘发 64 字节报告，就把那些报文当成 LT104 灯光协议。

## 3. 主程序如何找到并发送到目标集合

以下链路均有 REA 伪代码/汇编证据：

1. `FUN_00417a30` 是刷新/初始化设备列表的高层函数：清空旧对象、调用 `FUN_004362d0` 重建、再按配置里的 VID/PID 查索引。
2. `FUN_00436ea0` 通过 SetupAPI 枚举 HID 接口，用 `HidD_GetAttributes` 取 VID/PID/版本，用 `HidD_GetPreparsedData` + `HidP_GetCaps` 把 usage 信息写入枚举节点。
3. `FUN_004362d0` 只保留 **Usage Page `0xFF01`、Usage `1`** 且通过白名单/配置检查的节点，调用 `FUN_004372d0` 以 `CreateFileA(..., GENERIC_READ|GENERIC_WRITE, FILE_SHARE_READ|WRITE, OPEN_EXISTING, FILE_FLAG_OVERLAPPED)` 打开，并把返回的 IO 对象挂到设备对象偏移 `0x414`。
4. `FUN_004372d0` 保存 `HidP_GetCaps` 的输入/输出/Feature 长度。`0x437421` 附近的汇编把三个长度分别存到小对象偏移 `+0x0c/+0x08/+0x10`，并按输入长度分配缓冲。
5. 发送封装：
   - `FUN_00435fd0`：从设备数组选索引，把 16 个 DWORD（64 字节）复制到栈上临时缓冲，经 `FUN_00437550` 调动态解析到的 `HidD_SetFeature(handle, buffer, 0x40)`。
   - `FUN_004361d0`：同类的 Feature 发送封装，休眠 5 ms。
   - `FUN_004360a0`：经 `FUN_00437470` 调 `WriteFile`，使用输出报告路径；属于另一套/后续固件分支，不是本机已验证的灯效发送路径。
6. `FUN_00436d90` 通过 `LoadLibraryA("hid.dll")` 与 `GetProcAddress` 解析 `HidD_GetAttributes`、`HidD_SetFeature`、`HidD_GetFeature` 等函数。交叉引用显示 `HidD_GetFeature` 只有初始化取址，没有被灯效读取使用；这解释了为什么官方 UI 能显示参数却不需要真的从键盘读灯效。

### 原始分配长度与 WebHID 描述符的差异

这是本次实现最关键、也最容易踩坑的地方。

- 官方程序用 `HidD_SetFeature` 发送的缓冲 **长度 64**，第一字节为 `0x07`，后跟 63 字节，其中真正有语义的只有接下来 7 字节，剩下 56 字节为零填充。
- 实际 Edge WebHID 对 `HIDDevice.collections` 报告的 `0xFF01/1` 集合为：
  - `featureReports: [{ reportId: 7, items: [{ reportCount: 7, reportSize: 8, isConstant:false, isRange:false, … }] }]`；
  - `outputReports: [{ reportId: 7, items: [同样 7×8 位] }]`；
  - 没有输入报告。
  
  描述符将 `0x07` 定义为 **Report ID**，把随后 7 字节定义为 Feature 载荷；原生缓冲里的 56 个零只是驱动调用层的填充。
- Windows 上的 Chromium WebHID 要求 `sendFeatureReport(reportId, data)` 的 `data` 长度等于描述符的 Feature 载荷 7 字节，**不含报告 ID**。浏览器自己把 ID 放在线上报告首字节。

实际在 Edge 159 中做的长度对照（均向 `0xFF01/1` 集合发送当前默认参数的同一组字段）：

| 调用 | 结果 |
| --- | --- |
| `sendFeatureReport(0, 64 字节)` | `NotAllowedError: Failed to write the feature report.` |
| `sendFeatureReport(7, 64 字节，首字节 0x07)` | 同上失败 |
| `sendFeatureReport(7, 63 字节，无 ID)` | 同上失败 |
| `sendFeatureReport(7, 8 字节，含 ID)` | 同上失败 |
| **`sendFeatureReport(7, 7 字节载荷 FF FF 04 05 03 00 00)`** | **成功** |

证据见 [webhid-inspect.json](../evidence/webhid-inspect.json)。所以本驱动的纯函数 `buildLightPacket()` 保留原生 64 字节布局以便和静态分析、原生调用逐字节对照；`toWebHidReport()` 只取下标 `1..7` 的 7 字节载荷交给浏览器。REA 静态层和 WebHID 描述符在这里并不矛盾：64 是原生 API 缓冲，7 是 HID 报告描述符的载荷，线上报告由 `07` + 7 字节组成。

## 4. 已确认的灯光参数命令

核心构造函数是 `FUN_0041a500`，被队列处理函数 `FUN_00420dc0` 的 item code `7` 调用。它先从 `t_light_data` 读取当前 profile/mode 的配置，再按字段构造 64 字节缓冲；`FUN_0041b1f0`（模式切换路径）在旧固件分支做同一件事，可以相互印证。

原逻辑关键分支：

```c
memset(buf + 1, 0, 0x40);
if (*(int *)(kb + 0x4a4) < 200) {              // 本机命中的旧分支
    buf[0] = 0x07;
    buf[1] = 0xff;
    buf[2] = 0xff;
    buf[3] = mode - 1;                       // 字段长度 1 字节
    buf[4] = brightness ? brightness - 1 : 0;
    packed = (colorindex << 4) | speed;
    buf[5] = packed ? packed - 1 : 0;
    buf[6] = (config_func & 0x100) ? colorSelector : 0;
    buf[7] = direction;
    send_feature_64(kb, buf);
} else {
    // 另一分支使用 bb aa 99 88 … 经 WriteFile；LT104 本次没有走该分支
}
```

### 4.1 线上字节

| 缓冲下标 | WebHID 载荷下标（不含 ID） | 值 | 含义 / 编码 |
| --- | --- | --- | --- |
| 0 | —（Report ID） | `0x07` | HID Report ID，WebHID 单独传 `7` |
| 1 | 0 | `0xFF` | 固定/保留，实测与静态一致 |
| 2 | 1 | `0xFF` | 固定/保留 |
| 3 | 2 | `mode - 1` | 固件模式号减一，见模式表 |
| 4 | 3 | `brightness == 0 ? 0 : brightness - 1` | 亮度档减一；UI 范围 1–6 |
| 5 | 4 | `packed == 0 ? 0 : packed - 1` | `packed=(colorIndex<<4)|speed`；UI 中 colorIndex=0，速度 1–5 |
| 6 | 5 | `colorSelector` | 仅当模式配置 `config_func & 0x100` 时用下拉选项覆盖；默认 0 |
| 7 | 6 | `direction` | 方向字段，默认 0；方向档位语义未做视觉验证，因此本版本不提供按钮 |
| 8…63 | —（被描述符裁剪） | `0x00` | 原生缓冲的零填充，不参与命令字段 |

`brightness` 与 `packed` 的“非零才减一”使得最低档与零编码重合，解码时应把 `0` 还原为最低档 1。协议的 `mode` 不是列表序号：列表第 2 项是固件模式 3（呼吸），第 4 项才是默认模式 5（随波逐流）。

### 4.2 模式表（来自布局 XML 与中文语言资源）

`layouts/KB-K102.xml` 的 `<light>` 属性：`rgb_keyboard=1, show_sleeptime=0, default_mode=5, default_brightness=6, default_speed=4, brightness_max=6, speed_max=5`。启用的 `<info>` 列表如下；模式 2（自定义）没有作为普通 `<info>` 启用，模式 21 用资源名 `100` 标为音乐律动。

| 列表序 | 固件 mode | 资源 key | 中文名 | XML attribute | 写入 byte3 |
| ---: | ---: | ---: | --- | ---: | ---: |
| 1 | 1 | 501 | 常亮 | 1 | `00` |
| 2 | 3 | 503 | 呼吸 | 3 | `02` |
| 3 | 4 | 504 | 大风车 | 3 | `03` |
| 4 | 5 | 505 | 随波逐流 | 3 | `04` |
| 5 | 6 | 506 | 流光模式 | 3 | `05` |
| 6 | 7 | 507 | 流光溢彩 | 3 | `06` |
| 7 | 8 | 508 | 滴水涟漪 | 3 | `07` |
| 8 | 9 | 509 | 点彩夺目 | 3 | `08` |
| 9 | 10 | 510 | 一触即发 | 3 | `09` |
| 10 | 11 | 511 | 踏雪无痕 | 3 | `0A` |
| 11 | 12 | 512 | 按键涟漪 | 3 | `0B` |
| 12 | 13 | 513 | 花开富贵 | 3 | `0C` |
| 13 | 14 | 514 | 跑马灯效 | 3 | `0D` |
| 14 | 15 | 515 | 旋转风暴 | 3 | `0E` |
| 15 | 16 | 516 | 蛇形跑马 | 3 | `0F` |
| 16 | 17 | 517 | 繁星点点 | 3 | `10` |
| 17 | 18 | 518 | 川流不息 | 3 | `11` |
| 18 | 19 | 519 | 斜拉变换 | 3 | `12` |
| 19 | 20 | 520 | 正弦光波 | 3 | `13` |
| 20 | 21 | 100 | 音乐律动 | 512 | `14` |

语言文件另有 `521=关闭背光`，但布局 XML 没启用，未纳入已确认可写模式集合，网页也不提供这个按钮。

### 4.3 默认报文核对

默认 `mode=5, brightness=6, speed=4, colorIndex=0, colorSelector=0, direction=0`：

```text
原生 64 字节:
07 ff ff 04 05 03 00 00  00 00 00 00 00 00 00 00  ...(其余全 00)

WebHID 调用:
await device.sendFeatureReport(7, new Uint8Array([0xff,0xff,0x04,0x05,0x03,0x00,0x00]))
```

`03 = (0<<4 | 4) - 1`。对本机官方界面切到灯效面板时的运行时记录中，也确实看到这个 `07 ff ff 04 05 03 00 00` 序列（[启动/交互抓取脚本](../tools/frida_capture.js)，早期日志见 [frida-ui-blocked.jsonl](../evidence/frida-ui-blocked.jsonl)；最终结论以静态与 WebHID 实机验证为准）。原生 `HidD_SetFeature` 用上述 64 字节缓冲返回 `True / GetLastError=0`。

其他测试向量在 [protocol.test.js](../tests/protocol.test.js)：例如模式 21、亮度 1、速度 5、colorIndex 3、方向 2、colorSelector `0x11` 对应原生前八字节 `07 ff ff 14 00 34 11 02`。其中 `14=21-1`，`34=(3<<4|5)-1`。

### 4.4 已验证范围

真实 Edge WebHID 写入（[webhid-live.json](../evidence/webhid-live.json)）：

- 默认 `07 ff ff 04 05 03 00 00` → 成功；
- 模式 9、亮度 4、速度 3：byte3 `08`、byte4 `03`、byte5 `02`，完整原生前缀 `07 ff ff 08 03 02 00 00` → 成功；
- 再写回默认值 → 成功。

写调用成功表示 HID 栈接受了命令，固件是否按预期呈现每一步颜色/动画没有回读接口，本次也没有摄像头自动比对。网页里的动态画布只是预演。

## 5. 其他已定位、未开放为按钮的命令族

这些是后续继续做的路线图；网页默认不会发送。

| 构造/触发函数 | 已观察到的开头或特征 | 静态能确认的含义 | 未闭环部分 |
| --- | --- | --- | --- |
| `FUN_0041a6e0` / `FUN_0041a690` | `07 23 45 67 89 [kb+0x5c4] [level]` | 灯效页 mode21 且 `config_func&0x200` 时，把音频有符号短整型样本取绝对值高 8 位，乘 `kb+0x5c8` 浮点系数、限幅 255，经 `FUN_004361d0` 发送 | 音频采集链路、系数/通道、频率；网页只做假节拍预演，未发送实时幅度 |
| `FUN_0041ca90`（由 `FUN_00411e30` 调用） | 起 `07 01 23 45 67`；批量包中每 8 字节插入 `07 88`；结束 `07 ab cd ef` | 从数据库对象收集 type3/type7 的自定义键/宏，组装 64 字节块批量下发 | 1200 字节中间缓冲、块拷贝、键值/延迟编码 |
| `FUN_00411e30` | 先调 `41ca90`，再 `07 76 54 32 10`，`07 99 …` 配置块，结束 `07 FE DC BA 00` | 保存/应用配置时把其余类型数据同步到键盘 | `07 99` 块的实际字段和重试 |
| `FUN_00421040` | 旧固件 `07 F0 AA 00…`，新固件走 `bb aa 99 88 …` 的 `WriteFile` 分支 | 队列 code 10 的动作，之后刷新列表，可能是设置提交/复位路径 | 触发按钮、副作用、恢复默认所需序列 |
| `FUN_0041c590` / `0041c710` | 写入宏动作块；`FUN_004378d0` 把 VK 映射到 USB HID usage，`FUN_0041cf90` 把延时压成字节 | 录制动作、内置动作（多媒体/鼠标等）的编码素材 | 最终放到哪个 key/macro 槽、如何验证执行结果 |

### 5.1 SQLite 配置模型线索

主程序把 SQLite 静态链接进自身（导入表没有 sqlite3.dll，但字符串与实现代码里包含 SQLite 错误和 SQL）。REA 字符串给出了原版数据模型，可用于理解构造函数的输入：

```sql
t_light_data(light_id, profile, name, mode, brightness, speed, direction,
             colorful, colorindex, color_value, config_func, reserved, status)
t_key_light_data(keylight_id, profile, light_id, key_code, key_rgb)
t_key_macro_data(key_id, profile, fn_layer, key_code, layout_value, layout_desc,
                 macro_type, macro_value, macro_value2, macro_value3, macro_desc)
t_key_otherdata(macro_value, macro_desc, param, type)
t_macro_data(macro_id, play_times, delay_type, delay_time, link_count, name)
t_macrorecord(record_id, macro_id, type, record_index, desc, value, delay_time)
t_profile_data(profile, name, status, app, type)
t_configdata(config_id, profile, key, value)
t_light_frames / t_default_light_frames(... frameIndex, key_value, rgb_value)
```

`FUN_00405500` 的 `SELECT * FROM t_light_data WHERE profile=? AND mode=?` 把列依次读到结构：`light_id, profile, name(CString), mode, brightness, speed, direction, colorful, colorindex, color_value, config_func, reserved, status`。这是把 `0x41a500` 里 `local_7c/local_78/local_6c/local_74/local_64` 等局部变量还原成字段语义的依据。随包的 `db/lightlayer_v1.data` 只含空帧表；运行中数据不来自可直接读取的现成宏/灯光示例。

## 6. 网页驱动实现映射

| 层 | 实现 |
| --- | --- |
| PURE | [protocol.js](../web/protocol.js)：`buildLightPacket`、`decodeLightPacket`、`toWebHidReport`、`MODES`、`DEVICE` |
| TRANSPORT | [app.js](../web/app.js)：`navigator.hid.requestDevice({filters:[{vendorId:0x1a2c,productId:0x8280}]})`，校验集合 `usagePage===0xff01 && usage===1`，调用 `device.sendFeatureReport(7, packet.slice(1,8))` |
| STATE | 浏览器 `localStorage` 三套方案；未同步/有改动/已同步；网页无法回读设备，所以“已同步”只表示“与最近一次成功写入的参数相同”，并不声称固件回读一致 |
| VIEW | [index.html](../web/index.html) + [styles.css](../web/styles.css) + [phase2.css](../web/phase2.css) + [shell.js](../web/shell.js)：仿官方桌面驱动的左侧导航 + 右侧工作区，Material Design 2 深灰抽屉、标准蓝（Blue 500 `#2196F3`）应用栏、白色抬升卡片；[app.js](../web/app.js) 按 `KB-K102.xml` 的 rect 归一化渲染 104 键，灯光页展示 19 种模式（模式 21 音乐律动移到独立音乐页，并在该页合并亮度/速度控制），19 种前端动画仅作预演，随 `prefers-reduced-motion` 降级；窄屏导航收进抽屉 |

保持最少依赖：运行时只用浏览器原生 HTML/CSS/JS/WebHID；Node、Playwright、Frida 只在开发复验的 `tools/` 与 `vendor/` 中，不会被页面加载。

## 7. 复验

```powershell
node --test tests/protocol.test.js
node tools/ui_smoke.mjs
node tools/hid_live_test.mjs
```

`hid_live_test.mjs` 使用独立 `user-data-dir` 的 Edge（`vendor/edge-lt104-profile`，可随时删除重建）打开真实页面，通过页面上的“连接键盘”按钮取得权限，再调用页面自身的 `applyDraft()` 写入并恢复默认；它不复用官方驱动的调用栈。验证时官方程序退出、`vhidflt` 服务仍运行，WebHID 可以直接写入物理键盘的 `0xFF01` 集合，说明网页不需要常驻官方用户态程序，也不使用虚拟 `vhidev` 通道。

## 九、音乐律动、宏改键与重置命令

以下内容用 REA MCP 直接调用 Ghidra 12.1.4 的 `procedure_pseudo_code`，并用本地 Capstone 对原始字节做汇编核对。证据保存在 [rea-phase2-pseudo.txt](../evidence/rea-phase2-pseudo.txt) 与 [rea-phase2-functions/](../evidence/rea-phase2-functions/)，协议实现位于 [phase2-protocol.js](../web/phase2-protocol.js)。9.1–9.2 的音频和动作流命令经 `FUN_00435fd0 → HidD_SetFeature` 发送到物理 `0xFF01/1` 集合；WebHID 侧只提交原生 64 字节的 `[1..7]` 载荷，Report ID 7 自动补上。恢复出厂命令（9.4）的新固件分支使用另一条 `WriteFile` 输出路径。

### 9.1 音乐律动实时幅度：`07 23 45 67 89 …`

`FUN_0041a760` 在切到 config_func 含 `0x200` 的音乐模式时，把音频下拉的 `GetCurData` 写进 `kb+0x5c4`，把振幅滑块的整数除以 double `0x552320`（=50.0）写入 float `kb+0x5c8`，把更新频率写 `kb+0x5bc`，再把键盘控件切到音乐模式 0x68。初始化 `0x40ed11` 给 `5c4=1`、`5c8=1.0`，默认 33ms/100 的另一字段属于采集线程节奏。

`FUN_0041a690` 是音频回调：要求当前页 `kb+0x4dc==3` 且 config bit `0x200`。有数据时对 `short sample = *(param_1-0x14+param_2*2)` 取绝对值并右移 8 位，再调用 `FUN_0041a6e0`；无数据调用 `FUN_0041a6e0(this,0)`。`FUN_0041a6e0` 的汇编很直接：

```x86
movss xmm0, [esi+0x5c8]       ; gain float
; trunc(abs(sample16)>>8 * gain) -> eax
cmp ebx, 0xff
cmovg ebx, 0xff
buf[0..4] = 07 23 45 67 89
buf[5] = [esi+0x5c4]          ; audio mode
buf[6] = bl                   ; 0..255 amplitude
buf[7..63] = 0
call FUN_004361d0 (HidD_SetFeature, 64)
```

网页实现：`audioPacket(mode∈{1,2}, level∈0..255)` → 原生 `07 23 45 67 89 mode level 00…`，WebHID 载荷 `23 45 67 89 mode level 00`。`audioLevel(peakAbs16,gain)=min(255,trunc((floor(peakAbs16/256))*gain))`。先发送模式 21 的灯光主包 `07 FF FF 14 05 03 00 00`（`0x14=21−1`），随后用 Web Audio `AnalyserNode.getFloatTimeDomainData` 读取真实波形峰值，换算为 abs16 并发送。

输入源有三种，默认是 **系统声音**：

- **系统声音（共享屏幕 / 标签页音频）**：`navigator.mediaDevices.getDisplayMedia({video:true,audio:true})` 必须在用户点击事件内调用。浏览器弹出共享对话框后，用户选择“整个屏幕”/窗口/标签页并勾选“共享系统音频”或“共享标签页音频”。代码检查 `getAudioTracks()` 非空后立即停止所有视频轨；音频流经 `MediaStreamAudioSourceNode → AnalyserNode → GainNode(gain=0) → destination`，零增益只用于保持音频图被拉动，避免把采集到的声音回放给扬声器。页面关闭或停止共享后幅度帧停止发送；浏览器标签页需保持打开，后台定时器节流属于浏览器策略限制。
- **麦克风 / 环境声**：`getUserMedia({audio:{echoCancellation:false,noiseSuppression:false,autoGainControl:false}})`，同样经零增益监听链分析，适合测试环境声。
- **本地音频文件**：网页内播放 `<audio>`，`MediaElementSource → Analyser → destination`，分析同一路播放信号，不依赖系统内录权限。

独立音乐页还保留了原灯光模式 21 的亮度与速度能力：页面新增音乐亮度 1–6、动态速度 1–5 两个下拉项，默认继承主面板当前草稿；开始律动时写入 `07 FF FF 14 (brightness-1) ((speed)-1 组合) 00 00` 主包，再发送幅度帧。增益范围 ×0.5–×4.0、频率 20/33/50 Hz、模式 1/2 可选。停止先发 `level=0`，再重写主面板当前灯光。

原生焦点无关探测（`tools/phase2_native_probe.py`，[结果](../evidence/phase2-native-probe.json)）：模式 21 + 模式1/2 各 6 个幅度（0、16、96、128、200、255）共 **20/20 HidD_SetFeature 返回 True**，最终恢复模式5默认。写入被 HID 栈接受已证实；物理 LED 是否按音频节奏变化的观感未做摄像头验证。浏览器测试用确定性假 `AudioContext` 与假 `getDisplayMedia`：音乐页亮度 4/速度 3 写入模式 21 主包 `07 ff ff 14 03 02 00 00`、默认选中系统声音、共享调用 1 次、视频轨立即停止、无音轨的共享流给出错误且不发送 HID、峰值 0.5 → abs16 16384 → level 64，验证了真实 UI 循环和发送帧。真实桌面系统回环仍需用户在浏览器共享弹窗里手动授权，测试环境没有实际共享操作系统音频。

### 9.2 宏、内置快捷与单键重映射：两段式配置流

**调度入口 `FUN_00411e30`：** 先调用 `FUN_0041ca90` 发送全部动作槽，`Sleep(0x32)=50ms`；再发送原生 `07 76 54 32 10 …`；再发送一个 `07 99` 编码块；最后发送 `07 FE DC BA 00 …`。共 1+16+1+1+1+1=**21 个 64 字节 Feature 报告**。

#### A. 动作槽来源（`FUN_00404820` 读 `t_key_macro_data`）

每行 0x2c 字节对象字段：`+0 key_id, +4 profile, +8 fn_layer, +0xc key_code, +0x10 layout_value, +0x14 layout_desc, +0x18 macro_type, +0x1c macro_value, +0x20 macro_value2, +0x24 macro_value3, +0x28 macro_desc`。`fn_layer` 来自界面当前层；LT104 的布局默认 0。`key_code` 是触发键的 HID usage。

| macro_type | 含义（由 `FUN_0040c220` 赋值分支还原） | `FUN_0041ca90` 的处理 |
| --- | --- | --- |
| 2 | 自定义组合键：`macro_value=HID usage`，`macro_value2` 是 Shift/Ctrl/Win/Alt 位掩码 | 落在“其他类型”列表，只进入 `0x99` 配对块，发送 `(key_code, low8(macro_value))`；修饰位不上固件线。网页因此只做单键重映射，不宣传组合键 |
| 3 | 录制宏：`macro_value=macro_id`，重复次数从 `t_macro_data` 读取 | 填入 64 字节槽 |
| 7 | 内置快捷：`macro_value=1..15` | 用 `FUN_0041c710` 填固定事件到槽 |
| 5/6 | 鼠标/多媒体等带数字下拉项的动作 | 存入 DB；在宏 JSON 导入里与 3/7 同由下拉 `GetCurData` 取 `macro_value`；固件侧仅通过非3/7路径？**未纳入网页，归类为待实机确认** |
| 8/9/10/11 | 桌面打开程序/网站/发送文字等主机动作 | `t_key_otherdata` id 放 `macro_value`，由驱动宿主执行；纯网页不实现 |
| 0 | 无自定义 | 不进入动作流也不进 `0x99` 块 |

**类型 3 的宏槽（64 字节）：** `[0]=00,[1]=00,[2]=key_code,[3]=repeat_count,[4..63]=最多 30 对 (usage, delayByte)`。`repeat=clamp(t_macro_data.play_times,1,255)`。`FUN_0041c590` 遍历该宏的 `t_macrorecord`：记录 type=2 用 `flag=0`，type=3 用 `flag=1`；`value` 经 `FUN_004378d0` 把 Windows VK 映射为 USB HID usage，`delay_time` 经 `FUN_0041cf90` 压成一个字节。网页按每步生成 press(`flag=0`, holdMs) + release(`flag=1`, gapMs)，15 步=30 事件。

**延时量化 `FUN_0041cf90(flag, ms)`：** 输出位图 `[bit7=flag][bit6..0=magnitude]`。复现分支：

```text
d = clamp(ms, 0, 31000)
0..10 ms      -> magnitude 1
11..310 ms    -> floor(d/10)
311..1550 ms  -> 32 + floor(d/50)
1551..3100ms  -> 32 + floor(d/100)
3101..31000ms -> 96 + floor(d/1000)
result = (flag<<7)|magnitude；若 result<2 返回 1
```

例如 `(0,10)=1`、`(1,10)=129(0x81)`、`(0,30)=3`、`(1,20)=130(0x82)`。原二进制在区间边界有重叠/跳变（如311ms→38，1551ms→47），网页逐位复刻而不“优化”。

**类型 7 的内置快捷（`FUN_0041c710`）：** 槽 `[0]=0,[1]=0,[2]=key_code,[3]=1,[4..15]`最多6对，每对写 `(usage, FUN_0041cf90(flag,10))`。15 个 ID 与资源 701–715 一一对应：

| ID | 动作 | 事件对（usage,flag；delay 全为10ms） |
| ---: | --- | --- |
| 1 | 全选 Ctrl+A | (E0,0)(04,0)(04,1)(E0,1) |
| 2 | 复制 Ctrl+C | (E0,0)(06,0)(06,1)(E0,1) |
| 3 | 剪贴 Ctrl+X | (E0,0)(1B,0)(1B,1)(E0,1) |
| 4 | 粘贴 Ctrl+V | (E0,0)(19,0)(19,1)(E0,1) |
| 5 | 撤销 Ctrl+Z | (E0,0)(1D,0)(1D,1)(E0,1) |
| 6 | 保存 Ctrl+S | (E0,0)(16,0)(16,1)(E0,1) |
| 7 | 我的电脑 Win+E | (E3,0)(08,0)(08,1)(E3,1) |
| 8 | 锁屏 Win+L | (E3,0)(0F,0)(0F,1)(E3,1) |
| 9 | 显示桌面 Win+D | (E3,0)(07,0)(07,1)(E3,1) |
| 10 | 切换窗口 Alt+Tab | (E2,0)(2B,0)(2B,1)(E2,1) |
| 11 | 最小化所有窗口 Win+M | (E3,0)(10,0)(10,1)(E3,1) |
| 12 | 关闭当前窗口 Ctrl+W | (E0,0)(1A,0)(1A,1)(E0,1) |
| 13 | 最大化 Alt+Space,X | `(E2,0)(2C,0)(1B,1)(1B,1)(2C,1)(E2,1)`（原程序确实重复两次0x1B，疑似厂商 bug，网页原样复刻） |
| 14 | 最小化 Alt+Space,N | `(E2,0)(2C,0)(11,1)(11,1)(2C,1)(E2,1)`（同样原样复刻） |
| 15 | 关闭应用 Alt+F4 | (E2,0)(3D,0)(3D,1)(E2,1) |

#### B. `0x88` 转义流（`FUN_0041ca90` 后半段）

1. 先发原生 `07 01 23 45 67 00…` 起始包。
2. 清零 0x4b0 字节中间缓冲 `local_508`；依次填 type3 行，再填 type7 行，每槽 64 字节，寄存器 `uVar6 += 0x40`。代码只保留 0x4b0 容量上限；后面打包实际只读取前 32×24=768 字节，即 **前 12 槽**，与资源字符串“该键盘只能设置12个动作”一致。
3. 清零 `local_9b8[0x4b0]`。循环 32 次：每次从中间缓冲取 24 字节，写成 4 组 `07 88 + 6 字节`，共 32 字节 → 输出 1024 字节。
4. 把 1024 字节切成 16 个 64 字节，逐包 `HidD_SetFeature`。
5. 最后发原生 `07 AB CD EF 00…` 提交。

网页 `encodeEscaped(raw768,0x88)` 与 `buildConfigSequence()` 实现，并把 768 字节零填充到 12 槽。**注意：** 空配置仍会完整发送 16 个零槽数据报告，用于清空键盘侧自定义动作；不要在其他软件正在写配置时并发发送。

#### C. `0x99` 配对块（`FUN_00411e30`）

`FUN_00404820` 再次遍历所有行，凡 `macro_type` 非 `0/3/7` 的行：把 `key_code` 低字节写入源缓冲偏移 0 的 `K[12]`，把 `macro_value` 低字节写入偏移 12 的 `V[12]`。所以它不是 `(K,V)` 交错，而是 **12 个源键数组 + 12 个目标值数组 + 24 个零** 共 48 字节。随后 8 个分组各写 `07 99 + 6 字节` →64 字节，在 `07 76 54 32 10` 之后发送，尾部 `07 FE DC BA 00`。网页 `encodePairBlock(remaps)` 将单键重映射放这里：`K[i]=触发键usage, V[i]=目标usage`。由于固件只看到 K/V，原始 `macro_type=2` 的修饰位不传，网页只用简单重映射。

### 9.3 验证总表

| 层 | 验证结果 | 未验证/限制 |
| --- | --- | --- |
| 静态 | AI 通过 REA 反编译并本地汇编核对音频、宏、重置/恢复出厂等关键函数；[REA 证据](../evidence/rea-phase2-functions/)；[重置核准记录](../evidence/rea-reset-findings.md)；[协议实现](../web/phase2-protocol.js) | 固件无源文件；逐键涂色依赖的固件模式 2 在 LT104 上不可用，已从网页移除 |
| 原生 HID | `phase2_native_probe.py` 20/20 accepted：音频模式 21 灯光帧、模式 1/2 幅度帧、逐键编辑起止/关灯帧（历史探测）、恢复默认 | 只证明 HID 接收；未做灯珠视觉/硬件触发验收；网页已移除逐键涂色 |
| 网页逻辑 | `node --test` 20/20；`ui_phase2_smoke.mjs` 用确定性 WebHID / Web Audio / `getDisplayMedia` 夹具验证系统声音默认项与视频轨停止、无音轨拒绝、实时帧、21 报告宏、持久化、JSON 备份往返、坏备份原子拒绝、导入 0 HID、响应式、0 错误 | 夹具不代表物理键盘行为；真实系统回环需用户在可见浏览器的共享弹窗里授权；实际宏/改键配置未发到实体键盘 |
| 实机浏览器 | 第一阶段真实 Edge WebHID 写入仍有效（同一传输 `sendFeatureReport(7,7B)`）；原 `ui_smoke` 通过 | 第二阶段新命令仅原生 HidD 验证，没有再用可见 Edge 抢焦点 |

### 9.4 重置键盘数据与恢复出厂设置

完整摘录与 REA evidence id 见 [rea-reset-findings.md](../evidence/rea-reset-findings.md)。

- **重置键盘数据**：`FUN_0040d230` 读取 `KB.DIALOG` 的 165/166 做确认，确认后执行 `DELETE FROM t_key_macro_data WHERE profile = ?`、重置动作下拉，并把队列项 **code 6** 入队。`FUN_00420dc0` 的 code 6 分支调用 `FUN_00411e30` 后 `Sleep(100)`。`FUN_00411e30` 正是 21 报告动作配置发送器；空配置时 16 个 `07 88` 数据报告全为零槽，再发 `07 AB CD EF`、`Sleep(50)`、`07 76 54 32 10`、`07 99` 全零配对块、`07 FE DC BA 00`。因此网页的“清空动作列表 + 写入”对应官方重置的键盘侧动作。
- **恢复出厂设置**：`FUN_0040d470` 读取 167/168 做确认，确认后重置界面/语言并调用 `FUN_0040d720`、`FUN_00404ac0`、`FUN_00416ec0`，再入队 **code 10**。`FUN_00420dc0` 的 code 10 分支调用 `FUN_00421040`。该函数比较 `[esi+0x4a4]` 与 200：
  - `<200`：64 字节零缓冲首 4 字节写 `07 F0 AA 00`，经 `FUN_00435fd0 → FUN_00437550` 的 Feature 路径发送，`Sleep(100)`；
  - `>=200`：缓冲前 10 字节写 `BB AA 99 88 AA AA AA AA AA AA`，经 `FUN_004360a0 → FUN_00437470` 的 `WriteFile` 重叠 I/O 输出路径发送，`Sleep(1600)`；随后把 65 字节清零，再写 `BB AA 99 88` 加零，经同一 `WriteFile` 路径发送第二次。
- **网页边界**：恢复出厂命令没有加入网页按钮；它既不是已验证的 7 字节 Feature 传输，又会清除整把键盘的数据，静态链里也没有写后回读确认。网页只实现“清空动作配置”这一层可回退的本地/键盘动作。
