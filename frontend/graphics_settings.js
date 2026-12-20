// One validated preference record. Presets are patches, never renderer modes.
export const GRAPHICS_STORAGE_KEY='nikki.graphicsSettings';
const number=(label,group,value,min,max,step,unit='',hint='')=>({label,group,value,min,max,step,unit,hint,type:'number'});
const choice=(label,group,value,options,hint='')=>({label,group,value,options,hint,type:'select'});
const toggle=(label,group,value,hint='')=>({label,group,value,hint,type:'boolean'});
const color=(label,group,value)=>({label,group,value,type:'color'});
export const GRAPHICS_FIELDS=Object.freeze({
  resolution:number('渲染比例','显示',100,50,200,5,'%', '以屏幕实际像素为基准；降低比例可减轻 GPU 负担。'),
  antialias:choice('多重采样抗锯齿','显示',4,[[0,'关闭'],[2,'2×'],[4,'4×'],[8,'8×']], '实际采样数受显卡支持限制。'),
  temporalAA:toggle('时间抗锯齿 TAA','显示',false,'利用前几帧的画面稳定细小轮廓，略微柔化细节并占用额外显存。'),
  texture:choice('贴图质量','材质','preview',[['light','轻量'],['preview','预览'],['original','原始高清']], '同时应用到物品、公共环境和草丛；高清切换需要加载资源。'),
  anisotropy:choice('各向异性过滤','材质',8,[[1,'1×'],[2,'2×'],[4,'4×'],[8,'8×'],[16,'16×']], '改善斜视地面的贴图清晰度，受显卡支持限制。'),
  shadowMap:choice('阴影分辨率','阴影',2048,[[0,'关闭'],[512,'512'],[1024,'1024'],[2048,'2048'],[4096,'4096']]),
  shadowFilter:choice('阴影过滤','阴影','pcf',[['pcf','柔和 PCF'],['pcss','接触柔和 PCSS']]),
  shadowSoftness:number('PCSS 光源大小','阴影',4,1,12,.5),
  shadowSamples:choice('PCSS 采样数','阴影',12,[[6,'6'],[12,'12'],[20,'20'],[32,'32']]),
  shadowIntensity:number('阴影浓度','阴影',0.95,0,1,.01),
  shadowCascades:toggle('三级太阳阴影','阴影',true,'在自动阴影范围下分层缓存近、中、远景，需至少 1024 分辨率和足够的阴影范围。'),
  shadowAuto:toggle('阴影范围跟随视距','阴影',true),
  shadowRange:number('阴影最大半径','阴影',160,12,240,2,'m','关闭自动范围后，使用此固定半径；范围越大，单位面积精度越低。'),
  shadowMinRange:number('近景阴影半径','阴影',20,8,60,2,'m'),
  shadowMoving:number('移动时刷新间隔','阴影',3,1,6,1,'帧'),
  shadowIdle:number('静止时刷新间隔','阴影',45,1,120,1,'帧'),
  contactShade:number('接触阴影','环境光遮蔽',.75,0,1,.05,'','沿实际可见轮廓，在贴合处形成窄而软的阴影。'),
  ao:toggle('环境光遮蔽 GTAO','环境光遮蔽',false,'增强物体接触处的层次，GPU 开销较大。'),
  aoIntensity:number('遮蔽强度','环境光遮蔽',.35,0,2,.05),
  aoRadius:number('遮蔽半径','环境光遮蔽',.5,.2,6,.1,'m'),
  aoSamples:choice('遮蔽采样数','环境光遮蔽',16,[[8,'8'],[16,'16'],[32,'32']]),
  aoScale:number('遮蔽渲染比例','环境光遮蔽',38,20,100,2,'%'),
  aoDistance:number('遮蔽最远距离','环境光遮蔽',160,20,240,10,'m'),
  bloom:toggle('高光泛光','后期效果',true),
  bloomStrength:number('泛光强度','后期效果',.075,0,1.5,.005),
  bloomRadius:number('泛光半径','后期效果',0.65,0,1,.01),
  bloomThreshold:number('泛光阈值','后期效果',1.1,0,3,.01),
  homeGrass:toggle('显示家园草丛','植被',true),
  grassDetail:number('远处草丛细节','植被',70,10,100,5,'%','近处保留原有分布；此项调整远处的显示数量。'),
  grassBudget:number('单个草场绘制预算','植被',5500,1000,16000,500,'簇','分别限制家园草场和各物品草场，不是全场总量。'),
  grassNear:number('近处完整细节距离','植被',12,4,30,1,'m'),
  grassDistance:number('草丛衰减起点','植被',26,12,80,2,'m'),
  wind:toggle('植被风动','植被',true),
  windSpeed:number('风动速度','植被',1,.1,3,.1,'×'),
  windStrength:number('风动幅度','植被',1,0,3,.1,'×'),
  activeFps:choice('操作时帧率上限','帧率',144,[[30,'30 FPS'],[60,'60 FPS'],[90,'90 FPS'],[120,'120 FPS'],[144,'144 FPS'],[165,'165 FPS'],[240,'240 FPS']]),
  idleFps:choice('静止时帧率上限','帧率',60,[[15,'15 FPS'],[30,'30 FPS'],[60,'60 FPS'],[90,'90 FPS'],[120,'120 FPS'],[144,'144 FPS']], '后台标签页暂停绘制，静止上限不超过操作上限。'),
  adaptiveGrass:toggle('自动降低远处草丛细节','自动调节',true,'优先减少远处草丛负担；不会改写目标细节参数。'),
  batchRendering:toggle('合并重复物品绘制','绘制',true,'减少绘制调用，建议保持开启。'),
  nativeLod:toggle('原始模型 LOD','绘制',true,'物品在画面中变小时自动切换兼容的游戏低模。近景和拾取保留原模型，中远层阴影可用兼容低模。'),
  lodPixels:number('LOD 细节阈值','绘制',120,40,240,10,'px','按显示像素估算物品直径，并限制其占视口短边的比例。数值越小，高细节保留越远。'),
  occlusion:toggle('静止视图遮挡剔除','绘制',true,'异步查询完全被遮住的网格；相机或场景变化时立即恢复绘制。'),
  gpuResidency:toggle('离屏区块显存回收','绘制',true,'回收长时间未参与任何绘制的模型和贴图 GPU 分配；转回视野时从内存自动恢复。'),
  gpuBudget:number('场景显存软预算','绘制',1024,256,4096,128,'MiB','按模型和贴图估算；可见、投影中及共享资源受保护，不能保证强制压到预算以内。'),
  // Outdoor midday. Resolve the same colours for the editor and the lighting lab.
  exposure:number('环境亮度','光照',1.05,.5,2,.01,'×'),
  canopyDapple:toggle('树隙光斑','光照',false,'在花径与长椅草地上额外投下柔和的局部光斑。'),
  canopyContrast:number('林下光斑','光照',0,0,1,.05,'','按树冠分布调节阳光明暗，树荫下的地面与花叶共用同一片光影。'),
  foliageLight:number('花叶透光','光照',0,0,1,.05),
  sunIntensity:number('阳光强度','光照',8.2,0,10,.1),
  sunAzimuth:number('太阳方位','光照',303,0,360,1,'°'),
  sunElevation:number('太阳高度','光照',52,5,85,1,'°'),
  sunColor:color('阳光颜色','光照','#ffe9cc'),
  ambientIntensity:number('天空散射光','光照',1.68,0,3,.01),
  ambientColor:color('天空散射色','光照','#dae4ff'),
  groundColor:color('地面反弹色','光照','#dcd3be'),
  indirectLight:number('局部间接光','光照',.85,0,1.5,.05,'','根据家园物品的颜色、体积与上方遮挡估算附近的反射光，设为 0 可关闭。'),
  bounceIntensity:number('补光强度','光照',0.35,0,3,.05),
  rimIntensity:number('轮廓光强度','光照',0.32,0,3,.01),
  environmentIntensity:number('环境反射强度','光照',0.46,0,2,.02),
  fog:toggle('距离雾','雾与空气',true),
  fogDensity:number('雾浓度','雾与空气',0.00125,0,.005,.00005),
  fogColor:color('雾颜色','雾与空气','#a0deff'),
  aerial:number('空气透视强度','雾与空气',0.8,0,2,.05,'×'),
  aerialStart:number('空气透视起点','雾与空气',40,0,150,5,'m'),
  aerialEnd:number('空气透视终点','雾与空气',180,50,500,10,'m'),
  skyZenith:color('天空顶部颜色','天空与云','#106dc9'),
  skyHorizon:color('地平线颜色','天空与云','#74c9ff'),
  cloudColor:color('云海颜色','天空与云','#fffcf7'),
  sunGlow:number('太阳光晕','天空与云',0.65,0,3,.05),
  cloudHeight:number('云海高度','天空与云',-70,-300,-10,5,'m'),
  cloudOpacity:number('云海不透明度','天空与云',1,0,1,.05),
  cloudScale:number('云海噪声比例','天空与云',0.0024,.001,.01,.0002),
  cloudCoverage:number('云海覆盖率','天空与云',0.64,0,1,.02),
  skyCloudOpacity:number('天空云不透明度','天空与云',1,0,1,.05),
  skyCloudCoverage:number('天空云覆盖率','天空与云',0.65,0,1,.02),
  skyCloudScale:number('天空云噪声比例','天空与云',0.0026,.001,.01,.0002),
  cloudShadow:toggle('云投影','天空与云',false),
  cloudShadowStrength:number('云投影浓度','天空与云',0.55,0,1,.05),
  cloudShadowScale:number('云投影噪声比例','天空与云',.018,.004,.04,.002),
  illustration:number('明彩插画强度','色彩',0,0,1,.05),
  saturation:number('饱和度','色彩',1.045,0,2,.005),
  contrast:number('对比度','色彩',1.035,.7,1.4,.005),
  warmth:number('暖色偏移','色彩',0.975,.7,1.3,.005),
  greenShift:number('绿色偏移','色彩',0,-.1,.1,.002),
  gamma:number('伽马','色彩',1,.6,1.6,.005),
  lift:number('暗部提亮','色彩',0.006,0,.15,.001),
  split:number('暗部冷调','色彩',0.03,0,.1,.005),
  vignette:number('暗角','色彩',0.45,0,1,.05),
  waterDepthTint:number('深水色泽','水面',0,0,1,.05,'','加深河心的蓝绿色，保留浅岸和水面反光。'),
  waterRipple:number('水面波纹幅度','水面',1,0,3,.1,'×','使用当前预览水材质。'),
  waterSpeed:number('水流速度','水面',1,0,3,.1,'×'),
  waterFoam:number('岸边泡沫','水面',1,0,2,.1,'×'),
  waterFlow:number('水流明暗纹理','水面',1,0,2,.1,'×'),
  planarReflection:toggle('河面平面反射','水面',false,'在平缓河段补充镜头外的倒影，需要额外绘制镜像场景。'),
  waterReflection:number('水面环境反射','水面',.55,0,2,.05),
  publicAppearance:choice('公共场景皮肤','公共场景',1,[[1,'配置 1'],[2,'配置 2'],[3,'配置 3']]),
  fov:number('相机视野','相机',45,30,90,1,'°')
});
export const GRAPHICS_CATEGORIES={
  quality:{label:'画面质量',groups:['显示','材质','阴影','环境光遮蔽','后期效果','植被']},
  performance:{label:'性能',groups:['帧率','自动调节','绘制']},
  other:{label:'其他',groups:['公共场景']},
  environment:{label:'环境与色彩',groups:['光照','雾与空气','天空与云','色彩','水面','相机']}
};
export const GRAPHICS_DEFAULTS=Object.freeze(Object.fromEntries(Object.entries(GRAPHICS_FIELDS).map(([k,v])=>[k,v.value])));
const presetKeys=Object.keys(GRAPHICS_FIELDS).filter(k=>GRAPHICS_CATEGORIES.quality.groups.includes(GRAPHICS_FIELDS[k].group)||GRAPHICS_CATEGORIES.performance.groups.includes(GRAPHICS_FIELDS[k].group));
const standard=Object.fromEntries(presetKeys.map(k=>[k,GRAPHICS_DEFAULTS[k]]));
export const GRAPHICS_PRESETS=Object.freeze({
  light:Object.freeze({...standard,resolution:75,contactShade:0,texture:'light',shadowMap:0,bloom:false,grassDetail:20,grassBudget:2500}),
  standard:Object.freeze({...standard}),
  fine:Object.freeze({...standard,texture:'original',shadowMap:4096,shadowFilter:'pcss',ao:true,shadowMinRange:12,grassDetail:100,grassBudget:8000})
});

