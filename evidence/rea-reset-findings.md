# 重置键盘与恢复出厂：REA 静态核准记录

对象：`D:\Software\LT104\DeviceDriver.exe`（LT104 Beta 1.0.3.1，SHA-256 `82a560fba3c75ed3810776b05b1ed87c6ba7e93bf6efacf5550ed67bb2f176ab`）。以下结论来自 REA 直连 Ghidra 12.1.4 的伪代码与本地 Capstone 汇编核对；**没有向实体键盘发送恢复出厂命令**。

## 1. 文案编号

`language/2052.lan` 与 `language/1033.lan` 的 `[KB.DIALOG]`：

| ID | 简体中文 | English |
| --- | --- | --- |
| 152 / 153 | 重置键盘数据 / 恢复出厂设置 | Reset Keyboard / Restore Factory Settings |
| 165 / 166 | 重置确认文案 / 重置键盘 | Resetting keyboard… / Reset keyboard |
| 167 / 168 | 恢复出厂确认文案 / 恢复出厂设置 | Restore Factory Settings… / Restore Factory Settings |

## 2. “重置键盘数据” = 清空本地动作表 + 发送空动作配置

- `FUN_0040d230` 读取 `0xa6`、`0xa5` 两个字符串做确认框。
- 确认后执行 `DELETE FROM t_key_macro_data WHERE profile = ?`，把动作下拉重置到 0，调用 `FUN_004111e0`，并向队列写入 **code 6**（`local_28 = 6`）。
- `FUN_00420dc0` 的 code 6 分支调用 `FUN_00411e30(this)`，随后 `Sleep(100)`。`FUN_00411e30` 就是第二阶段已经还原的 21 报告动作配置发送器：`07 01 23 45 67` → 16×`07 88` 转义数据 → `07 AB CD EF` → `Sleep(50)` → `07 76 54 32 10` → `07 99` 配对块 → `07 FE DC BA 00`。
- 因此网页的“清空动作列表，再点‘写入宏 / 改键’”发送的 21 报告空配置，就是官方“重置键盘数据”在键盘侧执行的那一段；网页额外清空的是自己的 localStorage 列表，不删除官方程序的 SQLite 数据库。

REA evidence id（`procedure_pseudo_code`）：`ev_e70ebf75252df63fae0618f088bbeaf09d9ccbf4bdf36a20402961aa23b32bc4`（0x40d230）、`ev_cf60985ce67b9e6314810315e88f0c98bfaef4eb27666d1ab9adbce602cf22aa`（0x420dc0）。

## 3. “恢复出厂设置” = 队列 code 10 → `FUN_00421040`

- `FUN_0040d470` 读取 `0xa8`、`0xa7` 做确认框；确认后重置语言/页面状态，调用 `FUN_0040d720`、`FUN_00404ac0`、`FUN_00416ec0`，再向队列写入 **code 10**。
- `FUN_00420dc0` 的 code 10 分支调用 `FUN_00421040(this)`，随后 `Sleep(100)`。
- `FUN_00421040` 先准备 64 字节零缓冲，并按 `[esi+0x4a4]` 与 200 比较走两条路径：

| 分支 | 缓冲区前 10 字节 | 发送函数 | 等待 |
| --- | --- | --- | --- |
| `[+0x4a4] < 200` | `07 F0 AA 00 00 00 00 00 00 00`（`mov dword [ebp-0x48], 0x00aaf007`，word `[ebp-0x44]=0`，其余为零） | `FUN_00435fd0` → `FUN_00437550`，内部调用 IAT `[0x56d564]` 的 HID Feature 写入路径 | `Sleep(100)` |
| `[+0x4a4] >= 200` | 第一次：`BB AA 99 88 AA AA AA AA AA AA`，其余为零（`0x8899aabb`、`0xaaaaaaaa`、word `0xaaaa`） | `FUN_004360a0` → `FUN_00437470`，内部走 `WriteFile`/`GetOverlappedResult` 输出写路径（IAT `[0x5350d0]`） | `Sleep(0x640)` = 1600 ms |
| 同一新固件分支的第二次写入 | 先把 0x41 字节清零，再写 `0x8899aabb`、0、0 → `BB AA 99 88 00 00 00 00 00 00` | 同上 `FUN_004360a0` | 无额外等待 |

新固件分支之后还会调用 `FUN_0041b9a0`、`FUN_00410b10`、`FUN_00419720` 刷新界面/本地状态。函数没有在写后读取设备确认结果。

**网页未加入恢复出厂按钮的原因**：它不走已验证的 7 字节 WebHID Feature 路径，而是另一条 `WriteFile` 输出报告路径；命令会清除整把键盘的数据，且新固件分支需要 1600 ms 等待和两次写入。没有硬件回读/恢复验证前，只把这个命令作为静态研究记录。

REA evidence id：`ev_54254b2725f739bac4dd849680ff8ba393e57dff327a1cede69c2f0edd84fac1`（0x40d470）、`ev_9f7b88bc5565a9aa626fdf0be450b52fe7364194ba9860f2556985297abaab97`（0x421040）、`ev_fabd8831a84a3e60d7b4b81479805a805519eddbc9215d44e08a6ac35203aae`（0x4360a0）。
