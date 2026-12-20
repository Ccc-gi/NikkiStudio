import {identity,materialList} from './item_info.js';
import {estimate,loadSummary,loadText,describeItem,planText,reportText} from './furniture_economy.js';

const fmt=value=>typeof value==='number'?value.toLocaleString('zh-CN'):value;
export function installEconomy(getDocument,getCatalog,reloadEconomy){
  const button=document.getElementById('sceneCost');
  const dialog=document.getElementById('costDialog');
  const get=id=>dialog.querySelector('#'+id);
  const tabs=[...dialog.querySelectorAll('[data-cost]')];
  const retry=get('costRetry');
  const hasData=()=>Object.values(getCatalog()).some(item=>item.economy);
  let tab='items',report;
  function render(){
    const search=get('costSearch').value.trim().toLowerCase();
    const matches=r=>(r.name+' '+r.id+' '+(r.method??'')+' '+(r.currency??'')).toLowerCase().includes(search);
    const purchases=report.items.filter(r=>r.currency);
    const pending=report.items.filter(r=>r.reason||r.load==null);
    const trees=report.items.filter(r=>r.method==='种植移栽');
    const groups={items:report.items,materials:report.materials,purchases,pending,trees};
    const labels={items:'物品',materials:'材料',purchases:'成品购买',pending:'待核实',trees:'移栽'};
    for(const t of tabs){
      const key=t.dataset.cost;
      t.hidden=key==='trees'&&!groups.trees.length;
      t.textContent=labels[key]+' '+groups[key].length;
      t.setAttribute('aria-pressed',String(key===tab));
    }
    const body=get('costBody');
    body.replaceChildren();
    function add(host,cells,tag='td'){
      const tr=document.createElement('tr');
      for(const content of cells){
        const cell=document.createElement(tag);
        if(content instanceof Node) cell.append(content);
        else cell.textContent=fmt(content??'待核实');
        tr.append(cell);
      }
      host.append(tr);
      return tr;
    }
    const head=get('costHead');
    head.replaceChildren();
    add(head,tab==='materials'?['材料','所需数量','单位']:['物品','件数','首件 / 后续每件','负载小计','预计获取方式','用量或费用'],'th');
    for(const row of groups[tab].filter(matches)){
      const head=identity({...row,previewIcon:row.previewIcon??getCatalog()[row.id]?.previewIcon});
      if(tab==='materials') add(body,[head,row.quantity,row.unit]);
      else {
        const rates=row.load==null?null:fmt(row.load)+' / '+fmt(row.repeatLoad);
        const plan=document.createElement('div');
        plan.textContent=planText(row);
        if(row.method==='材料合成') plan.append(materialList(row.recipe,row.batches));
        const tr=add(body,[head,row.count,rates,row.subtotal,row.method,plan]);
        tr.title='ID '+row.id+'\n'+describeItem(getCatalog()[row.id]?.economy);
        if(row.method==='特殊币购买') tr.className='special-purchase';
      }
    }
    get('costEmpty').hidden=Boolean(body.children.length);
    get('costEmpty').textContent=search?'没有匹配项':'本方案没有相关项目';
    get('costScroll').scrollTop=0;
  }
  function calculate(){
    report=estimate(getDocument().rows,getCatalog(),{buy:get('costStrategy').value==='buy'});
    get('costTotal').textContent=loadText(report);
    get('costCount').textContent=report.items.length+' 款 / '+report.count+' 件';
    const sums=Object.entries(report.currencies).map(([name,n])=>name+' '+fmt(n));
    if(report.transplants) sums.push('移栽 '+report.transplants+' 棵');
    if(tab==='trees'&&!report.transplants) tab='items';
    get('costCurrencies').textContent=sums.join('　')||'无已知成品费用';
    const available=hasData();
    retry.hidden=available;
    get('costExport').disabled=!available;
    get('costNote').textContent=available
      ? (report.unresolved?report.unresolved+' 件获取方式或价格待核实，未计费用。':'')+report.note
      : '未取得物品成本数据。请确认新版编辑器服务已就绪，再点“重新加载数据”。';
    render();
  }
  for(const t of tabs) t.onclick=()=>{tab=t.dataset.cost;get('costSearch').value='';render();};
  get('costSearch').oninput=render;
  get('costStrategy').onchange=calculate;
  get('costClose').onclick=()=>dialog.close();
  dialog.addEventListener('keydown',event=>event.stopPropagation());
  get('costExport').onclick=()=>{
    const url=URL.createObjectURL(new Blob([reportText(report)],{type:'text/plain;charset=utf-8'}));
    const a=document.createElement('a');a.href=url;
    a.download=getDocument().name.replace(/\.json$/i,'')+'-'+report.strategy+'-负载与材料.txt';
    a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  };
  retry.onclick=async()=>{
    if(retry.disabled) return;
    retry.disabled=true;
    get('costNote').textContent='正在重新读取负载和配方…';
    try{await reloadEconomy();}
    catch(error){console.warn('物品成本数据加载失败',error);}
    finally{retry.disabled=false;refresh();}
  };
  button.onclick=()=>{
    get('costSearch').value='';calculate();dialog.showModal();
    if(!retry.hidden) retry.click();
  };
  function refresh(){
    const doc=getDocument();
    button.disabled=!doc;
    button.textContent=doc?loadText(loadSummary(doc.rows,getCatalog()))+' · 用料':'负载与用料';
    if(dialog.open && doc) calculate();
  }
  return refresh;
}
