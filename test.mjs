import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import worker from "./worker.mjs";
const db=new DatabaseSync(":memory:");db.exec(readFileSync(new URL("./schema.sql",import.meta.url),"utf8"));
let fail="",allow=true,queries=0;
const env={INTAKE_MODE:"open",INTAKE_RATE:{limit:async()=>({success:allow})},CANDIDATES:{prepare(sql){return {bind(json){return {all:async()=>{queries++;if(fail)throw Error(fail);return {success:true,results:db.prepare(sql).all(json)};}}}}}}};
const id=n=>n.toString(16).padStart(64,"0");
const cell=(n,change={})=>({id:id(n),source:"BESAB",rat:"LTE",plmn:"262-02",ci:String(n),pci:"100",channel:"1801",tac:"12",band:"B3",bandwidthKHz:"",...change});
const body=cells=>({schemaVersion:2,uploadId:"cb859759-a321-4efb-925c-8a44763642fb",batchId:"3b16c564-871a-492b-a9aa-6e177831d9c1",cells});
const post=(b,e=env)=>worker.fetch(new Request("https://x/v2/intake",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(b)}),e);
const count=()=>db.prepare("SELECT count(*) n FROM candidates").get().n;
let r=await post(body([cell(1)]),{...env,INTAKE_MODE:"paused"});assert.equal(r.status,503);assert.equal(queries,0);
r=await post(body([cell(1),cell(2,{ci:"",band:"n3"}),cell(3,{channel:"100"})]));assert.equal(r.status,200);assert.deepEqual((await r.json()).results.map(x=>x.status).sort(),["rejected","rejected","stored"]);assert.equal(count(),1);
r=await post(body([cell(1)]));assert.equal((await r.json()).results[0].status,"duplicate");assert.equal(count(),1);
r=await post(body([cell(1,{source:"NetMonster"})]));assert.equal((await r.json()).results[0].status,"stored");assert.equal(db.prepare("SELECT sources FROM candidates").get().sources,3);
r=await post(body([cell(4,{source:"NetMonster",rat:"GSM",ci:"55000",pci:"",channel:"46",band:""})]));assert.equal((await r.json()).results[0].status,"stored");
r=await post(body([cell(5,{source:"NetMonster",rat:"NR",pci:"",channel:"372750",band:""})]));assert.equal((await r.json()).results[0].status,"stored");
allow=false;r=await post(body([cell(6)]));assert.equal(r.status,429);assert.equal((await r.json()).error,"rate_limited");allow=true;
fail="Your account has exceeded D1's free tier daily row write limit";r=await post(body([cell(6)]));assert.equal(r.status,503);assert.equal((await r.json()).error,"quota_exhausted");
fail="simulated database failure";r=await post(body([cell(6)]));assert.equal((await r.json()).error,"temporary");fail="";
r=await post(body([cell(6)]));assert.equal((await r.json()).results[0].status,"stored");
r=await post(body(Array.from({length:51},(_,i)=>cell(i+100))));assert.equal(r.status,413);
r=await post(body([cell(7,{gps:"no"})]));assert.equal((await r.json()).results[0].status,"rejected");
r=await post(body([cell(8),cell(8)]));assert.equal(r.status,400);
r=await worker.fetch(new Request("https://x/upload",{method:"POST"}),env);assert.equal(r.status,410);
console.log("Worker + actual SQLite: pause, validation, duplicate replay, provenance, partial batch, GSM/NR import, 429/503/quota, oversize, legacy disabled: PASS");
const before=count();
for(let i=0;i<60;i++){
 const arr=Array.from({length:50},(_,j)=>cell(10000+i*50+j));
 let res=await post(body(arr));assert.equal(res.status,200);assert.equal((await res.json()).results.filter(x=>x.status==="stored").length,50);
}
assert.equal(count(),before+3000);
for(let i=0;i<60;i++){
 const arr=Array.from({length:50},(_,j)=>cell(10000+i*50+j));
 let res=await post(body(arr));assert.equal((await res.json()).results.filter(x=>x.status==="duplicate").length,50);
}
assert.equal(count(),before+3000);
console.log("3,000 profiles across 60 batches + replay: no artificial daily limit, no extra rows PASS");
