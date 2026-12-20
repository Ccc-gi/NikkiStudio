import assert from 'node:assert/strict';
import {DAYLIGHT_LOOKS,createGraphicsSettings,normalizeGraphics,GRAPHICS_DEFAULTS,GRAPHICS_FIELDS,GRAPHICS_PRESETS,GRAPHICS_STORAGE_KEY} from '../frontend/graphics_settings.js';
const storage=()=>{const values=new Map();return {getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v)};};
const disk=storage();disk.setItem('nikki.renderQuality','fine');disk.setItem('nikki.environmentBrightness','1.5');
const config=createGraphicsSettings(disk);
assert.equal(config.values.texture,'original');assert.equal(config.values.exposure,1.5);
config.set('shadowMap',1024);
assert.equal(config.preset,'custom');assert.equal(config.values.texture,'original','lowering shadows preserves original textures');
config.set('sunAzimuth',230);config.set('homeGrass',false);
const restored=createGraphicsSettings(disk);
assert.deepEqual(restored.values,config.values);assert.equal(restored.preset,'custom');
config.applyPreset('standard');assert.equal(config.values.shadowMap,2048);assert.equal(config.values.sunAzimuth,230,'graphics presets preserve environment choices');assert.equal(config.values.exposure,1.5);
const events=[];config.subscribe((v,changed)=>events.push(changed));
config.set('homeGrass',false);
assert.equal(config.values.homeGrass,false);
assert.deepEqual(events.at(-1),['homeGrass']);
config.set('bloom',false);assert.deepEqual(events.at(-1),['bloom']);
config.resetCategory('environment');assert.equal(config.values.sunAzimuth,GRAPHICS_DEFAULTS.sunAzimuth);assert.equal(config.values.bloom,false);
const invalid=normalizeGraphics({resolution:Infinity,texture:'ultra',sunColor:'invalid',bloom:'false',activeFps:60,idleFps:144,shadowRange:20,shadowMinRange:40,aerialStart:150,aerialEnd:50,unknown:2});
assert.equal(invalid.resolution,100);assert.equal(invalid.texture,'preview');assert.equal(invalid.sunColor,GRAPHICS_DEFAULTS.sunColor);assert.equal(invalid.bloom,true);
assert.equal(invalid.idleFps,60);assert.equal(invalid.shadowMinRange,20);assert.equal(invalid.aerialEnd,151);assert.ok(!('unknown' in invalid));
disk.setItem(GRAPHICS_STORAGE_KEY,'{broken');assert.deepEqual(createGraphicsSettings(disk).values,GRAPHICS_DEFAULTS);
const unavailable={getItem(){throw Error('disabled');},setItem(){throw Error('full');}};
assert.doesNotThrow(()=>createGraphicsSettings(unavailable).set('shadowMap',0));
for(const preset of Object.values(GRAPHICS_PRESETS))for(const key of Object.keys(preset))assert.ok(key in GRAPHICS_FIELDS);
assert.ok(Object.isFrozen(config.values));
assert.equal(normalizeGraphics({shadowMoving:2.7}).shadowMoving,3,'shadow refresh modulo always uses a whole frame interval');
assert.equal(normalizeGraphics({grassNear:29,grassDistance:12}).grassDistance,30,'distance attenuation starts beyond the protected foreground');
globalThis.devicePixelRatio=2;
assert.equal(createGraphicsSettings(storage()).values.resolution,100,'new preferences use native resolution on high-DPI displays');
const legacy=storage();legacy.setItem('nikki.renderQuality','standard');
const migrated=createGraphicsSettings(legacy);assert.equal(migrated.values.resolution,75,'migration preserves the previous 1.5 pixel-ratio cap');assert.equal(migrated.preset,'custom','a migrated combination does not pretend to match a new preset');
delete globalThis.devicePixelRatio;
const oldLook=storage();oldLook.setItem(GRAPHICS_STORAGE_KEY,JSON.stringify({version:1,preset:'fine',values:{...GRAPHICS_DEFAULTS,...GRAPHICS_PRESETS.fine,sunAzimuth:122,sunElevation:34,skyZenith:'#2161ad',exposure:1,ambientIntensity:1.7}}));
const morning=createGraphicsSettings(oldLook);
assert.equal(morning.values.sunAzimuth,GRAPHICS_DEFAULTS.sunAzimuth,'untouched old light direction migrates to morning');
assert.equal(morning.values.skyZenith,GRAPHICS_DEFAULTS.skyZenith);
assert.equal(morning.values.ambientIntensity,1.7,'custom light settings survive migration');
assert.equal(morning.values.texture,'original','environment migration preserves quality');
morning.set('sunAzimuth',122);
assert.equal(JSON.parse(oldLook.getItem(GRAPHICS_STORAGE_KEY)).version,8);
assert.equal(createGraphicsSettings(oldLook).values.sunAzimuth,122,'v2 intentional use of the old value is not migrated again');
const oldDynamic=storage();oldDynamic.setItem(GRAPHICS_STORAGE_KEY,JSON.stringify({version:2,preset:'fine',values:{...GRAPHICS_DEFAULTS,...GRAPHICS_PRESETS.fine,dynamicResolution:true,minResolution:35,surfaceGrass:true}}));
const fixed=createGraphicsSettings(oldDynamic);
assert.equal(fixed.preset,'fine');assert.equal(fixed.values.resolution,100);
assert.ok(!('dynamicResolution' in fixed.values)&&!('minResolution' in fixed.values),'old preferences cannot reactivate removed dynamic resolution');
assert.ok(!('surfaceGrass' in fixed.values),'legacy attached vegetation setting is ignored');
fixed.set('surfaceGrass',true);assert.equal(fixed.preset,'fine');
fixed.set('dynamicResolution',true);assert.equal(fixed.preset,'fine');
for(const preset of ['light','standard','fine']){fixed.applyPreset(preset);assert.ok(!('dynamicResolution' in fixed.values));}
console.log('PASS independent graphics settings, preset patches, migration, persistence and validation');

