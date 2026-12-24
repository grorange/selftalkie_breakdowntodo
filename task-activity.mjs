// Moves the activity timer when a task is started. Pure: callers store the result.
import {normalizeTimer,projectTimer,activeSessions} from './timer-sessions.mjs';
import {normalizeLogs} from './record-ids.mjs';

export const DEFAULT_ACTIVITY='__jjogaera_work__';
const defaultActivity=()=>({id:DEFAULT_ACTIVITY,name:'기본작업',color:'#ffffff',icon:''});
// A merge leaves one flat field per absorbed ID, so merges made on two devices combine without a conflict.
const mark=id=>'mergedFrom_'+id;
export function absorbActivity(target,source){
  const marks=Object.fromEntries(Object.entries(source).filter(([key])=>key.startsWith('mergedFrom_')));
  return {...target,...marks,[mark(source.id)]:true};
}
export function resolveActivity(activities,id){
  const find=key=>activities.find(a=>a.id===key)||activities.find(a=>a[mark(key)]);
  return (id&&find(id))||find(DEFAULT_ACTIVITY)||null;
}
const localIso=at=>new Date(at-new Date(at).getTimezoneOffset()*60000).toISOString().slice(0,19);

// Returns only the changed records, or {} when the activity is already being recorded.
export function switchForTask(records,{activityId,deviceId,at}){
  const activities=records.activities?.items||[],changed={};
  let activity=resolveActivity(activities,activityId);
  if(!activity){
    activity=defaultActivity();
    changed.activities={...records.activities,items:[...activities,activity]};
  }
  const timer=projectTimer(normalizeTimer(records.timer||{}),deviceId);
  const current=timer.sessions[timer.activeSessionId],running=current?.stop===null?current:null;
  if(running?.activityId===activity.id)return {};
  const parallel=activeSessions(timer).filter(s=>s.activityId===activity.id).at(-1);
  if(parallel){
    timer.deviceSelections[deviceId]=parallel.id;
    return {timer:projectTimer(timer,deviceId)};
  }
  let now=localIso(at);
  if(running){
    // A delayed request must not undo something another device started afterwards.
    if(new Date(running.start)-new Date(now)>60000)return {};
    if(running.start>now)now=running.start;
    timer.sessions[running.id]={...running,stop:now,revision:(running.revision||0)+1,updatedAt:new Date(at).toISOString()};
    const logs=normalizeLogs(records.timelog?.items||[]).filter(e=>e.id!==running.id);
    logs.push({id:running.id,activityId:running.activityId,start:running.start,stop:now,note:running.note||'',realized:false});
    changed.timelog={...records.timelog,items:logs.map((e,index)=>({...e,index}))};
    timer.pausedAt=now;
  }
  const id='session_'+crypto.randomUUID().replaceAll('-','');
  timer.sessions[id]={id,activityId:activity.id,start:now,stop:null,note:'',deviceId,revision:0,updatedAt:new Date(at).toISOString()};
  timer.deviceSelections[deviceId]=id;
  changed.timer=projectTimer(timer,deviceId);
  return changed;
}
