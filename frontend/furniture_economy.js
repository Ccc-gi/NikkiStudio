import {saveRows} from './save_validation.js';

export const costNote='同一物品 ID 首件全额，后续每件负载减半并向上取整。材料按整批制作，成品按整包购买。未计设计图、库存、限购和活动条件。';
export const repeatLoad=load=>load==null?null:Math.ceil(load/2);
// Round each copy individually. Rounding the combined copies undercounts odd loads.
export function itemLoad(load,n){
  if(n===0) return 0;
  return load==null?null:load+(n-1)*repeatLoad(load);
}
export const amount = ({raw,unit}) => unit==='kg' ? raw/10 : raw;
export function methods(detail) {
  return [...new Set([...(detail?.recipe?['材料合成']:[]),...(detail?.offers??[]).map(o=>o.method),...(detail?.transplant?['种植移栽']:[])])];
}
export function describeItem(detail) {
  const lines=[detail?.load==null?'负载待核实':'首件负载 '+detail.load+' · 同款后续每件 '+repeatLoad(detail.load)];
  const recipe=detail?.recipe;
  if(recipe) lines.push('材料合成 · 每批 '+recipe.output+' 件，'+recipe.materials.map(m=>m.name+' '+amount(m)+m.unit).join('、'));
  for(const o of detail?.offers??[]) lines.push(o.method+(o.stop?'（限时记录）':'')+' · 成品 '+o.pack+' 件 / '+o.price+' '+o.currency);
  if(detail?.transplant) lines.push('种植移栽 · 另行准备');
  if(lines.length===1) lines.push('获取方式待核实');
  return lines.join('\n');
}
function counts(data) {
  const map=new Map();
  for(const row of saveRows(data)){
    const id=String(row?.furnitureInfo?.cfg_item_id??row?.ItemID??'未知');
    map.set(id,(map.get(id)??0)+1);
  }
  return map;
}
function summarizeCounts(byId,catalog,scene=null){
  let knownLoad=0,unknownLoadCount=0;
  for(const [id,n] of byId){
    const load=catalog[id]?.economy?.load;
    if(load==null) unknownLoadCount+=n;
    else if(scene) {
      // A selection only frees the first-copy cost when no copy remains.
      const total=scene.get(id)??0;
      knownLoad+=itemLoad(load,total)-itemLoad(load,Math.max(0,total-n));
    }else knownLoad+=itemLoad(load,n);
  }
  return {totalLoad:unknownLoadCount?null:knownLoad,knownLoad,unknownLoadCount};
}
export function loadSummary(data,catalog){
  return summarizeCounts(counts(data),catalog);
}
export function removalLoad(selection,scene,catalog){
  return summarizeCounts(counts(selection),catalog,counts(scene));
}
export function loadText(summary){
  const known=summary.knownLoad.toLocaleString('zh-CN');
  return summary.unknownLoadCount?'已知负载 '+known+' · '+summary.unknownLoadCount+' 件待核实':'负载 '+known;
}
export function estimate(data,catalog,{base=[],buy=false}={}){
  const have=counts(base), materials=new Map(), currencies=new Map(), items=[];
  let count=0,needed=0,unresolved=0,transplants=0;
  const byId=counts(data);
  for(const [id,n] of byId){
    const info=catalog[id],detail=info?.economy;
    const {load=null,recipe=null,offers=[]}=detail??{};
    const need=Math.max(0,n-(have.get(id)??0));
    const row={id,name:info?.name??('物品 '+id),count:n,need,load,repeatLoad:repeatLoad(load),subtotal:itemLoad(load,n),
      recipe,offers,method:'沿用',batches:0,extra:0};
    count+=n;needed+=need;
    // Regular currency is preferred over premium currency. Don't guess tier prices.
    const available=offers.filter(o=>!o.stop);
    const regular=available.filter(o=>o.method==='普通货币购买');
    const choices=regular.length?regular:available;
    if(need && recipe && (!buy || choices.length!==1)){
      row.method='材料合成';
      row.batches=Math.ceil(need/recipe.output);
      row.extra=row.batches*recipe.output-need;
      for(const m of recipe.materials){
        const part=materials.get(m.id)??{...m,raw:0};
        part.raw+=m.raw*row.batches;
        materials.set(m.id,part);
      }
    }else if(need && choices.length===1){
      const offer=choices[0];
      row.method=offer.method;
      row.batches=Math.ceil(need/offer.pack);
      row.extra=row.batches*offer.pack-need;
      row.currency=offer.currency;
      row.cost=row.batches*offer.price;
      currencies.set(row.currency,(currencies.get(row.currency)??0)+row.cost);
    }else if(need && detail?.transplant){
      row.method='种植移栽';
      transplants+=need;
    }else if(need){
      row.method='待核实';
      row.reason=choices.length?'存在多档价格':offers.length?'仅查到限时记录':'未查到配方或成品价';
      unresolved+=need;
    }
    items.push(row);
  }
  return {strategy:buy?'购买优先':'合成优先',note:costNote,count,needed,unresolved,transplants,...summarizeCounts(byId,catalog),
    currencies:Object.fromEntries(currencies),
    materials:[...materials.values()].map(m=>({...m,quantity:amount(m)})).sort((a,b)=>b.quantity-a.quantity),
    items:items.sort((a,b)=>(b.subtotal??-1)-(a.subtotal??-1))};
}
export function planText(row){
  if(row.reason) return row.reason;
  if(!row.need) return '沿用';
  if(row.method==='种植移栽') return '另备 '+row.need+' 棵';
  const extra=row.extra?'，余 '+row.extra+' 件':'';
  return (row.currency?row.cost+' '+row.currency:row.batches+' 批 × '+row.recipe.output+' 件')+extra;
}
export function reportText(report){
  return [report.count+' 件 / '+report.items.length+' 款 · '+loadText(report),
    report.strategy+' · 需取得 '+report.needed+' 件 · 移栽 '+report.transplants+' 棵 · 待核实 '+report.unresolved+' 件',report.note,
    Object.keys(report.currencies).length?'成品购买':'无已知成品费用',...Object.entries(report.currencies).map(([k,v])=>k+' '+v),
    report.materials.length?'材料合计':'无已知材料需求',...report.materials.map(m=>m.name+' '+m.quantity+' '+m.unit),
    '物品明细（按负载小计排序）',...report.items.map(r=>
      [r.id,r.name,r.count+' 件','首件 '+(r.load??'?'),'后续每件 '+(r.repeatLoad??'?'),'小计 '+(r.subtotal??'?'),'需 '+r.need+' 件',r.method,planText(r)].join('  '))
    ].join('\n');
}
