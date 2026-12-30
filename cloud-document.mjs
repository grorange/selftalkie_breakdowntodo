// Firestore refuses documents over 1 MiB, and every document also carries its previous revisions.
import {normalizeLogs} from './record-ids.mjs';
// The whole list or one month of it (timelog-boxes.mjs).
const isLog=key=>key==='timelog'||/^timelog_\d{4}_\d{2}$/.test(key);
export const DOCUMENT_LIMIT=1040000;
const utf8=new TextEncoder(),text=value=>utf8.encode(value).length+1;
// Firestore's own storage formula.
export function documentSize(value){
  if(value==null||typeof value==='boolean')return 1;
  if(typeof value==='number')return 8;
  if(typeof value==='string')return text(value);
  if(Array.isArray(value))return value.reduce((sum,item)=>sum+documentSize(item),0);
  return Object.entries(value).reduce((sum,[key,item])=>sum+text(key)+documentSize(item),0);
}
// Leave out what every version of the app fills in again: defaults, the position and
// ids calculated from the record. Older versions read this form without changes.
export function packValue(key,value){
  if(!isLog(key)||!Array.isArray(value?.items))return value;
  const derived=normalizeLogs(value.items.map(({id,...entry})=>entry));
  return {...value,items:value.items.map(({index,...entry},i)=>{
    if(entry.id===derived[i].id)delete entry.id;
    if(!entry.note)delete entry.note;
    if(!entry.realized)delete entry.realized;
    if(!entry.eventIds?.length)delete entry.eventIds;
    return entry;
  })};
}
export function unpackValue(key,value){
  if(!isLog(key)||!Array.isArray(value?.items))return value;
  return {...value,items:normalizeLogs(value.items).map((entry,index)=>({...entry,index,note:entry.note||'',realized:!!entry.realized,eventIds:entry.eventIds||[]}))};
}
// raw is the stored document. The server compares the history with it exactly.
export function nextDocument(key,raw,value,updatedAt){
  const previous=raw?[{revision:raw.revision,value:raw.value},...(raw.previous||[])].slice(0,3):[];
  return fitHistory({schema:1,value:packValue(key,value),revision:(raw?.revision||0)+1,previous,updatedAt});
}
// Drop the oldest revisions only when the document would not fit. One always stays.
export function fitHistory(document){
  let size=documentSize({...document,updatedAt:0})+300;
  const previous=[...document.previous];
  while(size>DOCUMENT_LIMIT&&previous.length>1)size-=documentSize(previous.pop());
  if(size>DOCUMENT_LIMIT)throw Object.assign(Error('기록이 클라우드 한 칸의 최대 크기를 넘었어요. 이 기기의 기록은 그대로 있어요.'),{code:'selftalkie/document-too-large'});
  return {...document,previous};
}
