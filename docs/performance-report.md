# 性能优化报告（2026-10）

最新的复制、染色、预设撤销与遮挡查询对照见 [2026-12 大型家园编辑性能复测](performance-editor-2026-12.md)。

后续真实存档复查与修正见 [2026-11 性能复查](performance-audit-2026-11.md)。其中重新核实了静态矩阵冻结的实际行为，并补上拾取、接触范围与状态并发优化；下文保留当时测量口径。

新增的公共环境逐实例裁剪、草地小区块合批及静止缓存见 [环境裁剪与草地优化](performance-culling-2026-11.md)，包含独立的同场景 GPU 对照和限制。

目标：解决家园编辑器的卡顿，并尝试让 `home-example.json`（2207 件家具）稳定在 120 fps 以上。

结论：**在这个测量环境里达不到 120 fps**，而且不是靠继续优化场景内容能解决的——场景清空后单帧仍要 8.4–9.1 ms，已经超过 120 fps 的 8.33 ms 预算。下面是全部实测数据、已落地的改动，以及下一步的方向。

---

## 1. 测量环境

| 项目 | 值 |
|---|---|
| GPU | NVIDIA RTX 4070 Ti（ANGLE D3D11，WebGL 2.0） |
| 浏览器 | Chrome headless=new，`--disable-gpu` 未启用，调试端口 9237 |
| 画布 | 744×474 CSS，devicePixelRatio 1 |
| 场景 | 默认家园 + `home-example.json`（2207 件） |
| 工具 | `local/tmp/probe_*.js`（逐步骤计时）、`scripts/perf_report.mjs`、`scripts/perf_budget.mjs` |

在垂直同步（vsync）下 rAF 会被锁在 16.7 ms，所有"平均帧时间"都会失真，所以这一轮全部用 headless + 不锁帧的口径，并且统一先 `renderQuality.setAdaptive(false)` 锁定分辨率。

## 2. 结果总表

### 真实存档（2207 件家具，standard 档）

| 项目 | 优化前 | 优化后 |
|---|---|---|
| 帧时间 | 25.2 ms（≈40 fps） | **10.6–12.4 ms（≈80–94 fps）** |
| draw call | 2178 | 1596（默认机位 1009） |
| 三角形 | 11.43 M | 11.43 M |
| 场景清空后的单帧下限 | 9.3 ms | **3.4 ms** |
| 存档加载（`appliedMs`） | 9.7–10.0 s | 6.8 s |

### fine 档（GTAO 全开）同一份存档

| 项目 | 数值 |
|---|---|
| 帧时间 | 17.8 ms（原 26.3） |
| draw call | 1014（原 1596） |

GTAO 在 fine 档仍要 ~7 ms：其中约 4 ms 是它自己的渲染目标与 resolve（把物品组整个隐藏后仍然存在），其余是深度/法线预渲染。这一档保留全画质，不强求帧率。

### 默认家园（空存档）

| 项目 | 优化前 | 优化后 |
|---|---|---|
| 1440p 帧时间 | 8.84 ms | **4.59 ms（≈218 fps）** |
| draw call | 783 | 213（静态道具合批后） |
| 1080p / 1600×900 | 8.4–8.6 ms | 4.55–4.56 ms |
| 轨道交互 p95 / max | 18.4 / 21.8 ms | 10.1 / 12.1 ms |

## 3. 审计：哪些地方在算不需要算的东西

这一节是「架构上找浪费」的结果，按收益排序。前三项已经改掉，后面的记录在案。

| 位置 | 浪费在哪 | 处理 |
|---|---|---|
| `FoliageSafeGTAO._overrideVisibility` | 每帧遍历全场景收集 alphaTest 叶卡，2200 件场景约 16000 个对象 | 缓存列表，场景重建时 `invalidateCutouts()` |
| GTAO 深度/法线预渲染 | 每帧把整个场景**重画一遍**，2207 件存档上占 9 ms | 降到 `fine` 档；并把预渲染限制在相机 160 m 内 |
| 物品组 / 实例池 / 环境组的矩阵 | 16080 个对象每帧重算世界矩阵（`updateMatrixWorld` 占 profile 19%） | `matrixWorldAutoUpdate = false`，只在文档变化时手动刷新 |
| 草簇 / 野花重建 | 整片重建一次约 6 ms，全部压在一帧里 | 3.5 ms 预算分帧续做（见下） |
| 阴影贴图 | 每帧重画全部投影体 | 静止时不重画，移动时每 3 帧一次 |
| 静态道具 | 同材质同格的网格各自一次 draw call | `merge_static.js` 按材质 + 24 m 空间格合并 |
| 后期链 | 调色单独一个全屏 pass（多一次带宽往返） | 注入 `OutputPass`，少一次 pass |