const priorGarden=storage();
priorGarden.setItem(GRAPHICS_STORAGE_KEY,JSON.stringify({version:2,preset:'custom',values:{sunAzimuth:345,exposure:1.25,bloom:false}}));
const illustrated=createGraphicsSettings(priorGarden);
assert.equal(illustrated.values.sunAzimuth,GRAPHICS_DEFAULTS.sunAzimuth);
assert.equal(illustrated.values.exposure,1.25);
assert.equal(illustrated.values.bloom,false);
assert.equal(illustrated.values.contactShade,GRAPHICS_DEFAULTS.contactShade);

const oldIllustration=storage();
oldIllustration.setItem(GRAPHICS_STORAGE_KEY,JSON.stringify({version:3,preset:'standard',values:{
  ...GRAPHICS_DEFAULTS,illustration:1,saturation:1.15,contrast:1.01,gamma:1,bloomStrength:.12
}}));
const natural=createGraphicsSettings(oldIllustration);
assert.equal(natural.preset,'standard');
assert.deepEqual(natural.values,GRAPHICS_DEFAULTS);
assert.equal(natural.values.illustration,0);
natural.set('illustration',1);
assert.equal(createGraphicsSettings(oldIllustration).values.illustration,1);

const oldMorning=storage();
oldMorning.setItem(GRAPHICS_STORAGE_KEY,JSON.stringify({version:4,preset:'custom',values:{sunElevation:49,sunAzimuth:60,exposure:1.4}}));
const canopy=createGraphicsSettings(oldMorning);
assert.equal(canopy.values.sunElevation,GRAPHICS_DEFAULTS.sunElevation);
assert.equal(canopy.values.sunAzimuth,GRAPHICS_DEFAULTS.sunAzimuth);
assert.equal(canopy.values.exposure,1.4);
canopy.set('sunElevation',49);
assert.equal(createGraphicsSettings(oldMorning).values.sunElevation,49);

const oldCanopy=storage();
oldCanopy.setItem(GRAPHICS_STORAGE_KEY,JSON.stringify({version:5,preset:'fine',values:{
  ...GRAPHICS_PRESETS.fine,sunAzimuth:15,sunElevation:33,sunColor:'#ffe7bf',ambientColor:'#c1dfff',
  canopyDapple:true,cloudShadow:true,exposure:1.27,skyCloudScale:.0016,saturation:1.035,vignette:0,
  publicAppearance:3,groundColor:'#e3cfbb',fogDensity:.003,contrast:1.12
}}));
const daylight=createGraphicsSettings(oldCanopy);
assert.equal(daylight.preset,'fine');
assert.deepEqual(daylight.values,{...GRAPHICS_DEFAULTS,...GRAPHICS_PRESETS.fine,
  publicAppearance:3,groundColor:'#e3cfbb',fogDensity:.003,contrast:1.12});
daylight.set('sunAzimuth',15);
daylight.set('canopyDapple',true);
assert.deepEqual(createGraphicsSettings(oldCanopy).values,daylight.values,'v6 keeps intentional uses of former defaults');
daylight.resetCategory('environment');
assert.deepEqual(daylight.values,{...GRAPHICS_DEFAULTS,...GRAPHICS_PRESETS.fine,publicAppearance:3});
oldCanopy.setItem(GRAPHICS_STORAGE_KEY,JSON.stringify({version:5,preset:'custom',values:{
  cloudShadow:true,cloudShadowStrength:.25,exposure:1.44,homeGrass:false
}}));
const tuned=createGraphicsSettings(oldCanopy);
assert.equal(tuned.values.cloudShadow,true,'keep the custom cloud projection');
assert.equal(tuned.values.exposure,1.44);
assert.equal(tuned.values.homeGrass,false);
console.log('PASS daylight migration, environment reset, appearance and custom settings');

