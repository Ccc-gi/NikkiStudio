const prepared=new Map();

export function prepareItem(id){
  const key=String(id);
  if(!prepared.has(key)){
    const pending=fetch('/api/item/'+encodeURIComponent(key)+'?prepare=1',{cache:'no-store'}).then(async response=>{
      const result=await response.json();
      if(!response.ok||result.error)throw Error(result.error??'物品资源准备失败');
      if(result.errors?.length)throw Error('物品模型转换失败：'+result.errors.join('、'));
      if(!result.mapping?.[key]?.path)throw Error('此物品暂未解析到可用模型');
      return result;
    });
    prepared.set(key,pending);
    pending.catch(()=>{if(prepared.get(key)===pending)prepared.delete(key);});
  }
  return prepared.get(key);
}

export function clearPreparedItems(){prepared.clear();}
