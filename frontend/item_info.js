import {amount,repeatLoad} from './furniture_economy.js';

function el(tag,cls,text){
  const node=document.createElement(tag);
  node.className=cls;
  if(text!=null) node.textContent=text;
  return node;
}
const paths={
  copy:'M9 8h11v13H9z M15 5V3H4v13h2',
  ok:'M4 12l5 5L20 6', fail:'M5 5l14 14M5 19L19 5',
  leaf:'M12 21v-7C12 7 16 4 22 4c0 7-4 10-10 10C5 14 2 11 2 6c6 0 10 3 10 8M6 21h12',
  box:'M3 7l9-5 9 5v10l-9 5-9-5z M3 7l9 5 9-5M12 12v10M8 5l9 5',
  coin:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7l4 5-4 5-4-5z',
};
function icon(key){
  const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');
  svg.setAttribute('viewBox','0 0 24 24');
  svg.setAttribute('aria-hidden','true');
  path.setAttribute('d',paths[key]);
  svg.append(path);
  return svg;
}
function thumbnail(src){
  if(!src||src==='/placeholder.svg') return icon('box');
  const img=el('img','item-thumb');
  img.alt='';img.loading='lazy';img.decoding='async';
  img.onerror=()=>img.replaceWith(icon('box'));
  img.src=src;
  return img;
}
function copyButton(label,value){
  const button=el('button','item-copy');
  button.type='button';
  const feedback=el('span','copy-feedback');
  feedback.setAttribute('role','status');
  button.append(icon('copy'),feedback);
  button.title='复制'+label;
  button.setAttribute('aria-label',button.title+' '+value);
  let timer;
  button.onclick=async event=>{
    event.stopPropagation();
    let ok=false;
    try{await navigator.clipboard.writeText(String(value));ok=true;}
    catch{
      const field=el('textarea','copy-buffer');
      field.value=String(value);
      (button.closest('dialog')??document.body).append(field);
      try{field.select();ok=document.execCommand('copy');}catch{}
      finally{field.remove();button.focus({preventScroll:true});}
    }
    clearTimeout(timer);
    button.firstChild.replaceWith(icon(ok?'ok':'fail'));
    feedback.textContent=ok?'已复制':'复制失败';
    timer=setTimeout(()=>{feedback.textContent='';button.firstChild.replaceWith(icon('copy'));},1400);
  };
  return button;
}
export function identity({name,id,previewIcon},place){
  const head=el('div','item-identity');
  const title=el(place?'button':'strong','item-title',name);
  if(place){
    title.type='button';title.onclick=place;
    title.setAttribute('aria-label','拿起 '+name);
  }
  head.append(thumbnail(previewIcon),title,copyButton('名称',name),
    el('span','item-id','ID '+id),copyButton('物品 ID',id));
  return head;
}
export function materialList(recipe,batches=1){
  const list=el('div','item-materials');
  for(const m of recipe.materials){
    const chip=el('span','item-material');
    chip.append(thumbnail(m.previewIcon),el('span','',m.name),
      el('b','',amount({...m,raw:m.raw*batches})+' '+m.unit));
    list.append(chip);
  }
  return list;
}
export function itemDetails(detail,freed){
  const block=el('div','item-details'),rates=el('div','item-rates');
  function rate(label,value){
    const cell=el('span','',label);
    cell.append(el('b','',value??'待核实'));
    rates.append(cell);
  }
  rate('首件负载',detail?.load);
  rate('后续每件',repeatLoad(detail?.load));
  if(freed!==undefined) rate('移除节省',freed);
  block.append(rates);
  function way(key,label,value){
    const row=el('div','item-way');
    row.append(icon(key),el('span','',label),el('b','',value));
    block.append(row);
    return row;
  }
  const recipe=detail?.recipe;
  if(recipe){
    way('box','材料合成','每批 '+recipe.output+' 件');
    block.append(materialList(recipe));
  }
  for(const o of detail?.offers??[]){
    const row=way('coin',o.method+(o.stop?'（限时记录）':''),o.pack+' 件 / '+o.price+' '+o.currency);
    if(o.method==='特殊币购买') row.classList.add('special-purchase');
  }
  if(detail?.transplant) way('leaf','种植移栽','另行准备');
  if(block.children.length===1) way('box','获取方式','待核实');
  return block;
}