const storedV6=storage();
storedV6.setItem(GRAPHICS_STORAGE_KEY,JSON.stringify({version:6,preset:'standard',values:{
  ...GRAPHICS_DEFAULTS,shadowIntensity:.91,sunIntensity:7,ambientIntensity:2.1,environmentIntensity:.54,
  bounceIntensity:.38,rimIntensity:.26,contrast:1.015,saturation:1,split:0,
  sunElevation:15,exposure:1.37,publicAppearance:2,fog:false
}}));
const updated=createGraphicsSettings(storedV6);
assert.equal(updated.preset,'standard');
assert.deepEqual(updated.values,{...GRAPHICS_DEFAULTS,sunElevation:15,exposure:1.37,publicAppearance:2,fog:false});
updated.set('sunIntensity',7);
assert.equal(createGraphicsSettings(storedV6).values.sunIntensity,7,'v7 preserves a manually restored v6 value');


const comparison=storage(),editor=createGraphicsSettings(comparison);
assert.equal(editor.daylight,'original');
assert.deepEqual(Object.keys(DAYLIGHT_LOOKS),['original','noon','grove']);
editor.set('sunColor','#fffbbb');editor.set('fov',58);editor.set('publicAppearance',3);
editor.applyPreset('fine');
const initial=editor.values,patches=[];
editor.subscribe((_,keys)=>patches.push(keys));
for(const name of ['noon','grove']){
  const patch=DAYLIGHT_LOOKS[name];
  editor.applyDaylight(name);
  assert.equal(editor.daylight,name);
  assert.deepEqual(editor.values,{...initial,...patch});
  assert.equal(editor.preset,'fine');
  assert.equal(editor.values.fov,58);assert.equal(editor.values.publicAppearance,3);
  assert.equal(createGraphicsSettings(comparison).daylight,name);
  for(const key of Object.keys(patch))assert.ok(!(key in GRAPHICS_PRESETS.standard),key);
}
editor.applyDaylight('grove');
editor.applyDaylight('constructor');
editor.applyDaylight(null);
assert.equal(patches.length,2,'one update per look and no duplicate updates');
editor.applyDaylight('original');
assert.deepEqual(editor.values,initial);
editor.applyDaylight('noon');
editor.set('exposure',1.34);
editor.applyDaylight('grove');
editor.set('sunElevation',36);
editor.set('fov',53);
assert.equal(editor.preset,'fine','lighting and camera are independent of quality');
const reopened=createGraphicsSettings(comparison);
assert.equal(reopened.daylight,'grove');
assert.equal(reopened.values.sunElevation,36);
reopened.applyPreset('standard');
assert.equal(reopened.daylight,'grove');
reopened.applyDaylight('noon');
assert.equal(reopened.values.exposure,1.34);
assert.equal(reopened.values.fov,53);
assert.equal(reopened.values.shadowMap,2048);
reopened.resetCategory('environment');
assert.equal(reopened.daylight,'noon');
assert.equal(reopened.values.exposure,DAYLIGHT_LOOKS.noon.exposure);
reopened.applyDaylight('grove');
assert.equal(reopened.values.sunElevation,36,'reset affects only the active look');
reopened.applyDaylight('original');
assert.equal(reopened.values.sunColor,'#fffbbb');
assert.equal(reopened.values.publicAppearance,3);
assert.equal(reopened.values.waterDepthTint,0);
assert.equal(reopened.values.canopyContrast,0);
assert.equal(reopened.values.foliageLight,0);

const previous=storage();
previous.setItem(GRAPHICS_STORAGE_KEY,JSON.stringify({version:7,preset:'fine',values:initial}));
const retained=createGraphicsSettings(previous);
assert.equal(retained.daylight,'original');
assert.deepEqual(retained.values,initial,'prior custom settings become the original look');
previous.setItem(GRAPHICS_STORAGE_KEY,JSON.stringify({version:7,preset:'fine',values:{...initial,...DAYLIGHT_LOOKS.grove}}));
const accepted=createGraphicsSettings(previous);
assert.equal(accepted.daylight,'grove');
accepted.applyDaylight('original');
assert.equal(accepted.values.sunElevation,GRAPHICS_DEFAULTS.sunElevation);
assert.equal(accepted.values.fov,58);
previous.setItem(GRAPHICS_STORAGE_KEY,JSON.stringify({version:8,preset:'standard',daylight:'__proto__',values:GRAPHICS_DEFAULTS,
  inactive:{grove:{fov:35,publicAppearance:3,texture:'light',sunElevation:150}}}));
const safe=createGraphicsSettings(previous);
assert.equal(safe.daylight,'original');
safe.applyDaylight('grove');
assert.equal(safe.values.sunElevation,85);
assert.equal(safe.values.fov,45);
assert.equal(safe.values.texture,'preview');
assert.equal(safe.values.publicAppearance,1);
console.log('PASS daylight switching, per-look controls, migration and separate quality');
