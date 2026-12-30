// On the server the time record is kept in one document per month (timelog_2026_12). timelog_index
// lists each month's revision, so a device downloads only the months that changed. Devices keep one list.
// 'timelog' itself stays as an empty list; versions that do not know the months may add records there,
// and the next save moves them into their month.
import {normalizeLogs,stableId} from './record-ids.mjs';
import {nextDocument,unpackValue} from './cloud-document.mjs';
export const INDEX='timelog_index';
export const isBox=key=>/^timelog_\d{4}_\d{2}$/.test(key);
// The month the record started in, exactly as written, so every device picks the same box.
export function boxOf(entry){
  const m=/^(\d{4})-(\d{2})/.exec(entry.start||'');
  return m?`timelog_${m[1]}_${m[2]}`:'timelog_0000_00';
}
export const boxTitle=key=>{const [,year,month]=key.split('_');return `${year}년 ${Number(month)}월`;};
const sorted=value=>JSON.stringify(value,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
const same=(a,b)=>sorted(a??null)===sorted(b??null);
const content=({index,...entry})=>sorted(entry);
const listed=items=>({items:items.map((entry,index)=>({...entry,index}))});
const ordered=items=>listed([...items].sort((a,b)=>a.start.localeCompare(b.start)||a.id.localeCompare(b.id)));
export function splitLog(value){
  const boxes={};
  for(const entry of ordered(normalizeLogs(value?.items||[])).items)(boxes[boxOf(entry)]??=[]).push(entry);
  return Object.fromEntries(Object.entries(boxes).map(([key,items])=>[key,listed(items)]));
}
// Records still in 'timelog' come from an older version after the move, so they replace the box's copy.
export function joinLog(boxes,main){
  const out=new Map((main?.items||[]).map(entry=>[entry.id,entry])),newer=new Set(out.keys());
  for(const key of Object.keys(boxes).sort())for(const entry of boxes[key]?.items||[]){
    if(newer.has(entry.id))continue;
    const known=out.get(entry.id);
    if(!known)out.set(entry.id,entry);
    // Moved to another month here and edited there: keep both.
    else if(content(known)!==content(entry)){const id='log_variant_'+stableId(entry.id+'|'+content(entry));out.set(id,{...entry,id});}
  }
  return ordered([...out.values()]);
}
// What this device knows of the server: {index:{revision,value}, main:{revision,value}, boxes:{key:{revision,value}}}
export const emptyDocs=()=>({index:null,main:null,boxes:{}});
export function receiveDoc(docs,key,raw){
  const slot=key===INDEX?[docs,'index']:key==='timelog'?[docs,'main']:[docs.boxes,key];
  if((slot[0][slot[1]]?.revision||0)<=(raw.revision||0))slot[0][slot[1]]={revision:raw.revision||0,value:unpackValue(key,raw.value)};
}
export const boxed=docs=>!!docs.index;
export const staleBoxes=docs=>Object.entries(docs.index?.value?.boxes||{}).filter(([key,revision])=>(docs.boxes[key]?.revision||0)<revision).map(([key])=>key);
export const wholeLog=docs=>boxed(docs)?joinLog(Object.fromEntries(Object.entries(docs.boxes).map(([k,d])=>[k,d.value])),docs.main?.value):docs.main?.value??null;
// Reads inside the caller's transaction and returns the documents to write. prior and desired are whole lists.
// The first save turns the single document into boxes; the server rules decide whether that is allowed yet.
export async function planBoxes(read,{prior,desired,merge,stamp}){
  const indexRaw=await read(INDEX),mainRaw=await read('timelog');
  const strays=unpackValue('timelog',mainRaw?.value)?.items||[],before=splitLog(prior),after=splitLog(desired);
  const touched=[...new Set([...Object.keys(before),...Object.keys(after)].filter(key=>!same(before[key],after[key])).concat(strays.map(boxOf)))].sort();
  const raws={};for(const key of touched)raws[key]=await read(key);
  const seen=[[INDEX,indexRaw],['timelog',mainRaw],...Object.entries(raws)].filter(([,raw])=>raw);
  const part=boxes=>joinLog(Object.fromEntries(touched.map(key=>[key,boxes[key]])));
  const current=Object.fromEntries(touched.map(key=>[key,unpackValue(key,raws[key]?.value)]));
  const merged=merge(part(before),part(after),joinLog(current,{items:strays}));
  if(merged.conflicts.length)return {writes:[],seen,conflicts:merged.conflicts};
  const result=splitLog(merged.value),writes=[],index={...indexRaw?.value?.boxes};
  for(const key of touched){
    const value=result[key]||{items:[]};
    if(raws[key]?same(value,current[key]):!value.items.length)continue;
    const document=nextDocument(key,raws[key],value,stamp());index[key]=document.revision;writes.push([key,document]);
  }
  if(strays.length||!mainRaw)writes.push(['timelog',nextDocument('timelog',mainRaw,{items:[]},stamp())]);
  if(!same(index,indexRaw?.value?.boxes))writes.push([INDEX,nextDocument(INDEX,indexRaw,{boxes:index},stamp())]);
  return {writes,seen,conflicts:[]};
}
