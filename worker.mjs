const API = "https://api.github.com/repos/besab-software/besab-cell-database/contents/cells.json";
const MAX_BODY = 64 * 1024, MAX_SNAPSHOT = 750 * 1024, MAX_CELLS = 50000;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false });
function response(status, data) {
  return new Response(JSON.stringify(data), {status, headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});
}
async function authorized(request, secret) {
  if (typeof secret !== "string" || secret.length < 32) return false;
  const header = request.headers.get("Authorization") || "";
  if (!header.startsWith("Bearer ") || header.length > 512) return false;
  const [a,b] = await Promise.all([header.slice(7),secret].map(x => crypto.subtle.digest("SHA-256",encoder.encode(x))));
  const aa = new Uint8Array(a), bb = new Uint8Array(b);
  let diff = 0; for(let i=0;i<aa.length;i++) diff |= aa[i]^bb[i]; return diff === 0;
}
async function readJson(request) {
  if (!request.body) throw Error("body");
  const reader = request.body.getReader(), chunks = []; let size=0;
  try {
    while (true) {const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>MAX_BODY){await reader.cancel();throw Error("size");}chunks.push(value);}
  } finally { reader.releaseLock(); }
  const bytes=new Uint8Array(size);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length;}
  return JSON.parse(decoder.decode(bytes));
}
function number(v,max) {
  return typeof v==="string" && /^(0|[1-9][0-9]*)$/.test(v) && v.length<=12 && Number(v)<=max;
}
function cell(c) {
  if(!c||typeof c!=="object"||Array.isArray(c)) throw Error("cell");
  const keys=["rat","plmn","ci","pci","channel","tac","band","bandwidthKHz"];
  if(Object.keys(c).some(k=>!keys.includes(k))) throw Error("unexpected field");
  const l=c.rat==="LTE", bw=c.bandwidthKHz??"";
  if(!(l||c.rat==="NR") || typeof c.plmn!=="string" || !/^262-[0-9]{2,3}$/.test(c.plmn) ||
    !number(c.ci,l?268435455:68719476735) || !number(c.pci,l?503:1007) ||
    !number(c.channel,l?262143:3279165) || !number(c.tac,l?65535:16777215) ||
    typeof c.band!=="string" || !(l?/^B[1-9][0-9]{0,3}$/:/^n[1-9][0-9]{0,3}$/).test(c.band) ||
    !(bw==="" || (l && ["1400","3000","5000","10000","15000","20000"].includes(bw)))) throw Error("invalid cell");
  return {rat:c.rat,plmn:c.plmn,ci:c.ci,pci:c.pci,channel:c.channel,tac:c.tac,band:c.band,...(bw?{bandwidthKHz:bw}:{})};
}
function key(c) { return [c.rat,c.plmn,c.ci,c.pci,c.channel,c.tac,c.band,c.bandwidthKHz||""].join("/"); }
function decode64(s) {return decoder.decode(Uint8Array.from(atob(s.replace(/\s/g,"")),c=>c.charCodeAt(0)));}
function encode64(s) {const bytes=encoder.encode(s);let raw=""; for(let i=0;i<bytes.length;i+=8192)raw+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(raw);}
function checkSnapshot(doc) {
  if(!doc||doc.schemaVersion!==1||!Number.isSafeInteger(doc.databaseVersion)||doc.databaseVersion<1||!Array.isArray(doc.cells)||doc.cells.length>MAX_CELLS)throw Error("snapshot");
  const map=new Map();for(const raw of doc.cells){const c=cell(raw),k=key(c);if(map.has(k))throw Error("duplicate snapshot");map.set(k,c);}
  return map;
}
function headers(token) {return {"Authorization":"Bearer "+token,"Accept":"application/vnd.github+json","X-GitHub-Api-Version":"2022-11-28","User-Agent":"BESAB-cell-database","Content-Type":"application/json"};}
async function merge(cells, token) {
  for(let turn=0;turn<3;turn++){
    const get=await fetch(API+"?ref=main",{headers:headers(token),redirect:"error"});
    if(!get.ok)return response(503,{error:"repository_read_failed",githubStatus:get.status});
    const file=await get.json();
    if(file.type!=="file"||typeof file.content!=="string"||file.encoding!=="base64"||typeof file.sha!=="string"||file.size>MAX_SNAPSHOT)return response(503,{error:"repository_format"});
    const doc=JSON.parse(decode64(file.content)),map=checkSnapshot(doc);
    let added=0;for(const c of cells){const k=key(c);if(!map.has(k)){map.set(k,c);added++;}}
    if(!added)return response(200,{ok:true,added:0,total:map.size,databaseVersion:doc.databaseVersion});
    if(map.size>MAX_CELLS||doc.databaseVersion>=Number.MAX_SAFE_INTEGER)return response(507,{error:"snapshot_limit"});
    const next={schemaVersion:1,databaseVersion:doc.databaseVersion+1,source:"BESAB",cells:[...map.values()]};
    const json=JSON.stringify(next,null,2)+"\n";
    if(encoder.encode(json).length>MAX_SNAPSHOT)return response(507,{error:"snapshot_limit"});
    const put=await fetch(API,{method:"PUT",headers:headers(token),redirect:"error",body:JSON.stringify({message:"BESAB: add "+added+" cell profiles",content:encode64(json),sha:file.sha,branch:"main"})});
    if(put.ok)return response(200,{ok:true,added,total:map.size,databaseVersion:next.databaseVersion});
    if(put.status!==409&&put.status!==422)return response(503,{error:"repository_write_failed",githubStatus:put.status});
  }
  return response(409,{error:"retry_later"});
}
export default {
  async fetch(request,env) {
    const path=new URL(request.url).pathname;
    if(path==="/"&&request.method==="GET")return response(200,{service:"BESAB cells",mode:"owner-test",configured:!!env.GITHUB_TOKEN&&typeof env.UPLOAD_SECRET==="string"&&env.UPLOAD_SECRET.length>=32});
    if(path!=="/upload")return response(404,{error:"not_found"});
    if(request.method!=="POST")return response(405,{error:"method_not_allowed"});
    if(!env.GITHUB_TOKEN||typeof env.UPLOAD_SECRET!=="string"||env.UPLOAD_SECRET.length<32)return response(503,{error:"not_configured"});
    if(!await authorized(request,env.UPLOAD_SECRET))return response(401,{error:"unauthorized"});
    if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get("Content-Type")||""))return response(415,{error:"json_required"});
    let cells;
    try {
      const body=await readJson(request);
      if(!body||Object.keys(body).some(k=>k!=="schemaVersion"&&k!=="cells")||body.schemaVersion!==1||!Array.isArray(body.cells)||body.cells.length<1||body.cells.length>100)throw Error("body");
      cells=body.cells.map(cell);
    } catch {return response(400,{error:"invalid_cells"});}
    try{return await merge(cells,env.GITHUB_TOKEN);}
    catch{return response(503,{error:"upload_unavailable"});}
  }
};