// A look owns only these lighting and colour controls. The camera, quality,
// water animation and public scene appearance are shared across all looks.
const noon=Object.freeze({
  sunAzimuth:281,sunElevation:50,sunColor:'#fff0ce',sunIntensity:9.8,exposure:1.23,
  ambientColor:'#caecff',ambientIntensity:2.12,groundColor:'#ffdfbe',bounceIntensity:.5,
  rimIntensity:.58,environmentIntensity:.54,indirectLight:1,foliageLight:.85,
  canopyContrast:.45,canopyDapple:false,cloudShadow:false,illustration:0,
  contrast:1.055,gamma:.97,split:.005,saturation:1.21,greenShift:0,warmth:.995,lift:.005,vignette:.2,
  fog:true,fogDensity:.00165,fogColor:'#93d3ff',aerial:1.05,aerialStart:30,aerialEnd:150,
  skyZenith:'#0267da',skyHorizon:'#65ceff',skyCloudOpacity:.8,skyCloudCoverage:.58,
  cloudColor:'#fffdf8',sunGlow:.75,waterReflection:.6,waterRipple:1.1,waterFlow:1.2,waterDepthTint:.6
});
const daylightKeys=Object.keys(noon);
function daylightPatch(source){
  return Object.fromEntries(daylightKeys.map(key=>[key,source[key]]));
}
export const DAYLIGHT_LOOKS=Object.freeze({
  original:Object.freeze(daylightPatch(GRAPHICS_DEFAULTS)),
  noon,
  grove:Object.freeze({...noon,
    sunAzimuth:275,sunElevation:39,sunColor:'#ffe5ba',sunIntensity:10,exposure:1.18,
    ambientColor:'#a6dbff',ambientIntensity:1.6,groundColor:'#e3d7ca',bounceIntensity:.3,
    rimIntensity:.45,environmentIntensity:.38,indirectLight:1.1,foliageLight:1,canopyContrast:1,
    contrast:1.065,gamma:1,split:.025,saturation:1.19,warmth:.985,lift:.006,vignette:.5,
    fogDensity:.0015,fogColor:'#65bdff',aerial:1,skyZenith:'#0662bb',skyHorizon:'#5ec3fa',
    waterReflection:.5,waterDepthTint:.75
  })
});

