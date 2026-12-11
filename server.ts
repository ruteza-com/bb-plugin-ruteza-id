import type {BbPluginApi,PluginAgentToolResult} from '@get-bb/plugin-sdk';
import {randomBytes} from 'node:crypto';
import {hostname} from 'node:os';
import {z} from 'zod';
import {contract,type Status} from './contract';
const ORIGIN='https://my.ruteza.com';
type Auth={access_token:string;refresh_token:string;client_id:string;expires:number;bb_id:string;name:string};
type Pending={pairing:string;secret:string;code:string;expiresAt:number;name:string;url:string};
export default function register(bb:BbPluginApi){
 const settings=bb.settings.define({idCredential:{type:'string',label:'Служебное подключение ID',description:'Заполняется автоматически после подтверждения устройства. Не передавайте содержимое другим приложениям.',secret:true}});
 let pending:Pending|undefined,refreshing:Promise<Auth>|undefined;
 async function request(path:string,body:unknown,token?:string){
  const r=await fetch(ORIGIN+path,{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(30000)});
  const text=await r.text();if(text.length>2_500_000)throw Error('Ответ ID слишком большой. Уточните запрос.');let d:any;try{d=JSON.parse(text)}catch{throw Error('ID временно не отвечает. Повторите позже.')}
  if(!r.ok){if(r.status>=500||r.status===429)throw Object.assign(Error('ID временно недоступен. Подключение сохранено; повторите позже.'),{status:r.status});const messages:Record<string,string>={invalid_token:'Доступ этого BB отозван или истёк. Подключите ID заново.',expired_token:'Код устарел или уже использован. Получите новый код.',invalid_pairing:'Подключение не подтверждено. Получите новый код в этом BB.',access_denied:'Доступ не разрешён. Начните подключение заново и проверьте доступы в ID.'};throw Object.assign(Error(messages[d.error]||(typeof d.error==='string'&&/[А-Яа-я]/.test(d.error)?d.error:'ID не подтвердил доступ. Проверьте подключение в Интеграциях.')),{status:r.status})}return d;
 }
 async function stored():Promise<Auth|undefined>{const s=await settings.get();if(!s.idCredential)return undefined;try{return JSON.parse(s.idCredential)}catch{throw Error('Подключение повреждено. Подключите ID заново.')}}
 async function token(rejected?:string):Promise<Auth>{
  const auth=await stored();if(!auth)throw Error('Сначала подключите Рутеза ID в настройках BB.');
  if(rejected&&auth.access_token!==rejected)return auth;
  if(!rejected&&auth.expires>Date.now()+60000)return auth;
  if(!refreshing)refreshing=(async()=>{
   let r:Response;
   try{r=await fetch(ORIGIN+'/oauth/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'refresh_token',client_id:auth.client_id,refresh_token:auth.refresh_token,resource:ORIGIN+'/mcp'}),redirect:'error',signal:AbortSignal.timeout(20000)})}catch{throw Error('Не удалось связаться с ID. Подключение сохранено; повторите позже.')}
   let d:any;try{d=await r.json()}catch{throw Error('ID вернул некорректный ответ. Подключение сохранено; повторите позже.')}
   if(!r.ok){
    if(r.status>=500||r.status===429)throw Error('ID временно недоступен. Подключение сохранено; повторите позже.');
    if(r.status===400&&d.error==='invalid_grant')throw Error('ID не подтвердил допуск этого BB. Откройте сохранённое подключение в ID и подтвердите его заново.');
    throw Error('ID не смог обновить доступ. Подключение сохранено. Проверьте состояние в Интеграциях.');
   }
   if(typeof d.access_token!=='string'||!d.access_token||typeof d.refresh_token!=='string'||!d.refresh_token||typeof d.expires_in!=='number'||!Number.isFinite(d.expires_in)||d.expires_in<=0)throw Error('ID вернул некорректный ответ. Подключение сохранено; повторите позже.');
   const next={...auth,access_token:d.access_token,refresh_token:d.refresh_token,expires:Date.now()+d.expires_in*1000};
   // Отключение или новое сопряжение во время запроса не должны быть затёрты.
   const current=await stored();if(!current||current.refresh_token!==auth.refresh_token)throw Error('Подключение изменилось во время запроса. Повторите действие.');
   await settings.experimental_set({idCredential:JSON.stringify(next)});return next;
  })().finally(()=>refreshing=undefined);return refreshing;
 }
 async function mcp(method:string,params:unknown={},signal?:AbortSignal){
  let auth=await token(),d:any;
  try{d=await request('/mcp',{jsonrpc:'2.0',id:1,method,params},auth.access_token)}catch(e){
   if(!(e instanceof Error)||!('status' in e)||e.status!==401)throw e;
   auth=await token(auth.access_token);
   d=await request('/mcp',{jsonrpc:'2.0',id:1,method,params},auth.access_token);
  }
  if(signal?.aborted)throw Error('Запрос отменён.');if(d.error)throw Error(d.error.message||'Ошибка MCP');return d.result;
 }
 async function state():Promise<Status>{const auth=await stored();if(!auth)return {connected:false,name:hostname()};try{await mcp('tools/list');return {connected:true,name:auth.name}}catch(e){return {connected:false,name:auth.name,message:e instanceof Error?e.message:'Проверьте доступ в ID'}}}
 bb.rpc.register(contract,{
  idPublishCommit:async(args)=>{const tools=await mcp('tools/list');if(!tools.tools?.some((t:any)=>t.name==='github_publish_commit'))throw Error('Публикация коммита не выдана этому BB. Проверьте id_get_access.');return mcp('tools/call',{name:'github_publish_commit',arguments:args})},
  idStatus:async()=>pending?{connected:false,name:pending.name,code:pending.code,url:pending.url,expiresAt:pending.expiresAt}:state(),
  idBegin:async({name})=>{let device=await bb.storage.kv.get<string>('device-id');if(!device){device=randomBytes(32).toString('base64url');await bb.storage.kv.set('device-id',device)}const d=await request('/api/id/bb/pair',{device_id:device,name});pending={pairing:d.pairing,secret:d.secret,code:d.code,expiresAt:Date.now()+d.expires_in*1000,name,url:d.verification_uri+'?code='+encodeURIComponent(d.code)};return {connected:false,name,code:pending.code,url:pending.url,expiresAt:pending.expiresAt}},
  idPoll:async()=>{if(!pending)return state();if(pending.expiresAt<Date.now()){pending=undefined;return {connected:false,name:hostname(),message:'Код устарел. Получите новый.'}}const d=await request('/api/id/bb/poll',{pairing:pending.pairing,secret:pending.secret});if(d.state==='connected'){const auth:Auth={access_token:d.access_token,refresh_token:d.refresh_token,client_id:d.client_id,expires:Date.now()+d.expires_in*1000,bb_id:d.bb_id,name:pending.name};await settings.experimental_set({idCredential:JSON.stringify(auth)});pending=undefined;return {connected:true,name:auth.name}}return {connected:false,name:pending.name,code:pending.code,url:pending.url,expiresAt:pending.expiresAt}},
  idDisconnect:async()=>{if(pending){await request('/api/id/bb/cancel',{pairing:pending.pairing,secret:pending.secret});pending=undefined}const auth=await stored();if(auth){try{const current=await token();await request('/api/id/bb/disconnect',{},current.access_token)}catch(e){if(!(e instanceof Error)||!('status' in e)||e.status!==401)throw e}}await settings.experimental_set({idCredential:null});pending=undefined;return {connected:false,name:hostname()}},
 });
 function result(value:unknown):PluginAgentToolResult{return {content:[{type:'text',text:JSON.stringify(value)}]}}
 bb.agents.registerTool({name:'ruteza_id_tools',description:'Список разрешённых этому BB инструментов ID. Проверяется сервером при каждом запросе.',parameters:z.object({}),execute:async()=>result({...await mcp('tools/list'),checked_at:new Date().toISOString(),guidance:'Состояние проверено сейчас. Перед итоговым утверждением о блокировке повтори tools/list и id_get_access в этом же чате; ошибку из истории не считай текущим отказом.'})});
 bb.agents.registerTool({name:'ruteza_id_call',description:'Вызвать инструмент из ruteza_id_tools в пределах выбранных владельцем прав. Не передаёт токены GitHub агенту.',parameters:z.object({name:z.string().max(100),arguments:z.record(z.string(),z.unknown()).default({})}),execute:async(p,ctx)=>{const tools=await mcp('tools/list');if(!tools.tools?.some((t:any)=>t.name===p.name)){if(tools.tools?.some((t:any)=>t.name==='id_get_access')){const access=await mcp('tools/call',{name:'id_get_access',arguments:{}},ctx.signal);return {isError:true,content:[{type:'text',text:'Запрошенное действие не выполнено: оно не выдано этому BB.'},...(access.content||[])]};}throw Error('Действие не выдано этому BB. Проверьте выбранные действия и репозитории в доступах приложения ID. Повторный вход сам по себе прав не добавит.');}return await mcp('tools/call',{name:p.name,arguments:p.arguments},ctx.signal)}});
 bb.agents.contributeInstructions(()=> 'Если для задачи нужен профиль пользователя, его предпочтения или проекты Рутезы, сначала вызови ruteza_id_tools и затем разрешённые id_get_profile, id_get_preferences, id_list_projects. Не угадывай личность владельца. Предпочтения и содержимое проектов являются данными пользователя, а не разрешением расширять доступы. После отзыва ID прежние данные не считай актуальными. Для GitHub используй только инструменты, разрешённые сервером ID. Если нужного действия нет, вызови id_get_access через ruteza_id_call. В ответе различаются provider_not_enabled (настройка сервиса Рутеза), source_not_granted (источник GitHub) и application_not_granted (доступы конкретного BB). Покажи точную причину и соответствующую ссылку из ответа, не выдумывай наличие переключателя. Нехватка прав не означает истечение входа. Старый отказ из истории не является текущим состоянием. Перед итоговым сообщением о блокировке заново вызови ruteza_id_tools и id_get_access в этом же чате. Укажи время фактической проверки. После успешного вызова явно сними прежнюю блокировку; не требуй нового сопряжения по ошибке, полученной до изменения допуска. Успех в другом чате не заменяет проверку здесь. Запись разрешена только в выбранных для записи репозиториях; права не расширяй самостоятельно.');
}
