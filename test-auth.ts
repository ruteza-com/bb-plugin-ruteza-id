import assert from 'node:assert/strict';
import register from './server';
const original=globalThis.fetch;
const initial=(expires=0)=>JSON.stringify({access_token:'old',refresh_token:'refresh-old',client_id:'client',expires,bb_id:'bb',name:'Тест'});
function setup(value=initial()){
 let credential:string|null=value,rpc:any;
 register({settings:{define:()=>({get:async()=>({idCredential:credential}),experimental_set:async(d:any)=>{credential=d.idCredential}})},rpc:{register:(_:any,h:any)=>{rpc=h}},agents:{registerTool:()=>{},contributeInstructions:()=>{}}} as any);
 return {status:()=>rpc.idStatus({}),value:()=>credential};
}
try{
 for(const failure of [503,429,400,'network','malformed']){
  const h=setup();globalThis.fetch=async()=>{if(failure==='network')throw Error('offline');return new Response(JSON.stringify(failure==='malformed'?{access_token:'partial'}:{error:'invalid_grant'}),{status:typeof failure==='number'?failure:200})};
  const status=await h.status();assert.equal(status.connected,false);assert.equal(h.value(),initial());
  if(failure!==400)assert.doesNotMatch(status.message,/заново|отозван|истёк/);
 }
 {
  const h=setup();let refreshes=0;
  globalThis.fetch=async(url)=>{if(String(url).endsWith('/oauth/token')){refreshes++;await new Promise(r=>setTimeout(r,10));return Response.json({access_token:'new',refresh_token:'refresh-new',expires_in:3600})}return Response.json({result:{tools:[]}})};
  const statuses=await Promise.all([h.status(),h.status(),h.status()]);assert.ok(statuses.every(s=>s.connected));assert.equal(refreshes,1);
 }
 {
  const h=setup(initial(Date.now()+3600000));let refreshes=0,attempts=0;
  globalThis.fetch=async(url,options)=>{if(String(url).endsWith('/oauth/token')){refreshes++;return Response.json({access_token:'new',refresh_token:'new-refresh',expires_in:3600})}attempts++;return (options?.headers as any).Authorization==='Bearer old'?Response.json({error:'invalid_token'},{status:401}):Response.json({result:{tools:[]}})};
  assert.equal((await h.status()).connected,true);assert.equal(refreshes,1);assert.equal(attempts,2);
 }
 console.log('Обновление авторизации: временные ошибки, неверный ответ, параллельные запросы и повтор после 401 — пройдено');
}finally{globalThis.fetch=original}