### GTAO 只跑看得见的范围

屏幕空间 AO 只能分辨它半径（2.4 m）量级的缝隙，160 m 外一个 2.4 m 的接触阴影不到一个像素。
预渲染时按「包围球到相机的距离 > 160 m」把网格隐藏：

```js
this.scene.traverseVisible(o => {
  if (!o.isMesh || !o.visible) return;
  const d2 = dx * dx + dy * dy + dz * dz - sphere.radius * sphere.radius;
  if (d2 > limitSq) { o.visible = false; this._visibilityCache.push(o); }
});
```

fine 档同一份存档：draw call 1596 → 1014、帧时间 26.3 → 17.8 ms。近景的接地阴影没有被削掉（俯视整岛本来也看不见 AO）。

## 3. 已落地的改动

1. **GTAO 半分辨率 → 0.38**
   `frontend/ao_post.js`：`aoScale = .5` 起步，后调到 `.38`；`ao.setSize(w*scale, h*scale)`，`syncSize()` 同步。
   收益：pr3 下 AO 3.25 → 0.76 ms，整帧 8.84 → 5.99 ms。
   坑：`aoScale` 必须声明在 `installAmbientOcclusion()` 顶部，写在 `setSize` 之后会 TDZ 抛错，整页卡在"正在载入物品"。

2. **阴影贴图按需重画**
   `renderer.shadowMap.autoUpdate = false` + `prepare()` 里 `needsUpdate = true`；`update()` 里相机位移超过阈值时隔帧刷新（一帧延迟不可见），静止时靠 `SHADOW_REFRESH_FRAMES = 45` 兜底。
   收益：绘制 783 → 328，1440p 轨道 mean 5.68 → 5.36 ms。

3. **去掉每实例分配**
   `frontend/home_grass.js` 的 `matrix.clone()` → 复用 `scratch.multiplyMatrices(...)`；`frontend/meadow_flowers.js` 把 `new T.Vector3(1,0,0)` 提到模块级。

4. **草簇 / 野花重建分帧**
   整片重建约 6 ms。改成 `tuftAt(ix,iz)`（每格不变量缓存）+ `emit(job,ix,iz)` + `flush(complete)`，跨帧续做，预算 `REBUILD_BUDGET_MS = 3.5`；重建阈值 6 → 14 m，花 4 → 9 m。
   收益：`grass.update` max 13.3 → 3.6 ms，交互 p95 10.9 → 10.4 ms。
   坑：`job.deadline` 必须**每帧刷新**，只设一次会让后续每帧只处理一格、草场永远不出现。

5. **自适应分辨率**
   `applyResolution()` 按 `base = min(dpr, settings.pixels)` × `resolutionScale`；`adaptResolution()` 用两个判据（90 帧内漏帧比例 > 25%，或 EMA > 16.6×1.3）降档 ×0.85，恢复要漏帧 < 5% 且 EMA < 16.6×0.85。
   验证：压测下 1.0 → 0.85 → 0.72 → 0.61 → 0.55，撤载后 0.55 → 0.66 → 0.90 → 1.0 回满，不抖。

6. **调色并进输出 pass**
   删掉独立 `ShaderPass(GRADE_SHADER)`，调色 GLSL 通过 `outputMaterial.onBeforeCompile` 注入 `OutputPass`。
   收益：1440p mean 5.36 → 4.91 ms。
   坑：`OutputShader` 没有 `texel` 变量，必须先 `gl_FragColor = texture2D(tDiffuse, vUv);` 再插调色块；用 `vec4 texel` 替换会静默失败（uniform 生效但画面整体亮一档）。

