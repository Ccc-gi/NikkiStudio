import {GRAPHICS_FIELDS,GRAPHICS_CATEGORIES,GRAPHICS_DEFAULTS} from './graphics_settings.js';

export function installGraphicsSettingsUI(settings){
  const controls=new Map(),outputs=new Map();
  // Shader variants, target reallocations and sky reflection bakes are committed
  // on release rather than repeated for every pixel of a slider drag.
  const onRelease=new Set(['resolution','shadowSoftness','aoScale','sunAzimuth','sunElevation','sunGlow','cloudHeight','cloudOpacity','cloudScale','cloudCoverage','skyCloudOpacity','skyCloudCoverage','skyCloudScale']);
  for(const [category,info] of Object.entries(GRAPHICS_CATEGORIES)){
    const panel=document.querySelector(`[data-graphics-category="${category}"]`);
    if(!panel)continue;
    for(const group of info.groups){
      const section=document.createElement('div');section.className='settings-group graphics-group';
      const heading=document.createElement('h4');heading.textContent=group;section.append(heading);
      for(const [key,field] of Object.entries(GRAPHICS_FIELDS).filter(([,f])=>f.group===group)){
        const row=document.createElement('div');row.className='graphics-row';
        const label=document.createElement('label');label.htmlFor='graphics-'+key;label.textContent=field.label;
        const editor=document.createElement('div');editor.className='graphics-editor';
        let input;
        if(field.type==='select'){
          input=document.createElement('select');
          for(const [value,text] of field.options){const option=document.createElement('option');option.value=String(value);option.textContent=text;input.append(option);}
        }else{
          input=document.createElement('input');input.type=field.type==='boolean'?'checkbox':field.type==='color'?'color':'range';
          if(field.type==='number'){input.min=field.min;input.max=field.max;input.step=field.step;
            const value=document.createElement('input');value.type='number';value.className='graphics-number';value.min=field.min;value.max=field.max;value.step=field.step;value.setAttribute('aria-label',field.label+'数值');
            const unit=document.createElement('span');unit.className='graphics-unit';unit.textContent=field.unit;
            value.addEventListener('change',()=>{if(value.value!==''&&Number.isFinite(value.valueAsNumber))settings.set(key,value.valueAsNumber);else sync();});
            outputs.set(key,value);editor.append(value,unit);
          }
        }
        input.id=key==='homeGrass'?'grassGround':key==='batchRendering'?'batchRendering':'graphics-'+key;
        label.htmlFor=input.id;input.dataset.graphicsKey=key;
        const event=field.type==='number'&&!onRelease.has(key)?'input':'change';
        if(field.type==='number'&&onRelease.has(key))input.addEventListener('input',()=>{outputs.get(key).value=input.value;});
        input.addEventListener(event,()=>settings.set(key,field.type==='boolean'?input.checked:field.type==='number'||typeof field.value==='number'?Number(input.value):input.value));
        editor.prepend(input);row.append(label,editor);
        if(field.hint){const hint=document.createElement('p');hint.id='graphics-hint-'+key;hint.className='settings-hint';hint.textContent=field.hint;row.append(hint);input.setAttribute('aria-describedby',hint.id);}
        controls.set(key,input);section.append(row);
      }
      panel.append(section);
    }
    const reset=document.createElement('button');reset.type='button';reset.className='settings-action graphics-reset';reset.textContent='恢复本页默认值';reset.onclick=()=>settings.resetCategory(category);panel.append(reset);
  }
  const daylight=document.getElementById('daylightLook');
  daylight.addEventListener('change',()=>settings.applyDaylight(daylight.value));
  const choices=document.getElementById('daylightChoices');
  for(const option of daylight.options){
    const button=document.createElement('button');
    button.type='button';button.dataset.daylight=option.value;button.textContent=option.textContent;
    button.onclick=()=>settings.applyDaylight(option.value);
    choices.append(button);
  }
  const preset=document.getElementById('renderQuality');
  preset.addEventListener('change',()=>settings.applyPreset(preset.value));
  const shadows=document.getElementById('graphics-shadows'),antialias=document.getElementById('graphics-antialias'),grass=document.getElementById('graphics-grass');
  let shadowSize=settings.values.shadowMap||GRAPHICS_DEFAULTS.shadowMap,samples=settings.values.antialias||GRAPHICS_DEFAULTS.antialias;
  shadows.addEventListener('change',()=>settings.set('shadowMap',shadows.checked?shadowSize:0));
  antialias.addEventListener('change',()=>settings.set('antialias',antialias.checked?samples:0));
  grass.addEventListener('change',()=>settings.set('homeGrass',grass.checked));
  function sync(){
    daylight.value=settings.daylight;
    for(const button of choices.children)button.setAttribute('aria-pressed',String(button.dataset.daylight===settings.daylight));
    preset.value=settings.preset;
    for(const [key,input] of controls){const value=settings.values[key];if(input.type==='checkbox')input.checked=value;else input.value=String(value);if(outputs.has(key))outputs.get(key).value=String(value);}
    const v=settings.values;
    shadows.checked=v.shadowMap>0;antialias.checked=v.antialias>0;
    grass.checked=v.homeGrass;
    if(v.shadowMap>0)shadowSize=v.shadowMap;if(v.antialias>0)samples=v.antialias;
    document.getElementById('graphicsPresetDescription').textContent={light:'优先流畅，适合较大的家园。',standard:'兼顾清晰度与流畅度，适合日常编辑。',fine:'保留更多画面细节，对显卡性能要求较高。',custom:'已保留当前设置，也可以选择预设重新调整。'}[settings.preset];
    for(const [key,enabled] of Object.entries({shadowFilter:v.shadowMap>0,shadowSoftness:v.shadowMap>0&&v.shadowFilter==='pcss',shadowSamples:v.shadowMap>0&&v.shadowFilter==='pcss',shadowMinRange:v.shadowAuto,windSpeed:v.wind,windStrength:v.wind,aoIntensity:v.ao,aoRadius:v.ao,aoSamples:v.ao,aoScale:v.ao,aoDistance:v.ao,bloomStrength:v.bloom,bloomRadius:v.bloom,bloomThreshold:v.bloom,fogDensity:v.fog,fogColor:v.fog,cloudShadowStrength:v.cloudShadow,cloudShadowScale:v.cloudShadow})){
      if(controls.has(key))controls.get(key).disabled=!enabled;if(outputs.has(key))outputs.get(key).disabled=!enabled;
    }
  }
  settings.subscribe(sync);sync();
  return {controls};
}