export function normalizeGraphics(input={}){
  const next={...GRAPHICS_DEFAULTS};
  for(const [key,field] of Object.entries(GRAPHICS_FIELDS)){
    const value=input?.[key];
    if(field.type==='boolean'){if(typeof value==='boolean')next[key]=value;}
    else if(field.type==='color'){if(typeof value==='string'&&/^#[0-9a-f]{6}$/i.test(value))next[key]=value.toLowerCase();}
    else if(field.type==='select'){if(field.options.some(([v])=>v===value))next[key]=value;}
    else if(typeof value==='number'&&Number.isFinite(value))next[key]=Math.min(field.max,Math.max(field.min,value));
  }
  next.idleFps=Math.min(next.idleFps,next.activeFps);
  next.shadowMoving=Math.round(next.shadowMoving);next.shadowIdle=Math.round(next.shadowIdle);
  next.shadowMinRange=Math.min(next.shadowMinRange,next.shadowRange);
  next.grassDistance=Math.max(next.grassDistance,Math.ceil(next.grassNear/2)*2);
  next.aerialEnd=Math.max(next.aerialEnd,next.aerialStart+1);
  return Object.freeze(next);
}

// Upgrade only untouched v1 environment defaults; preserve individually tuned values.
const LEGACY_ENVIRONMENT_DEFAULTS={"ambientIntensity":0.95,"exposure": 1, "sunIntensity": 5.6, "sunAzimuth": 122, "sunElevation": 34, "sunColor": "#fff0d6", "ambientColor": "#bcd8f2", "groundColor": "#b4bd85", "bounceIntensity": 0.55, "rimIntensity": 0.4, "environmentIntensity": 0.72, "fogDensity": 0.0011, "fogColor": "#639ed0", "aerial": 1, "aerialStart": 45, "aerialEnd": 190, "skyZenith": "#2161ad", "skyHorizon": "#639ed0", "cloudColor": "#e8eef4", "sunGlow": 1.1, "cloudScale": 0.0032, "cloudCoverage": 0.52, "skyCloudScale": 0.0024, "skyCloudCoverage": 0.68, "cloudShadowStrength": 0.95, "saturation": 0.99, "contrast": 1.055, "warmth": 0.985, "greenShift": -0.006, "lift": 0.01, "split": 0.015, "vignette": 0.85};

const PREVIOUS_GARDEN_DEFAULTS={"aoIntensity":0.75,"aoRadius":2.4,"sunIntensity":5.2,"sunAzimuth":345.0,"sunElevation":23.0,"sunColor":"#fff3e3","ambientColor":"#c0d8f5","groundColor":"#a4b6b4","ambientIntensity":0.9,"bounceIntensity":0.22,"rimIntensity":0.2,"skyZenith":"#3479bf","skyHorizon":"#75a4d2","cloudColor":"#f5f7fa","sunGlow":0.85,"environmentIntensity":0.5,"fogDensity":0.00065,"fogColor":"#bccfdf","shadowIntensity":0.56,"exposure":1.0,"saturation":0.99,"contrast":1.035,"lift":0.006,"bloomStrength":0.3,"bloomThreshold":1.32,"bloomRadius":0.55,"vignette":0.35};

const ILLUSTRATED_DEFAULTS={illustration:1,saturation:1.15,contrast:1.01,gamma:1,bloomStrength:.12};

const NATURAL_MORNING_DEFAULTS={sunAzimuth:60,sunElevation:49,sunIntensity:6.3,sunColor:'#fff0bd',ambientColor:'#ccecff',groundColor:'#cce4b4',ambientIntensity:1.85,exposure:1.15,bounceIntensity:0.57,rimIntensity:0.25,environmentIntensity:0.72,shadowIntensity:0.57};

const CANOPY_GARDEN_DEFAULTS={
  sunColor:'#ffe7bf',sunIntensity:8.1,sunAzimuth:15,sunElevation:33,ambientColor:'#c1dfff',
  ambientIntensity:1.79,groundColor:'#bed2bb',environmentIntensity:0.6,bounceIntensity:0.3,
  rimIntensity:0.36,exposure:1.27,canopyDapple:true,cloudShadow:true,skyZenith:'#45bce8',
  skyHorizon:'#c9f1e8',cloudColor:'#fff9e2',skyCloudOpacity:0.85,skyCloudCoverage:0.62,
  cloudCoverage:0.5,fogColor:'#c1e7e0',fogDensity:0.0012,aerial:0.75,aerialStart:55,aerialEnd:240,
  saturation:1.035,contrast:1.045,warmth:0.985,greenShift:-0.002,gamma:0.985,lift:0.01,split:0.025,
  vignette:0,skyCloudScale:0.0016
};

// Only migrate the untouched controls from the previous daylight preset.
const DAYLIGHT_V6={
  shadowIntensity:0.91,sunIntensity:7,ambientIntensity:2.1,environmentIntensity:0.54,
  rimIntensity:0.26,bounceIntensity:0.38,saturation:1,contrast:1.015,split:0
};

export function createGraphicsSettings(storage=globalThis.localStorage){
  let values,preset='standard',daylight='original';
  // The active look is part of values. Keep only the other looks' lighting
  // controls here, never snapshots of the whole graphics configuration.
  const inactive={};
  try{
    const saved=JSON.parse(storage?.getItem(GRAPHICS_STORAGE_KEY)||'null');
    if([1,2,3,4,5,6,7,8].includes(saved?.version)){
      const restored={...saved.values};
      if(saved.version===1)for(const [key,old] of Object.entries(LEGACY_ENVIRONMENT_DEFAULTS))if(restored[key]===old)restored[key]=GRAPHICS_DEFAULTS[key];
      if(saved.version<3){
        for(const [key,old] of Object.entries(PREVIOUS_GARDEN_DEFAULTS))if(restored[key]===old)restored[key]=GRAPHICS_DEFAULTS[key];
        if(saved.preset==='light')restored.contactShade=0;
      }
      if(saved.version===3){
        for(const [key,old] of Object.entries(ILLUSTRATED_DEFAULTS))if(restored[key]===old)restored[key]=GRAPHICS_DEFAULTS[key];
      }else if(saved.version<3&&restored.gamma===1)restored.gamma=GRAPHICS_DEFAULTS.gamma;
      if(saved.version===3||saved.version===4){
        for(const [key,old] of Object.entries(NATURAL_MORNING_DEFAULTS))if(restored[key]===old)restored[key]=GRAPHICS_DEFAULTS[key];
      }
      // Migrate each unchanged field independently. Keep an explicitly tuned
      // cloud projection enabled when its strength or scale was customised.
      if(saved.version<6){
        const tunedCloud=['cloudShadowStrength','cloudShadowScale'].some(
          key=>Object.hasOwn(restored,key)&&restored[key]!==GRAPHICS_DEFAULTS[key]);
        for(const [key,old] of Object.entries(CANOPY_GARDEN_DEFAULTS)){
          if(key==='cloudShadow'&&tunedCloud)continue;
          if(restored[key]===old)restored[key]=GRAPHICS_DEFAULTS[key];
        }
      }
      if(saved.version<7){
        for(const [key,old] of Object.entries(DAYLIGHT_V6)){
          if(restored[key]===old)restored[key]=GRAPHICS_DEFAULTS[key];
        }
      }
      values=normalizeGraphics(restored);
      preset=Object.hasOwn(GRAPHICS_PRESETS,saved.preset)?saved.preset:'custom';
      if(saved.version===8){
        if(typeof saved.daylight==='string'&&Object.hasOwn(DAYLIGHT_LOOKS,saved.daylight))daylight=saved.daylight;
        for(const [name,defaults] of Object.entries(DAYLIGHT_LOOKS)){
          const patch=saved.inactive?.[name];
          if(name===daylight||!patch||typeof patch!=='object')continue;
          inactive[name]=daylightPatch(normalizeGraphics({...defaults,...patch}));
        }
      }else if(saved.version===7){
        // The preview's “adopt” button saved values without a look identifier.
        // Recognise exact matches only. Keep all other existing edits in 原生.
        for(const name of ['noon','grove']){
          if(daylightKeys.every(key=>values[key]===DAYLIGHT_LOOKS[name][key]))daylight=name;
        }
      }
    }else{
      const legacy=storage?.getItem('nikki.renderQuality'),migrate=Object.hasOwn(GRAPHICS_PRESETS,legacy);
      if(migrate)preset=legacy;
      const dpr=globalThis.devicePixelRatio||1,cap={light:1,standard:1.5,fine:2}[preset];
      const brightness=Number(storage?.getItem('nikki.environmentBrightness'));
      values=normalizeGraphics({...GRAPHICS_PRESETS[preset],...(migrate?{resolution:Math.min(dpr,cap)/dpr*100}:{}),...(brightness>=.75&&brightness<=1.5?{exposure:brightness}:{})});
    }
  }catch{}
  values??=normalizeGraphics();
  if(preset!=='custom'&&Object.entries(GRAPHICS_PRESETS[preset]).some(([key,value])=>values[key]!==value))preset='custom';
  const listeners=new Set();
  function commit(next,name){
    const previous=values;
    values=normalizeGraphics(next);preset=name;
    const changed=Object.keys(values).filter(k=>values[k]!==previous[k]);
    try{storage?.setItem(GRAPHICS_STORAGE_KEY,JSON.stringify({version:8,preset,values,daylight,inactive}));}catch{}
    for(const listener of listeners)listener(values,changed);
  }
  return {
    get values(){return values;},get preset(){return preset;},get daylight(){return daylight;},
    applyDaylight(name){
      if(typeof name!=='string'||name===daylight||!Object.hasOwn(DAYLIGHT_LOOKS,name))return;
      inactive[daylight]=daylightPatch(values);
      const patch=inactive[name]??DAYLIGHT_LOOKS[name];
      delete inactive[name];
      daylight=name;
      commit({...values,...patch},preset);
    },
    set(key,value){
      if(Object.hasOwn(GRAPHICS_FIELDS,key))commit({...values,[key]:value},presetKeys.includes(key)?'custom':preset);
    },
    applyPreset(name){if(Object.hasOwn(GRAPHICS_PRESETS,name))commit({...values,...GRAPHICS_PRESETS[name]},name);},
    resetCategory(category){
      const groups=GRAPHICS_CATEGORIES[category]?.groups;
      if(!groups)return;
      const next={...values};
      for(const [key,field] of Object.entries(GRAPHICS_FIELDS)){
        if(groups.includes(field.group))next[key]=DAYLIGHT_LOOKS[daylight][key]??field.value;
      }
      commit(next,category==='environment'||category==='other'?preset:'custom');
    },
    subscribe(listener){listeners.add(listener);return ()=>listeners.delete(listener);}
  };
}
