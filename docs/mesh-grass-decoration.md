# 草坡表面装饰：统一解析调查

本机当前游戏资源已验证以下依赖链可读取。这里只记录结构与结论，不提交游戏资源、贴图、密钥或烘焙数组。

## 依赖链

`物品蓝图 → PaperMeshGrassMeshComponent → GrassBakedData (MeshGrassBakedData) → PackedGrassTypes (LandscapeGrassType) → GrassVarieties → GrassMesh / OverrideMaterials`

紫花海、矮草坡、素馨草坡、疏林草坡共享底层坡体网格，但蓝图引用不同装饰数据。因此装饰描述必须按物品/蓝图缓存，不能只按坡体 GLB 或材质缓存。

## 已核对样本

| 物品 | 蓝图后缀 | 烘焙数据后缀 | 花草引用 |
| --- | --- | --- | --- |
| 紫花海 1170000463 | BlueFlower_50M | BlueFlower_50M | Blue / Yellow / White，另有空槽 |
| 矮草坡 1170000467 | Grass_50M_01 | Grass_50M_01 | Grass_Common / Yellow / White / Shurb_Mixed |
| 素馨草坡 1170000470 | WhiteFlower_25M | WhiteFlower_25M | White / Yellow / Blue，另有空槽 |
| 疏林草坡 1170000647 | Bush_25M_01 | Bush_25M_01 | Grass_Common / Yellow / White / Shurb_Mixed |

这些是种类引用，不等于每一类都会以相同密度实际生成；最终分布还受权重、索引和变体规则控制。

## 可读字段

- 组件：`GrassBakedData`、相对变换、`LastCachedTransform`、`PaperCustomData`。
- 烘焙对象：`PackedResolution`、`PackedHeightData`、`PackedGrassEncodedWeightData`、`PackedGrassEncodedDisturbData`、`PackedGrassTypes`、`PackedWeightIndices`、`PackedDisturbIndices`。
- 四份样本的高度与编码权重数组长度均与网格分辨率乘积一致；50m 样本为 49×52，25m 样本为 25×24。
- `LandscapeGrassType.GrassVarieties`：模型、材质覆盖、密度、随机旋转、贴合法线、缩放范围、网格抖动、裁剪距离、平台替代模型和实例自定义数据。
- 蓝花类型指向 `S_NHNature_Shrub_58`，白花指向 `S_NHNature_GardenShrub_12`；它们是额外的模型实例，不只是地面颜色贴图。
- 某些 Mobile 变体的密度为零，不能把每个引用都直接生成出来。

## 编码权重与高度场的实测结论

`PackedGrassEncodedWeightData` 每格 1 字节，当前按**最多 4 个 2-bit 密度字段**解码，字段顺序与 `PackedGrassTypes` 一致；每个字段 0–3 表示该格该草种的簇数。这样解码后的总数与各草种密度分布一致：

- 蓝花海 1170000463：49×52=2548 格，2-bit 总和 21617（四字段 5407/5411/5390/5409）。
- 素馨草坡 1170000470 的 20m 样本 1170000464：600 格，总和 4921。
- 石坡 1170000510：108×102=11016 格，总和 16984。
- 山脊 1170000514：65×62=4030 格，总和 6578（四草种 1622/1631/1650/1675）。
- 石坡 1170000515：37×40=1480 格，总和 9070。

`PackedWeightIndices` 不参与 2-bit 字段解码；它看起来是每个草种的**材质 layer 索引**（514 为 [0,2,3,4]），7 只是没有材质的哨兵。草种字段是否存在只看该位置的 `PackedGrassTypes` 槽是否为 None。

`PackedHeightData` 每格一个 uint16，**0 表示没有表面，其余值为 `(raw-32768)/100` 米**。514 的 32769..35880 对应 0.01..31.12 m，464 的 32768..33063 对应 0..2.95 m，均与坡体 GLB 的 Y 范围吻合；地块分辨率与 GLB 的 X/Z 尺寸也一致（514 为 65×62，GLB 为 65.25×62.53 m）。`PackedGrassEncodedDisturbData` 是踩踏数据，当前原样暴露但尚未参与生成。

## 实现边界

统一解析可以基于组件类型和引用关系，不需要按中文名称或每个物品编写分支。沿依赖按需提取实际模型与材质，并在网页中合批实例化。

高度场与格内密度已经还原；游戏生成位置的随机序列、踩踏扰动和 `LastCachedTransform` 的历史世界位置仍未还原，不可把后者直接应用到编辑器物品上。

当前 `scene_mapping.json` 中的 `complete` 只反映已列出的静态组件覆盖，不能据此认定花草装饰已完整渲染。

## 当前实现

`asset_pipeline/decorations.py` 输出 schema 5：沿引用解析**全部**非空 `PackedGrassTypes`，每个类型带上 `field`（2-bit 字段序号）与 `weightIndex`（材质 layer），并把 `weights`、`heights`、`disturb` 原样返回；`weightEncoding='packed-2bit-density'`、`heightEncoding='uint16-centimetres-biased-32768'`。物品 1170000467–1170000515 是地形草坡，接口只保留包含 `S_NHNature_Grass_*` 的草种，黄花、白花和灌木不再生成；470 素馨草坡的烘焙里没有草种，因此只保留地面材质，不生成装饰实例。

