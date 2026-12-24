// Session IDs separate simultaneous offline timers; projections are compatibility only.
const copy=x=>structuredClone(x);
// Object field order is not a distinct timer state (Firestore may reorder it).
export const timerSignature=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
export function compactSession(value){
 const {alternatives,...s}=copy(value),floor=s.resolvedThroughRevision;
 const variants=(alternatives||[]).filter(v=>floor===undefined||(v.revision||0)>floor).map(({alternatives,...v})=>v);
 const distinct=[...new Map(variants.map(v=>[timerSignature(v),v])).entries()].sort(([a],[b])=>a.localeCompare(b)).map(([,v])=>v);
 return {...s,...(distinct.length?{alternatives:distinct}:{})};
}
const safe=x=>typeof x==='string'&&/^[A-Za-z0-9_.-]{1,160}$/.test(x)&&!['__proto__','constructor','prototype'].includes(x);
export function legacySessionId(t){let h=2166136261;for(const c of (t.startIso+'|'+t.selectedActivityId)){h=Math.imul(h^c.charCodeAt(0),16777619)>>>0;}return 'legacy_'+h.toString(16).padStart(8,'0');}
export function normalizeTimer(value={}){
 const t=copy(value||{});
 if(t.schemaVersion===2){if(!t.sessions||Array.isArray(t.sessions)||typeof t.sessions!=='object')throw Error('잘못된 타이머 세션');for(const [id,s] of Object.entries(t.sessions)){if(!safe(id)||s.id!==id||typeof s.activityId!=='string'||!Number.isFinite(Date.parse(s.start))||!(s.stop===null||typeof s.stop==='string'&&Number.isFinite(Date.parse(s.stop))))throw Error('잘못된 타이머 세션');t.sessions[id]=compactSession(s);}return {...t,deviceSelections:t.deviceSelections||{}};}
 const sessions={};if(t.running&&t.startIso&&t.selectedActivityId){const id=legacySessionId(t);sessions[id]={id,activityId:t.selectedActivityId,start:t.startIso,stop:null,note:t.liveNote||'',deviceId:'legacy',revision:0};}
 return {...t,schemaVersion:2,sessions,deviceSelections:{}};
}
export function activeSessions(t){return Object.values(normalizeTimer(t).sessions).filter(s=>s.stop===null).sort((a,b)=>a.start.localeCompare(b.start)||a.id.localeCompare(b.id));}
export function projectTimer(value,deviceId=''){
 const t=normalizeTimer(value),selected=t.sessions[t.deviceSelections[deviceId]],active=activeSessions(t);
 const s=(selected?.stop===null?selected:null)||active.filter(s=>s.deviceId===deviceId).at(-1)||active.at(-1)||selected||Object.values(t.sessions).sort((a,b)=>String(a.stop||a.start).localeCompare(String(b.stop||b.start))||a.id.localeCompare(b.id)).at(-1);
 return {...t,activeSessionId:s?.id||null,selectedActivityId:s?.activityId||t.selectedActivityId||null,running:!!s&&s.stop===null,startIso:s?.stop===null?s.start:null,liveNote:s?.stop===null?s.note||'':'',pausedAt:s?.stop||t.pausedAt||null};
}
export function mergeTimers(base,local,remote,equal){
 const b=normalizeTimer(base),l=normalizeTimer(local),r=normalizeTimer(remote),sessions={},deviceSelections={};
 for(const key of new Set([...Object.keys(l.deviceSelections),...Object.keys(r.deviceSelections)])){const prior=b.deviceSelections[key],left=l.deviceSelections[key],right=r.deviceSelections[key];deviceSelections[key]=left===prior?right:right===prior?left:[left,right].filter(Boolean).sort().at(-1);}
 for(const id of new Set([...Object.keys(b.sessions),...Object.keys(l.sessions),...Object.keys(r.sessions)])){
  const prior=b.sessions[id],left=l.sessions[id],right=r.sessions[id];
  if(!left||!right){sessions[id]=copy(left||right||prior);continue;}
  const floor=Math.max(left.resolvedThroughRevision??-1,right.resolvedThroughRevision??-1);
  const leftStale=(left.revision||0)<=floor,rightStale=(right.revision||0)<=floor;
  let chosen;if(leftStale&&!rightStale)chosen=right;else if(rightStale&&!leftStale)chosen=left;else if(equal(left,prior))chosen=right;else if(equal(right,prior)||equal(left,right))chosen=left;
  else if((left.stop===null)!==(right.stop===null))chosen=left.stop!==null?left:right;
  else chosen=[left,right].sort((a,b)=>(a.revision||0)-(b.revision||0)||String(a.updatedAt||'').localeCompare(String(b.updatedAt||''))||timerSignature(a).localeCompare(timerSignature(b))).at(-1);
  const variants=[...(left.alternatives||[]),...(right.alternatives||[])];
  if(!leftStale&&!rightStale&&!equal(left,right)&&!equal(left,prior)&&!equal(right,prior)){for(const s of [left,right]){const {alternatives,...v}=s;variants.push(v);}}
  sessions[id]=compactSession({...copy(chosen),...(floor>=0?{resolvedThroughRevision:floor}:{}),alternatives:variants});
 }
 // A stopped session can never be resurrected by an old running copy.
 for(const id of Object.keys(sessions)){const closed=[l.sessions[id],r.sessions[id]].filter(s=>s&&s.stop!==null&&(s.revision||0)>(sessions[id].resolvedThroughRevision??-1));if(closed.length&&sessions[id].stop===null)sessions[id]=copy(closed[0]);}
 return {value:projectTimer({...l,sessions,deviceSelections}),conflicts:[]};
}
export function browserDeviceId(){
 const key='selftalkie_timer_device_v2';let id;
 try{id=globalThis.localStorage?.getItem(key);if(!id){id='device_'+crypto.randomUUID().replaceAll('-','');globalThis.localStorage?.setItem(key,id);}}catch{}
 return id||'device_'+crypto.randomUUID().replaceAll('-','');
}
