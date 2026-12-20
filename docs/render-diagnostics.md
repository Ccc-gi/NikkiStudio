# 编辑器渲染对照

这些 URL 只在包含 `debug` 参数时生效，直接使用编辑器的场景、材质加载和主渲染链。没有另起一套渲染器，不写存档，也不改保存的画质或草地开关。

- 基线：`/save_scene.html?debug&renderView=garden`
- 灰模：`/save_scene.html?debug&renderView=garden&renderCheck=clay`
- 无草：`/save_scene.html?debug&renderView=garden&renderCheck=no-grass`
- 简洁天空：`/save_scene.html?debug&renderView=garden&renderCheck=clear-sky`

`renderView=garden` 固定相机，便于同机位对照；`renderView=detail` 使用更近的机位，去掉它即可自由导航。普通编辑器 URL 不启用任何对照行为。

灰模保留叶片的原始 alpha 裁切，用中性材质去除贴图颜色和附加植被着色，避免把叶卡画成实心矩形。无草只暂时隐藏游戏草簇；简洁天空只隔离可见背景，保留原环境反射用于判断背景图案的影响。后两项都是诊断手段，不作为关闭内容的最终修复。

本轮确认：原草贴图是深绿色，浅白来自受光与补亮叠加；游戏草原始法线接近朝上，当前标准光照需要适配；叠加整体与高度缩放导致部分草簇过高。草丛适配方案经实景对照后被用户否定，已恢复原来的草几何、实例分布与着色；保留对树木、花瓣及均匀补光的调整。

截图应在加载完成后保存；浏览器错误日志必须同时检查。测试通过只能证明数据和着色器拼接约束，最终观感仍需同机位画面确认。
