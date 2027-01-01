# 狼途 LT104 网页驱动

给**狼途 LT104**（USB `1A2C:8280`）写的纯网页驱动。不用安装桌面软件，用 Edge 或 Chrome 打开页面，通过 WebHID 直接连接键盘，改灯、听歌律动、调宏都在这一个页面里完成。

**仓库地址**：GitHub [XiaoYangTech/LT104-Webdriver](https://github.com/XiaoYangTech/LT104-Webdriver) · CNB [InspireWorks/LT104-Webdriver](https://cnb.cool/InspireWorks/LT104-Webdriver)

![狼途 LT104 网页驱动](evidence/screenshots/01-desktop-default.png)

## 能做什么

- **灯光模式**：19 种固件灯效（常亮、呼吸、大风车、随波逐流、点彩夺目等），可调亮度 1–6、速度 1–5，右侧键盘实时预演。
- **三套本地方案**：方案 1 / 2 / 3 分别保存模式、亮度、速度等参数，切换后点“同步到键盘”写入。
- **音乐律动**：默认采集**系统声音**，键盘灯光跟着电脑正在播放的音乐变化；也支持麦克风和本地音频文件。
- **宏与改键**：最多 12 个动作槽，支持宏步骤、15 个内置快捷和单键重映射。
- **配置与备份**：导出 / 导入 JSON；损坏的备份不会覆盖已有配置。
- **界面**：左侧导航 + 右侧工作区，Material Design 2 标准蓝主题，桌面和手机宽度都能用。

## 快速开始

需要 Windows、桌面版 Edge 或 Chrome。页面本身不需要联网。

1. 下载仓库或[发布包](release/lt104-web-driver.zip)并解压。
2. 在项目根目录启动一个本地静态服务：

```powershell
python -m http.server 8765 --bind 127.0.0.1 --directory web
```

3. 浏览器打开 <http://127.0.0.1:8765/>。
4. 点击右上角 **连接键盘**，在浏览器弹窗里选择狼途 LT104（`1A2C:8280`）。
5. 选一个灯效，点 **同步到键盘** 即可。

> 请通过 `localhost` / `127.0.0.1` 或 HTTPS 打开页面。直接双击 `index.html` 的 `file://` 方式不能使用 WebHID。

## 使用说明

### 灯光模式

左侧列表是固件认识的 19 个灯光模式，不是简单按列表序号发送。选中模式后拖动亮度 / 速度，右侧会实时预演；点击 **同步到键盘** 才会写入。键盘没有灯效回读接口，所以“已同步”表示最近一次写入成功，不代表读回了硬件状态。

### 音乐律动

进入 **音乐律动** 页面，信号源保持默认的 **系统声音（共享屏幕 / 标签页音频）**：

1. 点击 **开启音乐模式并开始律动**。
2. 在 Edge / Chrome 弹出的共享窗口里选择“整个屏幕”或某个标签页。
3. 勾选 **共享系统音频** 或 **共享标签页音频**，点击共享。

网页拿到音轨后立即停止视频轨，只分析音频，不会显示或保存屏幕画面，也不会把系统声音回放出来。开始律动时会切换到模式 21，并可调音乐亮度 1–6、动态速度 1–5；停止时先发 0 幅度，再恢复主面板灯效。

也可以切换为麦克风或本地音频文件。**页面需要保持打开**，关闭浏览器后就不再发送幅度帧。

### 宏与改键

支持三类动作：

- **录制宏**：最多 15 步按键序列，每步设置按住和间隔毫秒数；
- **内置快捷**：全选、复制、粘贴、保存、切换窗口、关闭应用等 15 种；
- **单键重映射**：把某个键映射为另一个 HID 按键。

动作列表保存在浏览器本地，点击 **写入宏 / 改键（实验）** 才会发送到键盘。写入会替换键盘侧自定义动作，首次试用建议只写一个简单动作。

### 配置与备份

**配置与备份** 页面可以导出当前三套灯效、宏动作和草稿步骤为 JSON，也可以导入恢复。导入只改浏览器本地配置，不会直接写入键盘。

## 浏览器与设备

| 项目 | 支持情况 |
| --- | --- |
| 浏览器 | 桌面版 Microsoft Edge / Google Chrome（需要支持 WebHID） |
| 键盘 | 狼途 LT104，VID `1A2C` / PID `8280` |
| 连接方式 | 物理键盘的厂商 HID 集合 `0xFF01` / Usage `1`，Report ID `7`，7 字节 Feature 载荷 |
| 操作系统 | Windows 10 / 11 |

页面使用 `localStorage` 保存本地方案与动作，不加载外部脚本、字体或统计服务，音频只在当前标签页内分析。

## 项目结构

```text
web/         网页源码（HTML / CSS / JS / 键盘布局）
tests/       Node 协议测试
tools/       浏览器测试、HID 探测与发布脚本
docs/        协议分析文档
post/        逆向过程长文
evidence/    测试结果、截图与分析证据
README.md
LICENSE
```

## 开发与验证

需要 Node.js 18+。浏览器测试使用 `playwright-core` 驱动本机 Edge，先安装开发依赖：

```powershell
npm install
```

然后运行测试：

```powershell
node --test tests/protocol.test.js tests/phase2-protocol.test.js
node tools/ui_smoke.mjs
node tools/ui_phase2_smoke.mjs
```

测试环境：Windows 11、Microsoft Edge 159。浏览器测试使用无头 Edge 和确定性 WebHID 夹具，不要求连接真实键盘；Edge 不在默认路径时可用环境变量 `EDGE_PATH` 指定浏览器可执行文件。

协议细节、命令格式和逆向证据在 [docs/protocol.md](docs/protocol.md)；开发过程和界面前后变化见[逆向长文](post/吾爱破解-LT104网页驱动逆向实录.md)。

## 说明

- 这是面向已安装的 LT104 Beta 1.0.3.1 做的互操作研究，不包含官方程序的源码、皮肤图片或字体。
- 逐键任意 RGB 和隐藏的自定义逐键模式不属于可用功能：LT104 固件未开放模式 2，网页只保留固件实际支持的 19 种灯光模式。
- 灯光预演是前端动画，不代表固件逐帧效果；宏触发、音乐律动观感等请以实际键盘为准。

## 作者与许可证

本项目由 [亿方运维](https://www.yfyw.top) 制作，欢迎关注 B 站 [小杨聊科技](https://space.bilibili.com/413043448)。

源码采用 [MIT License](LICENSE) 开源。

## 项目开源地址

- **CNB**：<https://cnb.cool/InspireWorks/LT104-Webdriver>
- **GitHub**：<https://github.com/XiaoYangTech/LT104-Webdriver>

如果这个项目对你有帮助，欢迎点个 ⭐ **Star** 支持一下！
