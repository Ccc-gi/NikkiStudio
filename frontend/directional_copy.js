import * as T from 'three';

export function directionalCopyLayout(points,{direction='front',space='local',count=1,gap=0,quaternion=new T.Quaternion()}={}){
  if(!points.length||!Number.isInteger(count)||count<1||count>500||!Number.isFinite(gap))return {offsets:[],error:'副本数量需为 1–500 的整数，间隙需为有效数字'};
  const axes={front:[0,0,1],back:[0,0,-1],left:[-1,0,0],right:[1,0,0],up:[0,1,0],down:[0,-1,0]};
  const axis=axes[direction];if(!axis)return {offsets:[],error:'请选择复制方向'};
  const vector=new T.Vector3(...axis);if(space==='local')vector.applyQuaternion(quaternion);
  let min=Infinity,max=-Infinity;for(const point of points){const d=point.dot(vector);min=Math.min(min,d);max=Math.max(max,d);}
  const step=max-min+gap/100;
  if(!Number.isFinite(step)||step<.001)return {offsets:[],error:'间隙过小，复制步长至少需要 0.1 cm'};
  return {step,offsets:Array.from({length:count},(_,i)=>vector.clone().multiplyScalar(step*(i+1)))};
}

export function installDirectionalCopy({panel,placement,begin}){
  const ui=document.createElement('div');ui.className='directional-copy-ui';ui.hidden=true;ui.setAttribute('aria-label','定向复制设置');
  ui.innerHTML='<strong>定向复制</strong><label>坐标 <select aria-label="复制坐标"><option value="local">物品自身</option><option value="world">世界坐标</option></select></label><label>方向 <select aria-label="复制方向"><option value="front">向前</option><option value="back">向后</option><option value="left">向左</option><option value="right">向右</option><option value="up">向上</option><option value="down">向下</option></select></label><label>副本数量 <input aria-label="定向副本数量" type="number" min="1" max="500" step="1" value="1"></label><label>间隙 / cm <input aria-label="复制间隙" type="number" step="1" value="0"></label><p class="directional-copy-info" role="status"></p><small>0 cm 按模型包围盒贴合 · 负数允许重叠 · 副本不含原物品<br>前后左右对应 Z/X 轴，上下对应 Y 轴；物品自身坐标随物品旋转。</small><div><button class="directional-copy-confirm primary">确认复制</button><button class="directional-copy-cancel">取消</button></div>';
  panel.append(ui);
  const space=ui.querySelector('[aria-label="复制坐标"]'),direction=ui.querySelector('[aria-label="复制方向"]'),count=ui.querySelector('[aria-label="定向副本数量"]'),gap=ui.querySelector('[aria-label="复制间隙"]'),confirm=ui.querySelector('.directional-copy-confirm'),info=ui.querySelector('.directional-copy-info');
  for(const input of [space,direction,count,gap])input.oninput=()=>placement.update();
  confirm.onclick=()=>placement.confirm();ui.querySelector('.directional-copy-cancel').onclick=()=>placement.cancel();
  return {async start(quaternion){
    placement.cancel();space.value='local';direction.value='front';count.value='1';gap.value='0';ui.hidden=false;
    await begin({handle:true,layout:points=>directionalCopyLayout(points,{quaternion,space:space.value,direction:direction.value,count:Number(count.value),gap:Number(gap.value)}),onEnd:()=>{ui.hidden=true;},cancelText:'已取消定向复制，存档保持原样',hintText:layout=>layout.error??`定向复制 · 新增 ${layout.offsets.length} 件 · 确认生成 · 右键取消`,onPreview:(layout,total)=>{confirm.disabled=!total;info.textContent=layout.error??`新增 ${total} 件 · 每步 ${((layout.step??0)*100).toFixed(2)} cm`;}});
  }};
}