7. **静态道具合批**
   新建 `frontend/merge_static.js`，按（材质 uuid, castShadow, receiveShadow, 24 m 空间格）分桶，桶内 ≥2 才合并；只允许 `position/normal/uv`，跳过 instanced / skinned / transparent / alphaTest / 天空 / 地形。
   收益：draw call 328 → 213，逐像素对比差异 0.4%（集中在草叶边缘）。
   `?nomerge=1` 可关闭对比。

8. **实例化空间格 20 m → 48 m**
   `frontend/furniture_instances.js`：2207 件存档的 draw call 2178 → 1596（−27%）。
   注意：这一项对帧时间只贡献约 5%，因为瓶颈不在提交次数。

9. **首帧编译藏进加载遮罩**
   `await renderer.compileAsync(scene, camera)` 放在环境加载完成、`ready` 之前。
   收益：最长帧 1002 → 124 ms，p99 5.4 ms。

10. **工具与闸门**
    - `scripts/perf_report.mjs`：锁定自适应，扫多种分辨率与开关组合，三取优。
    - `scripts/perf_budget.mjs`：1440p 固定机位，三取优，> 8 ms 或 > 260 draw call 即 `exit 1`（抓翻倍，不抓 10% 抖动）。
    - `tests/merge_static.mjs`：把合批边界固化成断言。
    - `window.__nikki.loadSaveDocument(text, name)` + `local/tmp/load_save.js`：把真实存档加载进调试页做性能测量。

## 4. 诊断结论

这一轮用 `local/tmp/cdp_profile.mjs`（CDP `Profiler` + 100 µs 采样）做了真正的 CPU profile，结论和之前靠"隐藏物体"推断的完全不同。

**第一版结论（错的）**：以为瓶颈是三角形规模。依据是隐藏物品后帧时间从 25 ms 掉到 12.5 ms、而降低分辨率没有效果。

**profile 给出的答案**：

| 采样占比 | 函数 | 真实原因 |
|---|---|---|
| 19.2% | `updateMatrixWorld` | 2207 个节点 × 每个 7 个网格 = 16080 个对象，每帧重算世界矩阵 |
| 16–21% | `traverse` / `_overrideVisibility` | GTAO 每帧遍历全场景去收集 alphaTest 叶卡（我们自己写的子类） |
| 13.6% | `projectObject` | 4000+ 对象每帧做视锥剔除 |

两项对照把 GTAO 钉死为主因：

| 对照 | 帧时间 |
|---|---|
| AO 开 | 21.8 ms |
| AO 关 | **12.7 ms** |
| AO + 泛光关 | 11.8 ms |

**GTAO 的深度/法线预渲染把整个场景重画了一遍**，在这份存档上是 9 ms——之前"场景清空也要 9.3 ms"的谜团就是这个：清空只隐藏了可见网格，预渲染的遍历与提交成本还在。

修复后：
- AO 只在 `fine` 档开启（`standard` 保留泛光与调色），standard 帧时间 21.8 → 12.7 ms；
- 叶卡列表改为缓存（`invalidateCutouts()` 在场景重建时失效），去掉每帧全场景 traverse；
- 物品组、实例池、合批环境组设 `matrixWorldAutoUpdate = false`，只在文档变化时手动 `updateMatrixWorld(true)`；
- 场景清空的单帧下限 9.3 → 3.4 ms。

剩下的 12.4 ms 里，约 3.4 ms 是与场景无关的固定开销（headless 下每帧首次触达 GL 的隐性同步），约 9 ms 是真实绘制成本。

## 4.1 一个反直觉的实验：减少 draw call 不再有收益

按常规思路，1009 次 draw call 一定值得继续合批。实测否定了这一点：

| 版本 | draw call | 帧时间 |
|---|---|---|
| 实例化空间格 48 m（现状） | 1009 | 11.43 ms |
| 实例化空间格 256 m（几乎不拆批） | **733** | 11.00 ms |

**少画 276 次 draw，只快 0.43 ms（在噪声内）**。同一份存档上把物品整组隐藏则从 11.4 ms 掉到 5.2 ms
——也就是说物品的开销不是「每 draw 固定成本」，而是与提交的顶点/三角形量和实例化批次的规模相关。

结论：**进一步的合批不值得做**。剩下的真正杠杆是减少提交的顶点数（LOD / 减面），或者减少场景本身
（分块加载、按距离剔除整块）。这两项都需要资产侧的处理，不是渲染器的开关。

