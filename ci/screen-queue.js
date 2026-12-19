const {intervalStats}=require('./cheerpj-paired-experiment');
const fs=require('node:fs');
exports.screen=async(page,out)=>{
 const report=[];
 const names=['__LWJGL_DEPTH_STATE_CACHE__','__LWJGL_CAMPAIGN_PACING__','__LWJGL_VERTEX_ARRAY_CACHE__','__sceneFlush','__stream'];
 const flags=await page.evaluate(keys=>keys.map(key=>[key, Object.hasOwn(window,key),window[key]]),names);
 const snapshot=reset=>{
   if(reset) window.__lwjglResetPresentationTimingWindow();
   const s=window.__lwjglVertexBatchStats;
   return {now:performance.now(),swap:window.__lwjglPresentationStats.swapCount,vertices:s.drawVertices,draws:s.draws,...window.__queueCounters,
    hits:window.__lwjglDepthStateStats.hits,reads:window.__lwjglDepthStateStats.driverReads,
    data:reset?null:window.__lwjglSnapshotPresentationIntervals().intervalsMs};
 };
 const wait=(start,count)=>page.waitForFunction(goal=>window.__lwjglPresentationStats.swapCount>=goal,start+count,{timeout:90000,polling:100});
 try{
  for(const id of 'ABCDEFGHHGFEDCBA'){
   const warm=await page.evaluate(id=>{
    window.__LWJGL_DEPTH_STATE_CACHE__=!'AG'.includes(id);
    window.__LWJGL_CAMPAIGN_PACING__='CFH'.includes(id)?'queue':'none';
    window.__LWJGL_VERTEX_ARRAY_CACHE__='EFGH'.includes(id);
    window.__sceneFlush='DFH'.includes(id);
    window.__stream='EGH'.includes(id);
    window.__lwjglInvalidateExtendedAttribState();
    window.__lwjglInvalidateVertexArrayState();
    return window.__lwjglPresentationStats.swapCount;
   },id);
   await wait(warm,16);
   const before=await page.evaluate(snapshot,true);
   await wait(before.swap,121);
   const after=await page.evaluate(snapshot,false);
   const data=after.data;
   delete before.data;delete after.data;
   const row={id,...intervalStats(data),delta:Object.fromEntries(Object.keys(before).map(key=>[key,after[key]-before[key]]))};
   console.log('[queue]',JSON.stringify(row)); report.push({...row,data});
   fs.writeFileSync(out+'/screen.json',JSON.stringify(report));
  }
 }finally{
   await page.evaluate(flags=>{for(const [k,set,v] of flags){if(set)window[k]=v;else delete window[k];}window.__lwjglInvalidateExtendedAttribState();window.__lwjglInvalidateVertexArrayState()},flags);
 }
};
