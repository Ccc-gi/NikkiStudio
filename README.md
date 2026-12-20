# Nikki Studio

《无限暖暖》非官方家园存档编辑器。在本机打开家园 JSON，摆放家具、调整配色、核算负载与用料，再切到第一人称走进自己的设计。

**[下载 v3.0 · Windows x64 免安装包](https://github.com/Ccc-gi/NikkiStudio/releases/download/v3.0/NikkiStudio-v3.0-portable-win-x64.zip)**　·　[免安装版使用说明](docs/PORTABLE.md)　·　[从源码启动](#source-start)　·　[更新记录](docs/CHANGELOG.md)

## 花落无声 · 弧檐版

![家园全景 · 一弧入林，俯瞰樱林间的双层弧檐、圆厅天窗和临水木桥](docs/images/hanami-arc-overview.jpg)

这座临湖庭院用了 95 种物品，共 2,907 件，负载 286,573。两层白檐沿着圆厅向外舒展，一侧伸入樱林，另一侧沿着莲池弯向木桥。

想走进这座庭院，可以在资源校验通过后点击 **使用基础存档测试**。源码和免安装包都附带[这份存档](examples/hanami-arc.json)。在编辑器中也可以从 **文件 → 使用基础存档测试** 打开。

### 外观细节

![花与天井、花门、白檐临水和入林四处外景](docs/images/hanami-arc-exterior.jpg)

### 内饰细节

![天光花瀑、山入一窗、午后练习和樱下留春四处内景](docs/images/hanami-arc-interior.jpg)

以上画面均在 Nikki Studio 中用同一份存档拍摄。游戏内的光影、材质和碰撞效果可能有所不同。

[查看编辑界面](docs/images/editor-overview.png)　·　[家具属性与染色](docs/images/editor-properties.png)　·　[组合预设预览](docs/images/editor-presets.png)

## 使用前须知

本工具在 Windows 本机运行。请自备游戏安装文件、与版本匹配的 AES 和 usmap。示例只包含家园布置，模型和贴图从本机游戏读取。编辑自己的家园前，请先备份原存档，用副本验证编辑结果。

项目受 [BuildingMomo](https://github.com/ChanIok/BuildingMomo) 启发，并参考了部分代码。

## 🧭 使用总览

**准备游戏输入 → 启动应用 → 配置资源 → 打开存档 → 编辑与保存。**

| 目标 | 入口与说明 |
| --- | --- |
| 下载使用 | 前往 [Releases 下载 Windows x64 Portable](https://github.com/Ccc-gi/NikkiStudio/releases)，解压即可运行，无需安装开发工具；步骤见 [使用说明](docs/PORTABLE.md) |
| 从源码运行 | 展开 [使用前准备](#preparation) 和 [从源码启动](#source-start)，安装依赖并构建解析器 |
| 开始编辑 | 展开 [首次配置与编辑](#configuration)，完成资源校验后，选择示例或自己的家园存档 |
| 管理数据 | 展开 [数据保存在哪里](#data-storage)，了解配置、预设与缓存位置 |
| 了解兼容性 | 展开 [当前限制](#limitations)，查看预览效果和游戏版本的支持边界 |
| 参与开发 | 展开 [开发与测试](#development)，查看测试命令和技术文档 |

以下详细说明默认折叠，点击标题展开。

<details id="preparation">
<summary><strong>🧰 使用前准备</strong></summary>

### 运行环境

| 工具 | 要求与用途 |
| --- | --- |
| Windows | 当前主要运行与验证平台，解析器构建目标为 Windows x64 |
| Python | 3.12 或更高版本，以下命令使用 Windows 的 `py` 启动器 |
| Node.js 与 npm | 使用 Node.js LTS，用于安装前端依赖 |
| Git | 下载项目及构建时获取固定版本的解析器源码 |
| .NET SDK | **10.0 或更高且支持 `net10.0` 的 SDK**，用于构建解析器；仅安装 .NET Runtime 或 .NET 8 SDK 不够 |
| 浏览器 | 建议使用 Chrome 或 Edge，以支持选择目录和写回存档 |

安装工具后，重新打开终端，确认以下命令都可执行：

```text
py -3 --version
node --version
npm --version
git --version
dotnet --list-sdks
```

GitHub Desktop 可以管理项目，但构建脚本还需要终端能直接执行 `git`。首次安装会下载 Python/npm 依赖、第三方解析器源码和 .NET 依赖，需要可用的网络。

### 游戏输入

- 已安装的《无限暖暖》游戏目录，包含 `X6Game`。
- 与游戏版本匹配的 AES JSON。
- 与游戏版本匹配的二进制 `.usmap` 文件。映射接口返回的 JSON 元数据不能代替该文件。
- 可选的个人家园 JSON 存档。初次体验可直接使用随附的《花落无声·弧檐版》。

AES 与 usmap 的参考链接位于首次配置页面，程序不会自动抓取它们。

</details>

<details id="source-start">
<summary><strong>🚀 从源码启动</strong></summary>

### 1. 下载源码

使用 GitHub Desktop 克隆本仓库，或在仓库页面通过 **Code → Download ZIP** 下载并解压。打开项目文件夹，在包含 `launch.py` 和 `README.md` 的目录打开终端。以下命令均在该目录执行。

### 2. 安装项目依赖

```text
py -3 -X utf8 scripts/setup_dependencies.py
```

脚本会创建工程内的 `.venv`，安装 Python 依赖，并通过 npm 锁文件安装前端依赖到 `node_modules`。等待命令成功结束后再继续。

### 3. 构建资源解析器

首次从源码使用、且没有自行准备兼容解析器时，需要执行：

```text
py -3 -X utf8 scripts/build_parser_worker.py
```

脚本会下载固定提交版本的 CUE4Parse 源码，并将包含运行时的解析器构建到 `local/parser-worker`。它不会打包整个编辑器，也不需要游戏密钥或存档。

成功后应存在 `local/parser-worker/Nikki.AssetWorker.exe`。构建失败时，先检查 Git、.NET SDK 和网络；进入 .NET 构建阶段后的诊断记录在 `test-results/WORKER_BUILD.log`。出现 `NETSDK1045` 时，检查是否实际使用了支持 .NET 10 的 SDK。

### 4. 启动编辑器

```text
.venv\Scripts\python.exe launch.py
```

程序会启动本地服务并打开浏览器，默认地址为 `http://127.0.0.1:8769`。如果没有自动打开，请手动访问该地址。使用期间保持终端运行，结束后可在终端按 `Ctrl+C` 停止服务。

以后启动只需执行这一步；依赖或解析器源码更新时，再按更新说明重新安装或构建。

</details>

<details id="configuration">
<summary><strong>🎨 首次配置与编辑</strong></summary>

1. 在配置页面选择游戏目录，填写自己的 AES JSON，上传匹配的 `.usmap` 文件。默认会查找工程内已构建的解析器，也保留自备 CUE4Parse.CLI 的兼容入口。
2. 等待资源校验通过。解析器原生解压依赖首次初始化也可能需要网络。
3. 点击 **使用基础存档测试** 载入示例副本。打开示例会替换当前场景并取消选中的写入目标，首次按 Ctrl+S 会另存为新文件。要编辑自己的家园，可用 **文件 → 打开存档** 载入 JSON，或通过 **游戏 → 选择游戏目录** 授权后载入目标存档。
4. 编辑家具、布局或染色。首次使用模型时按需转换，后续复用本地缓存；不会预先导出整个家具库。
5. 使用“另存为存档”保存一个独立 JSON。浏览器支持时会打开保存对话框，否则通过下载保存文件。

#### 负载与用料

更新源码后重新启动本地服务。工具箱以单列图文卡片显示首件和后续每件负载、每批产出、材料用量和成品价。选中物品后，右侧还会显示移除它能节省的负载。工具箱、选中详情和负载清单中，点击名称或物品 ID 旁的复制按钮即可单独复制对应内容。可搜索“材料合成”“普通货币购买”“特殊币购买”或“种植移栽”。点击编辑器右上角的负载按钮，查看当前存档的物品、材料、成品费用及待核实项目，也可导出清单。

在仓库根目录运行以下命令。CLI 默认连接本机 8769 端口。使用其他端口时，在 PowerShell 中先设置 `$env:NIKKI_PORT='8771'` 等对应值。也可将 `NIKKI_TABLES` 指向包含新版 `furniture_catalog.json` 的目录进行离线统计。

```powershell
node scripts/scene-cli.mjs stats "目标.json"
node scripts/scene-cli.mjs stats "目标.json" --base "已有.json" --out "新增用料.txt"
node scripts/scene-cli.mjs stats "目标.json" --buy --json --out "购买优先.json"
```

负载统计整档所有实例，含隐藏物品。按物品 ID 分组，首件按完整负载计入，后续每件按首件的一半向上取整。例如同款首件 65，放三件共 131。选中物品时显示移除后可减少的负载。缺值时仅给出已知小计和缺值件数。`--base` 按物品编号抵扣已有数量，只影响采购及制作。相同物品先合并，再按整批或整包向上取整。默认优先合成，`--buy` 优先买成品，两者都会优先选普通货币。仅有限时记录或多档价格无法确定的购买项单列待核实。移栽树木另列。费用未计设计图解锁、背包库存及限购条件。数据来自当前挂载的游戏配置，实际可购买情况以游戏为准。

**基础积木缩放**　正方积木至环形积木（1170000554–1170000565）的属性面板与命令行 `add`、`edit`、`replay` 都按积木的局部宽、深、高输入。编辑器会换算为游戏的模型轴。打开已有存档不会改写原始缩放。

如果按旧版预览搭建的作品在游戏里有缝隙，可用 **文件 → 恢复旧版积木外观**，再另存为副本。它交换整份作品中宽深不同的基础积木的两个水平缩放值，可用 Ctrl+Z 一次撤销。游戏里原本正常的存档、已修正的副本和用新版命令行重新生成的作品无需再操作。

游戏更新本地存档后，点击工具栏右侧的存档名称，选中要写入的文件。想保留编辑器里的布置时，点 **保留场景，更新写入目标**。这一步只读取最新存档，保留当前视角、未保存修改和撤销记录。想改用游戏里的布置时，点 **载入游戏存档**，当前场景会被替换。

确认“游戏 → 保存到游戏存档”后，编辑器先把目标原文件备份到 `NikkiStudioBackups`，再用当前布置覆盖所选存档。两份布置不会合并。如果目标又发生变化，编辑器会阻止写入，请再次更新写入目标。建议首次验证先使用存档副本。

“保存到游戏存档”将旧版 `PlaceInfo`、新版 `Snapshots` 或记录数组统一写成 `NeedRestore: true` 和 `Snapshots`，保留编辑器内的原始文档格式。请在“游戏”菜单执行此操作，普通保存和另存为保留原格式。

选择游戏安装目录、X6Game、Saved 或 SavedData 时，如果存在同级的 BuildRecord 目录，保存 BUILD 家园存档可勾选同步最近修改的数字文件名 `.record`。请核对文件名，默认只写所选主存档。仅授权 BuildData 或选择 WORLDBUILD 时不写记录文件。同步前两份原文件都会备份到 BuildData/NikkiStudioBackups。若主存档已写入而记录同步失败，界面会单独提示。

资源配置中的游戏路径供后端读取模型；“游戏 → 选择游戏目录”用于浏览器授权存档读写，两者需要分别配置。后续资源配置可在设置中查看。

</details>

<details id="data-storage">
<summary><strong>📁 数据保存在哪里</strong></summary>

| 内容 | 默认位置 |
| --- | --- |
| 用户配置、AES、usmap、预设 | `%LOCALAPPDATA%/NikkiStudio` |
| 生成的模型、贴图及预览缓存 | 源码版：工程内 `local/cache`；Portable：EXE 旁的 `cache` |
| Python、前端及解析器依赖 | 工程内 `.venv`、`node_modules`、`local` |
| 导出存档 | 浏览器保存对话框选择的位置，或浏览器下载目录 |

运行不依赖 `dist`。配置和私有输入通过本地服务处理，不作为公开静态文件提供。

需要隔离配置和缓存时，可指定独立数据目录：

```text
.venv\Scripts\python.exe launch.py --data-dir local/isolated-data
```

显式 `--data-dir` 或环境变量 `NIKKI_STUDIO_DATA` 会将配置与缓存放入指定数据目录。普通启动仍使用默认用户目录；不要将密钥、映射或存档提交到仓库。

</details>

<details id="limitations">
<summary><strong>⚠️ 当前限制</strong></summary>

- 三维预览依赖当前游戏资源、匹配的密钥和映射。未支持或缺失的资源可能显示占位，存档中的相应数据仍会保留。
- 部分动画、特效、地形、水体和材质效果存在近似，预览不保证与游戏画面完全一致。
- 建造限制校验尚未完整覆盖；编辑器能保存 JSON，不代表游戏一定接受修改后的存档。
- 游戏更新后可能需要新的 AES、usmap 或解析适配。程序会提示重新校验；旧缓存恢复视图只显示已经生成的旧模型。
- 当前主要支持 Windows x64；游戏版本、浏览器和显卡环境可能影响兼容性与加载性能。

详细说明见 [资源解析与兼容边界](docs/resource-compatibility.md)。

</details>

<details id="development">
<summary><strong>🧪 开发与测试</strong></summary>

完成依赖安装后执行：

```text
.venv\Scripts\python.exe -X utf8 -m unittest discover -s tests -v
npm test
.venv\Scripts\python.exe -X utf8 scripts/audit_release.py
```

自动测试主要使用合成数据，不能代替真实游戏验收，也不能证明首次安装和真实解析器构建已经成功。

- [测试与验收说明](docs/TESTING.md)：自动测试、首次安装与真实游戏验收。
- [缓存管理](docs/cache-management.md)：缓存位置、清理和卸载。
- [架构说明](docs/ARCHITECTURE.md)：资源处理与存档设计。
- [更新记录](docs/CHANGELOG.md)。

</details>

## 📄 许可与第三方项目

本项目许可证见 [LICENSE](LICENSE)，第三方来源与许可见 [NOTICE.md](NOTICE.md)。本项目为非官方工具，与《无限暖暖》官方无隶属关系。
