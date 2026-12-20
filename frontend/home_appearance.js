// Keep each installed appearance separate and commit only the latest selection.
export function createAppearanceSwitcher({load,apply,quality,status}){
  const cache=new Map();
  let revision=0,current=null;
  return {
    async select(id){
      const request=++revision;
      status.textContent='正在加载公共场景皮肤…';
      status.dataset.state='loading';
      try{
        if(!cache.has(id)){
          const pending=Promise.resolve().then(()=>load(id));
          cache.set(id,pending);
          pending.catch(()=>{if(cache.get(id)===pending)cache.delete(id);});
        }
        const next=await cache.get(id);
        await next.setTextureQuality(quality());
        if(request!==revision)return false;
        apply(next,current);
        current=next;
        status.textContent=`已显示配置 ${id}`;
        status.dataset.state='ready';
        return true;
      }catch(error){
        if(request===revision){
          status.textContent='公共场景皮肤加载失败：'+error.message;
          status.dataset.state='failed';
        }
        throw error;
      }
    },
    setTextureQuality(next){return current?.setTextureQuality(next)??Promise.resolve();}
  };
}
