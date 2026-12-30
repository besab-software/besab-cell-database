const MAX_BODY=65536, MAX_BATCH=50;
const decoder=new TextDecoder("utf-8",{fatal:true,ignoreBOM:false});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const lteRanges=[[1,0,599],[2,600,1199],[3,1200,1949],[4,1950,2399],[5,2400,2649],[7,2750,3449],[8,3450,3799],[20,6150,6449],[28,9210,9659],[32,9920,10359],[38,37750,38249],[40,38650,39649],[41,39650,41589]];
const nrRanges=[[1,422000,434000],[3,361000,376000],[7,524000,538000],[8,185000,192000],[20,158200,164200],[28,151600,160600],[78,620000,653333]];
const keys=["id","source","rat","plmn","ci","pci","channel","tac","band","bandwidthKHz"];
function reply(status,data,retry){
 const headers={"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"};
 if(retry!==undefined)headers["Retry-After"]=String(retry);
 return new Response(JSON.stringify(data),{status,headers});
}
function err(status,error,retry){return reply(status,{error},retry);}
async function json(req){
 if(!req.body)throw Error("bad_body");const reader=req.body.getReader(), chunks=[];let total=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>MAX_BODY){await reader.cancel();throw Error("too_large");}chunks.push(value);}}
 finally{reader.releaseLock();}
 const bytes=new Uint8Array(total);let at=0;for(const c of chunks){bytes.set(c,at);at+=c.length;}
 return JSON.parse(decoder.decode(bytes));
}
function numeric(s,max,required=true){return (!required&&s==="")||(typeof s==="string"&&/^(0|[1-9][0-9]{0,11})$/.test(s)&&Number(s)<=max);}
function cell(c){
 if(!c||typeof c!=="object"||Array.isArray(c)||Object.keys(c).some(k=>!keys.includes(k)))throw Error("unexpected_fields");
 if(!["BESAB","NetMonster"].includes(c.source)||!["LTE","NR","GSM"].includes(c.rat)||!/^262-[0-9]{2,3}$/.test(c.plmn))throw Error("unsupported_profile");
 const live=c.source==="BESAB",l=c.rat==="LTE",n=c.rat==="NR";
 if(live&&!l&&!n)throw Error("unsupported_live_rat");
 const pci=c.pci??"", channel=c.channel??"", tac=c.tac??"", band=c.band??"", bw=c.bandwidthKHz??"";
 if(!numeric(c.ci,l?268435455:n?68719476735:65535)||!numeric(pci,l?503:n?1007:63,live)||
    !numeric(channel,l?262143:n?3279165:1023,live)||!numeric(tac,n?16777215:65535,live))throw Error("invalid_radio_values");
 if(typeof band!=="string"||(band===""?live:!(l?/^B[1-9][0-9]{0,3}$/:n?/^n[1-9][0-9]{0,3}$/:/^G[1-9][0-9]{0,3}$/).test(band)))throw Error("invalid_band");
 if(typeof bw!=="string"||!(bw===""||(l&&["1400","3000","5000","10000","15000","20000"].includes(bw))))throw Error("invalid_bandwidth");
 if(band&&channel){const range=(l?lteRanges:n?nrRanges:[]).find(x=>x[0]===Number(band.slice(1)));if(range&&(Number(channel)<range[1]||Number(channel)>range[2]))throw Error("band_channel_conflict");}
 const profile={rat:c.rat,plmn:c.plmn,ci:c.ci,pci,channel,tac,band,bandwidthKHz:bw};
 return {key:Object.values(profile).join("/"),profile,source:c.source==="BESAB"?1:2};
}
const SQL=`INSERT INTO candidates(profile_key,profile_json,sources)
 SELECT json_extract(value,'$.key'),json_extract(value,'$.profile'),json_extract(value,'$.source') FROM json_each(?) WHERE 1
 ON CONFLICT(profile_key) DO UPDATE SET sources=(candidates.sources | excluded.sources)
 WHERE (candidates.sources & excluded.sources) != excluded.sources
 RETURNING profile_key`;
function quota(e){return /(?:daily.*(?:row|read|writ).*limit|(?:row|read|writ).*limit.*daily)/i.test(String(e?.message??e));}
function resetSeconds(){return Math.ceil((86400000-Date.now()%86400000)/1000);}
export default {
 async fetch(req,env){
  const path=new URL(req.url).pathname;
  if(path==="/"&&req.method==="GET")return reply(200,{service:"BESAB cells",mode:"private-candidate-test",schemaVersion:2,configured:!!env.CANDIDATES&&!!env.INTAKE_RATE,intake:env.INTAKE_MODE==="open"?"open":"paused",publication:"disabled"});
  // Retire the v1 GitHub-write route. Never publish from this worker.
  if(path==="/upload")return err(410,"legacy_upload_disabled");
  if(path!=="/v2/intake")return err(404,"not_found");
  if(req.method!=="POST")return err(405,"method_not_allowed");
  if(env.INTAKE_MODE!=="open")return err(503,"paused",3600);
  if(!env.CANDIDATES||!env.INTAKE_RATE)return err(503,"not_configured",3600);
  if(!/^application\/json(?:\s*;|$)/i.test(req.headers.get("Content-Type")||""))return err(415,"json_required");
  if(Number(req.headers.get("Content-Length"))>MAX_BODY)return err(413,"too_large");
  let body;try{body=await json(req);}catch(e){return String(e.message)==="too_large"?err(413,"too_large"):err(400,"invalid_json");}
  if(!body||Object.keys(body).some(k=>!["schemaVersion","uploadId","batchId","cells"].includes(k))||body.schemaVersion!==2||typeof body.uploadId!=="string"||!uuid.test(body.uploadId)||typeof body.batchId!=="string"||!uuid.test(body.batchId)||!Array.isArray(body.cells)||body.cells.length<1)return err(400,"invalid_batch");
  if(body.cells.length>MAX_BATCH)return err(413,"too_large");
  try{const r=await env.INTAKE_RATE.limit({key:body.uploadId});if(!r.success)return err(429,"rate_limited",60);}
  catch{return err(503,"temporary",60);}
  const seen=new Set(),results=[],valid=[];
  for(const item of body.cells){
   if(!item||typeof item.id!=="string"||!/^[a-f0-9]{64}$/.test(item.id)||seen.has(item.id))return err(400,"invalid_batch_ids");
   seen.add(item.id);
   try{const c=cell(item);valid.push({...c,id:item.id});}catch(e){results.push({id:item.id,status:"rejected",reason:e.message});}
  }
  if(valid.length)try{
   // One transactional statement, no pre-read, no generic IGNORE; any real DB error aborts.
   const r=await env.CANDIDATES.prepare(SQL).bind(JSON.stringify(valid)).all();
   if(r.success!==true||!Array.isArray(r.results))throw Error("unconfirmed_write");
   const inserted=new Set(r.results.map(x=>x.profile_key));
   for(const v of valid){const fresh=inserted.delete(v.key);results.push({id:v.id,status:fresh?"stored":"duplicate"});}
  }catch(e){if(quota(e))return err(503,"quota_exhausted",resetSeconds());return err(503,"temporary",60);}
  return reply(200,{schemaVersion:2,batchId:body.batchId,results});
 }
};
