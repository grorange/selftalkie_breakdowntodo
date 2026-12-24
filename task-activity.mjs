// Moves the activity timer when a task is started and ends it when the task is done. Pure: callers store the result.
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

const REJOIN_MS=5*60000;
// Ends one session in the timer and returns the log with its record added.
function endSession(timer,timelog,session,stop,at,marks={}){
  timer.sessions[session.id]={...session,...marks,stop,revision:(session.revision||0)+1,updatedAt:new Date(at).toISOString()};
  timer.pausedAt=stop;
  const logs=normalizeLogs(timelog?.items||[]).filter(e=>e.id!==session.id);
  logs.push({id:session.id,activityId:session.activityId,start:session.start,stop,note:session.note||'',realized:false});
  return {...timelog,items:logs.map((e,index)=>({...e,index}))};
}
// The record a finished task just closed, if nothing was recorded or corrected since.
function rejoinable(timer,logs,activityId,at){
  const last=Object.values(timer.sessions).filter(s=>s.stop!==null).sort((a,b)=>a.stop.localeCompare(b.stop)||a.id.localeCompare(b.id)).at(-1);
  if(!last?.taskDone||last.activityId!==activityId)return null;
  const ended=+new Date(last.stop),gap=at-ended;
  if(gap<-1000||gap>REJOIN_MS||activeSessions(timer).some(s=>s.start>=last.stop))return null;
  const entry=logs.find(e=>e.id===last.id);
  if(!entry||entry.realized||entry.activityId!==activityId||entry.start!==last.start||entry.stop!==last.stop)return null;
  if(logs.some(e=>e!==entry&&e.kind!=='completion'&&!e.autoCompletion&&+new Date(e.stop)>ended))return null;
  return {last,entry};
}
// Returns only the changed records, or {} when the task's activity is not being recorded.
export function finishForTask(records,{activityId,deviceId,at}){
  const activity=resolveActivity(records.activities?.items||[],activityId);
  if(!activity)return {};
  const timer=projectTimer(normalizeTimer(records.timer||{}),deviceId),active=activeSessions(timer);
  const session=active.find(s=>s.id===timer.activeSessionId&&s.activityId===activity.id)||active.filter(s=>s.activityId===activity.id).at(-1);
  if(!session||new Date(session.start)-at>60000)return {};
  const now=localIso(at),stop=session.start>now?session.start:now;
  const timelog=endSession(timer,records.timelog,session,stop,at,{taskDone:true});
  return {timelog,timer:projectTimer(timer,deviceId)};
}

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
  const logs=normalizeLogs(records.timelog?.items||[]),joined=rejoinable(timer,logs,activity.id,at);
  if(joined){
    // Same ID, so completion notes stay linked. The resolved revision keeps an old closed copy from ending it again.
    const {taskDone,alternatives,...last}=joined.last,revision=last.revision||0;
    timer.sessions[last.id]={...last,note:joined.entry.note||'',stop:null,revision:revision+1,resolvedThroughRevision:revision,updatedAt:new Date(at).toISOString()};
    timer.deviceSelections[deviceId]=last.id;
    changed.timelog={...records.timelog,items:logs.filter(e=>e.id!==last.id).map((e,index)=>({...e,index}))};
    changed.timer=projectTimer(timer,deviceId);
    return changed;
  }
  let now=localIso(at);
  if(running){
    // A delayed request must not undo something another device started afterwards.
    if(new Date(running.start)-new Date(now)>60000)return {};
    if(running.start>now)now=running.start;
    changed.timelog=endSession(timer,records.timelog,running,now,at);
  }
  const id='session_'+crypto.randomUUID().replaceAll('-','');
  timer.sessions[id]={id,activityId:activity.id,start:now,stop:null,note:'',deviceId,revision:0,updatedAt:new Date(at).toISOString()};
  timer.deviceSelections[deviceId]=id;
  changed.timer=projectTimer(timer,deviceId);
  return changed;
}