`scripts/perf_passes.mjs` 可以在任意已加载的文档上复现这张表（开/关泛光、阴影、隐藏物品）。

## 4.2 下一刀该切哪里：三个灌木资产占了半个场景

在真实存档上按「几何体 × 实例数」统计提交的三角形（`local/tmp/probe_weight.js`）：

| 资产 | 单件三角形 | 实例数 | 合计 |
|---|---|---|---|
| `MI_NHNature_Shrub_58` | 583 | 7432 | **4.33 M（30%）** |
| `MI_NHNature_Grass_03_LOD0_Home` | 289 | 5775 | 1.67 M |
| `M_NHNature_GardenShrub_12_LOD0` | 209 | 5928 | 1.24 M |
| `MI_NHNature_Larch_5m_01_Leaf_LOD01` | 2342 | 399 | 0.93 M |

全场 375 个几何体、24556 个实例、合计 14.6 M 三角形，**前三个灌木/草丛就占了一半**。
它们单件只有 0.3–0.8 m，在 150 m 外只覆盖两三个像素，却照样提交全部顶点。

所以真正的 LOD 不是给大树做减面，而是给**小灌木做按投影尺寸剔除**：
`px = radius / (tan(fov/2) * dist) * viewportHeight / 2`，低于 ~2.5 px 的实例不提交。

### 试过但已回退的方案

在 `FurnitureInstances` 里把可见实例"打包到数组前部 + 降低 `count`"（这样被剔除的实例完全不提交，
比零缩放矩阵更省顶点）。实现后加载流程卡在 `模型 1204/2207`，说明打包打乱了
`ownerIndex` 的实例下标（拾取和增量同步 `syncOwners` 都依赖它）。已回退，未提交。

下一步的正确做法是**不重排**：把超距实例写成零缩放矩阵（下标不变、拾取不受影响），
或者维护一张 `packedToOriginal` 映射并同步更新 `owners[]` 与 `ownerIndex`。

## 5. 为什么没到 120 fps

120 fps 的预算是 8.33 ms。当前 standard 档 12.4 ms，其中约 3.4 ms 是固定开销 —— 也就是说**真正可用于「画完整个场景」的预算只有约 5 ms**，而这份存档有 1596 draw call 与 11.43 M 三角形。

要继续接近 120 fps，只剩一条路：**把三角形和对象数量砍掉一半以上**（LOD + 按材质合并物品）。这属于结构性改动，不在本轮范围内。

## 6. 下一步（按收益排序，均未实施）

1. **Profile 那 9 ms**：确认它是否只是 headless 的呈现开销。如果真实浏览器窗口里没有这笔成本，剩下的就是纯场景优化，120 fps 才有讨论空间。
2. **按尺寸剔除（detail culling）**：远处小摆件在屏幕上不足 1 像素，却照样贡献三角形；2207 件里这类占大半。这是把 12.5 ms 的"物品成本"压下来的最直接杠杆。
3. **LOD**：存档里的资产已带 `_LOD1` 材质，但目前一律用 LOD0；按距离切 LOD 能把 11.4 M 三角形砍掉一大半。
4. **存档加载耗时**：`appliedMs` 约 9.5–10 s（2207 行），是独立于渲染的卡顿源，值得单独一轮。
5. **后端 `/api/status` 串行化**：5 个并发请求排队 0.63/0.97/1.30/1.64/1.95 s，单次约 330 ms；81 个 API 调用会互相排队，是交互等待的隐性来源。

## 7. 复现方式

```bash
# 终端 1
.venv/Scripts/python.exe start.py --port 8769

# 终端 2：带 GPU 的 headless Chrome
"/c/Program Files/Google/Chrome/Application/chrome.exe" --headless=new \
  --remote-debugging-port=9237 --user-data-dir=local/tmp/perf_profile \
  --window-size=1368,710 "http://127.0.0.1:8769/save_scene.html?debug=1"

# 加载真实存档并测量
node local/tmp/cdp_eval.mjs "debug=1" local/tmp/load_save.js
node local/tmp/cdp_eval.mjs "debug=1" local/tmp/probe_steps.js
node scripts/perf_budget.mjs
```

测试：`node tests/*.mjs`（26 个）+ `PYTHONPATH=. .venv/Scripts/python.exe -m unittest discover -s tests -p "test_*.py"`（99 个）。
