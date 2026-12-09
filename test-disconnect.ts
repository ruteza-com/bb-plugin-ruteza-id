import assert from 'node:assert/strict';
import register from './server';
const original=globalThis.fetch;
try {
 for(const status of [200,401,503]){
  let value:string|null=JSON.stringify({access_token:'test',refresh_token:'test',client_id:'test',bb_id:'test',name:'test',expires:Date.now()+3600000});let rpc:any;
  const bb:any={settings:{define:()=>({get:async()=>({idCredential:value}),experimental_set:async(d:any)=>{value=d.idCredential}})},rpc:{register:(_:any,handlers:any)=>{rpc=handlers}},agents:{registerTool:()=>{},contributeInstructions:()=>{}}};
  globalThis.fetch=async()=>new Response(JSON.stringify(status===401?{error:'invalid_token'}:{}),{status});
  register(bb);
  if(status===503){await assert.rejects(()=>rpc.idDisconnect({confirm:true}));assert.notEqual(value,null,'network/server errors must preserve local recovery state')}
  else{assert.equal((await rpc.idDisconnect({confirm:true})).connected,false);assert.equal(value,null,'successful or already revoked access must clear local credential')}
 }
 for(const cancelStatus of [200,503]){
  let rpc:any;const calls:string[]=[];
  const bb:any={settings:{define:()=>({get:async()=>({}),experimental_set:async()=>{}})},storage:{kv:{get:async()=> 'd'.repeat(40)}},rpc:{register:(_:any,h:any)=>{rpc=h}},agents:{registerTool:()=>{},contributeInstructions:()=>{}}};
  globalThis.fetch=async(url)=>{const path=String(url);calls.push(path);return new Response(JSON.stringify(path.endsWith('/pair')?{pairing:'test-pair',secret:'test-secret',code:'TEST-CODE',expires_in:300,verification_uri:'https://example.test'}:{}),{status:path.endsWith('/cancel')?cancelStatus:200})};
  register(bb);await rpc.idBegin({name:'Test'});
  if(cancelStatus===503){await assert.rejects(()=>rpc.idDisconnect({confirm:true}));assert.equal((await rpc.idStatus({})).code,'TEST-CODE')}
  else{await rpc.idDisconnect({confirm:true});assert.equal((await rpc.idStatus({})).code,undefined)}
  assert.ok(calls.some(p=>p.endsWith('/api/id/bb/cancel')));
 }
 console.log('BB disconnect: success, already revoked, and server failure — passed');
} finally {globalThis.fetch=original}