`frontend/surface_grass_scatter.js` 逐格读取对应草种的 2-bit 密度，生成 0–3 株；零密度格和无高度格保留留白。每株在格内作确定性抖动，由高度场插值贴地，不添加悬空的随机 Y 偏移。最后一行/列与单格高度场也参与采样，遇到无表面格不会跨洞补草。一个草种类型若包含多个 `GrassVarieties`，每株按 `GrassDensity` 比例选一个变体，并遵循该变体的随机旋转、贴合法线、UE 缩放锁定方式及网格缩放；不再套用家园短草坪的统一间距、压缩高度和附加染色。高度场已经写在组件缩放后的空间里，装饰组抵消一次组件缩放；467 的纵向缩放为 0.375，仍保留这项补偿。当前缓存样本中，467 为 5592 株，514 为 1622 株，均与有效高度格上的烘焙密度总和一致。

`frontend/surface_decorations.js` 按游戏版本和物品缓存描述，按模型、颜色层和画质复用模型与材质准备结果。烘焙点直接交给共享 `grass_field` 做空间合批与远近绘制，避免为每个物品先构造一份完整合成三角网格；表面草不分配整块接地遮罩贴图。隐藏或暂存于撤销历史中的物品不继续生成草，复制出来的草组会重新注册自己的实时字段。切换画质保留已有分布和实例矩阵，并丢弃过期请求；清空场景后迟到的解析结果不会再挂回旧物品。

实例的 `PaperCustomData` 可选择花色数组层；紫花海的蓝紫花使用第 1 层，不能使用同一模型的默认黄色贴图。零密度 Mobile 变体不会生成。需要材质覆盖的变体目前保守跳过。

游戏原生随机序列、踩踏扰动和远近切换仍未还原，逐格抖动只是确定性近似，不宣称完整复原。装饰附属于物品，不增加存档家具记录；不参与落地支撑点计算，复制与变换随物品进行。

## 场景地面

`frontend/scene_ground.js` 原先生成的草地贴图已降级为回退方案。游戏资源就绪时改为请求 `/api/ground`，由 `asset_pipeline/ground.py` 从坡体网格的材质计划里取出真实地面槽 `MI_NH_Ground_10b`（`T_NH_Grass_01_Array_LAYER0/1/2` 与 `T_NH_Grass_Far`），沿用其 `uvRepeat`、`tint`、`normalIntensity` 与 `ormLayout='OR'`。地面尺寸随家具包围盒变化，贴图重复按源坡体换算出的一格世界尺寸（50 m / uvRepeat 10 = 5 m）重算，保持与游戏一致的贴图密度。

同一接口还返回 `cliff` 槽（`S_NHNature_Stone_04` 的 `MI_NHNature_Stone_04`，带 `topGrass` 覆盖层），供岛屿侧壁使用；游戏若没有该材质，`cliff` 为 `null`，地面退回整块草皮。

游戏里的家园地形不是模型：`X6Game/Content/UI/SysHome/HomeBP/Map/BP_Home_Editable_Terrain` 的 `DynamicMeshComponent` 在运行时生成 `DynamicMesh`，`BaseMaterials` 只有 `MI_NH_Ground_10`，包索引里没有家园的 Landscape 或岛屿网格（`S_LandscapeProxy_*` 全部属于 W01 开放世界）。因此编辑器自行生成空岛几何，形状就是可建造范围本身：`loadPlot()` 取 `/save_validation_rules.json` 的 `polygons`（`adapters/build_area.py` 里的同一份数据，存档厘米），经 `unionBoundary` 求并集、`chainLoops` 串成闭合环，再乘 `SAVE_TO_SCENE=0.01` 换算成场景米（场景单位是米：家具 `position/100`、`GridHelper(100,100)` 都是米）。`buildIslandFromLoops()` 用 `ShapeUtils.triangulateShape` 三角化台面，外加 2 圈草皮翻边、7 圈岩壁与锥形岛底；台面保持水平并落在 `y=0`，放置与可建造范围仍按平面计算。`orient()` 以岛内一点为参照统一三角形朝向，避免翻边与岩壁交界处出现背面剔除的空洞。台面走草地材质组，翻边与岩壁走 `cliff` 材质组（`geometry.addGroup`）。岛深 `depth=min(90,max(12,短边*0.26))` 米，`geometry.userData.depthMetres` 记录含裙边的总深度（当前地块 358×369 m，深 144 m）。没有地块数据时回退到 `buildIsland()` 的启发式轮廓。

材质装载失败时不再静默：`ensureMaterial` 的 Promise 会保留到描述符到达后重试，`update()` 每帧兜底，只有真正拿到 `map` 才替换地面；状态栏在 `#performance` 最前面显示「地面游戏草皮 / 地面预览草皮（原因）」，`dataset.groundMapType` 记录实际使用的 `png` 或 `ktx2`。
