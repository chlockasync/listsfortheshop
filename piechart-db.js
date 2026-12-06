/* PieChart v0.1.110 — shared libraries, owner-private records, Noom summaries, water, and step sync.
   Firestore uses owner-private personal collections and member-only approved food and activity libraries.
   No private key belongs in a GitHub Pages app. An administrator manually provisions
   the initial two membership documents through Firebase Console. */
import {AccountReplica,openLocalDatabase} from './piechart-local-store.mjs?v=0.1.135';
import {firebaseConfig} from './firebase-config.js?v=0.1.135';
import {planLibraryChanges,applyDocumentChanges,applyRecordProjection,partitionDailyTotals,privateWritesPending,DEFAULT_MEASURE_TYPES,resolveMeasureTypes,measureTypeChange,measureTypeOrder} from './piechart-db-sync.mjs?v=0.1.135';

const listeners=new Set();
const state={mode:'local',configured:false,uid:'',displayName:'',email:'',error:'',connectionError:'',
  foods:[],activityLibrary:[],measureTypes:[...DEFAULT_MEASURE_TYPES],measureTypesLoaded:false,measureTypesError:'',measureTypesPending:false,favorites:{foods:{},activities:{}},favoritesLoaded:false,favoritesFromCache:true,favoritesPending:false,activityLibraryLoaded:false,activityLibraryFromCache:true,activityLibraryPending:false,foodsFromCache:false,pending:false,online:navigator.onLine,
  weights:[],waters:[],foodEntries:[],activityDays:[],stepDays:[],noomDays:[],targets:{},waterFavouriteThreshold:100,defaultGraphDays:100,details:{},targetsLoaded:false,targetsFromCache:true,
  weightsLoaded:false,watersLoaded:false,foodEntriesLoaded:false,activityDaysLoaded:false,stepDaysLoaded:false,privateFromCache:true,privatePending:false,privateServerReady:false,
  weightsPending:false,watersPending:false,foodEntriesPending:false,activityDaysPending:false,stepDaysPending:false,targetsPending:false,initialRemoteFoods:false,graphRevision:0,graphChange:null,libraryRevision:0};
let app,auth,db,sdkAuth,sdkStore,remoteStore,localDatabase,replica;
let localLoading=false,remoteAllowed=false,remoteInitTask=null,remoteRetry=null,localActivation=null;
const LOCAL_ACCOUNT_KEY='piechartLocalAccountV1',LOCAL_SIGNOUT_KEY='piechartLocalSignoutV1';
const retainedIdentity=()=>{try{return JSON.parse(localStorage.getItem(LOCAL_ACCOUNT_KEY)||'null');}catch{return null;}};
const explicitlySignedOut=()=>{try{return localStorage.getItem(LOCAL_SIGNOUT_KEY)==='true';}catch{return false;}};
function saveLocalIdentity(){try{localStorage.setItem(LOCAL_ACCOUNT_KEY,JSON.stringify({uid:state.uid,email:state.email,displayName:state.displayName}));localStorage.removeItem(LOCAL_SIGNOUT_KEY);}catch{}}
function clearLocalIdentity(uid,explicit=false){try{if(retainedIdentity()?.uid===uid)localStorage.removeItem(LOCAL_ACCOUNT_KEY);if(explicit)localStorage.setItem(LOCAL_SIGNOUT_KEY,'true');}catch{}}
function syncStatus(mode,error=''){state.syncStatus=mode;state.connectionError=error;broadcast();}
function closeReplica(){replica?.close();replica=null;localActivation=null;remoteAllowed=false;}
function setRemoteAccess(allowed){remoteAllowed=!!allowed;if(replica&&remoteStore&&auth?.currentUser?.uid===replica.uid)replica.connect({sdk:remoteStore,db,writeAllowed:remoteAllowed});}
function reportLocalError(error){state.error=friendly(error);broadcast();}

let stopMeasureTypes=null,stopMember=null,stopFoods=null,stopActivityLibrary=null,stopFavorites=null,stopWeights=null,stopWaters=null,stopFoodEntries=null,stopActivities=null,stopSteps=null,stopTargets=null;
let authEpoch=0;
let dataStreamEpoch=0;
let notificationRevision=0;
let membershipRetry=null,accessFailures=0;
const streamErrors=new Map();
const inFlightWrites=new Set();
function trackWrite(task,onWriteError=null){
  const token={epoch:authEpoch,streamEpoch:dataStreamEpoch,uid:state.uid};
  inFlightWrites.add(token);
  Promise.resolve(task).then(()=>{inFlightWrites.delete(token);},error=>{
    inFlightWrites.delete(token);
    // A late rejection for a previous user must not appear on the new user's
    // account. Firestore owns queue durability; we only report failures.
    if(token.epoch!==authEpoch||token.streamEpoch!==dataStreamEpoch||token.uid!==state.uid)return;
    state.error=friendly(error);broadcast();
    if(typeof onWriteError==='function'){
      try{onWriteError(state.error)}catch(callbackError){console.error(callbackError)}
    }
  });
  return task;
}
function pendingWritesForCurrentAccount(){
  for(const token of inFlightWrites)
    if(token.epoch===authEpoch&&token.uid===state.uid)return true;
  return false;
}
// Shared definitions never supply account-private favourites. The local
// account replica supplies records and writes independently of remote auth.
let sharedFoods=[],sharedActivities=[];
const privateDocumentMaps=new Map();
const serverConfirmedPrivate=new Set();
function notePrivateServer(key,fromCache){
  if(!fromCache)serverConfirmedPrivate.add(key);
  const ready=serverConfirmedPrivate.size===6;
  const changed=state.privateServerReady!==ready;state.privateServerReady=ready;return changed;
}
function favouriteFlags(value){
  if(!value||typeof value!=='object'||Array.isArray(value))return {};
  return Object.fromEntries(Object.entries(value).filter(([id,on])=>/^[a-zA-Z0-9_-]{5,128}$/.test(id)&&on===true));
}
function overlayPrivateFavorites(){
  state.foods=sharedFoods.map(item=>({...item,favorite:state.favoritesLoaded&&state.favorites.foods[item.id]===true}));
  state.activityLibrary=sharedActivities.map(item=>({...item,favorite:state.favoritesLoaded&&state.favorites.activities[item.id]===true}));
}
function watchFavorites(uid,epoch,streamEpoch=dataStreamEpoch){
  stopFavorites=resilientSnapshot(sdkStore.doc(db,'users',uid,'settings','favorites'),{includeMetadataChanges:true},snapshot=>{
    if(epoch!==authEpoch||streamEpoch!==dataStreamEpoch)return;
    const fromCache=snapshot.metadata.fromCache;
    const loaded=snapshot.metadata.localReady===true||snapshot.exists()||!fromCache;
    const values=snapshot.exists()?snapshot.data()||{}:{};
    const next={foods:favouriteFlags(values.foods),activities:favouriteFlags(values.activities)};
    const changed=loaded&&(JSON.stringify(next)!==JSON.stringify(state.favorites)||!state.favoritesLoaded);
    const statusChanged=state.favoritesFromCache!==fromCache||
      state.favoritesPending!==snapshot.metadata.hasPendingWrites;
    state.favoritesFromCache=fromCache;
    state.favoritesPending=snapshot.metadata.hasPendingWrites;
    state.privatePending=privateWritesPending(state);
    if(loaded){state.favorites=next;state.favoritesLoaded=true;}
    if(changed){overlayPrivateFavorites();broadcast({library:true});}
    else if(statusChanged)broadcast();
  },error=>handleAccountStreamError(error,epoch,streamEpoch));
}
function saveFavorite(kind,id,on,{silent=false,onWriteError=null}={}){
  requireMembership();
  if(!state.favoritesLoaded)throw new Error('Your personal favourites have not finished loading.');
  if(!['foods','activities'].includes(kind)||typeof id!=='string'||!/^[a-zA-Z0-9_-]{5,128}$/.test(id))throw new Error('Invalid favourite item.');
  if(!replica){if(on===true)state.favorites[kind][id]=true;else delete state.favorites[kind][id];
  overlayPrivateFavorites();if(!silent)broadcast({library:true});}
  const ref=sdkStore.doc(db,'users',state.uid,'settings','favorites');
  // Merge only this ID, rather than replacing the list and racing another tab.
  const change=on===true?true:sdkStore.deleteField();
  trackWrite(sdkStore.setDoc(ref,{[kind]:{[id]:change}},{merge:true}),onWriteError);
  return true;
}

function broadcast({graphDates=null,graphKind='',graphAll=false,library=false}={}){
  notificationRevision++;
  if(graphDates!==null||graphAll){
    state.graphRevision++;
    state.graphChange={dates:Array.isArray(graphDates)?graphDates:[],kind:graphKind,all:!!graphAll};
  }
  if(library)state.libraryRevision++;
  window.dispatchEvent(new CustomEvent('piechart-db-state',{detail:state}));
  for(const callback of listeners){try{callback(state)}catch(error){console.error(error)}}
}
function setMode(mode,error=''){state.mode=mode;state.error=error;broadcast();}
// Each listener owns its retry timer and subscription generation. Firestore
// handles ordinary offline reconnects; only terminal errors reach this wrapper.
function updateConnectionError(){
  const next=[...streamErrors.values()].at(-1)||'';
  const changed=next!==state.connectionError;
  state.connectionError=next;return changed;
}
function resilientSnapshot(ref,options,onSnapshot,onError=null,{reportError=true,store=sdkStore}={}){
  const key={};
  let stopped=false,unsubscribe=null,timer=null,generation=0,failures=0,recovering=false;
  function start(){
    if(stopped)return;
    const attempt=++generation;
    const fail=error=>{
      if(stopped||attempt!==generation)return;
      ++generation;
      try{unsubscribe?.()}catch{}
      unsubscribe=null;recovering=true;
      const before=notificationRevision;
      if(reportError){streamErrors.set(key,friendly(error));updateConnectionError();}
      onError?.(error);
      if(notificationRevision===before)broadcast();
      if(!stopped)timer=setTimeout(()=>{timer=null;start();},Math.min(60000,1000*2**Math.min(failures++,6)));
    };
    try{
      const stop=store.onSnapshot(ref,options,snapshot=>{
        if(stopped||attempt!==generation)return;
        const full=recovering;
        let statusChanged=false;
        if(!snapshot.metadata.fromCache){
          recovering=false;failures=0;
          if(streamErrors.delete(key))statusChanged=updateConnectionError();
        }
        const before=notificationRevision;
        onSnapshot(snapshot,full);
        if(statusChanged&&notificationRevision===before)broadcast();
      },fail);
      if(stopped||attempt!==generation)stop();else unsubscribe=stop;
    }catch(error){fail(error);}
  }
  start();
  return ()=>{
    stopped=true;++generation;if(timer!==null)clearTimeout(timer);
    try{unsubscribe?.()}catch{}
    if(streamErrors.delete(key))updateConnectionError();
  };
}
// A restarted listener's docChanges are relative to its own first snapshot,
// not to our retained account data. Reconcile the server snapshot against our
// retained map. A partial cache replay cannot establish unseen deletions.
function reconcileChanges(records,snapshot){
  const incoming=new Map(snapshot.docs.map(doc=>[doc.id,doc]));
  const changes=[];
  if(!snapshot.metadata.fromCache){
    for(const [id] of records)if(!incoming.has(id))changes.push({type:'removed',doc:{id}});
  }else{
    for(const change of snapshot.docChanges({includeMetadataChanges:false}))
      if(change.type==='removed'&&records.has(change.doc.id)&&!incoming.has(change.doc.id))changes.push(change);
  }
  for(const [id,doc] of incoming){
    const previous=records.get(id),next={...doc.data(),id};
    if(!previous||JSON.stringify(previous)!==JSON.stringify(next))changes.push({type:previous?'modified':'added',doc});
  }
  return changes;
}
function reconcileLibrary(previous,snapshot,full,loaded){
  if(!full){
    const changes=snapshot.docChanges({includeMetadataChanges:false});
    if(!loaded)return snapshot.docs.map(doc=>({...doc.data(),id:doc.id}));
    if(!changes.length)return null;
    const records=new Map(previous.map(item=>[item.id,item]));applyDocumentChanges(records,changes);return [...records.values()];
  }
  const records=new Map(previous.map(item=>[item.id,item]));
  const changes=reconcileChanges(records,snapshot);
  if(!changes.length&&loaded)return null;
  applyDocumentChanges(records,changes);return [...records.values()];
}
function stopAccountSubscriptions(){
  dataStreamEpoch++; // Invalidates any callbacks already queued before unsubscribe.
  for(const stop of [stopMeasureTypes,stopFoods,stopActivityLibrary,stopFavorites,stopWeights,stopWaters,
    stopFoodEntries,stopActivities,stopSteps,stopTargets])try{stop?.()}catch{}
  stopMeasureTypes=null;
  stopFoods=stopActivityLibrary=stopFavorites=stopWeights=stopWaters=stopFoodEntries=stopActivities=stopSteps=stopTargets=null;
}
function stopSubscriptions(){
  if(membershipRetry!==null)clearTimeout(membershipRetry);
  membershipRetry=null;
  try{stopMember?.()}catch{}
  stopMember=null;
  stopAccountSubscriptions();
}

function clearAccount(){
  closeReplica();state.localHistoryReady=false;state.localRecordsReady=false;state.syncStatus='';
  sharedFoods=[];sharedActivities=[];privateDocumentMaps.clear();serverConfirmedPrivate.clear();state.privateServerReady=false;
  state.measureTypes=[...DEFAULT_MEASURE_TYPES];state.measureTypesLoaded=false;state.measureTypesError='';state.measureTypesPending=false;
  state.uid='';state.displayName='';state.email='';state.foods=[];state.activityLibrary=[];state.favorites={foods:{},activities:{}};state.favoritesLoaded=false;state.favoritesFromCache=true;state.favoritesPending=false;state.activityLibraryLoaded=false;state.activityLibraryFromCache=true;state.activityLibraryPending=false;state.foodsFromCache=false;state.weights=[];
  state.waters=[];state.foodEntries=[];state.activityDays=[];state.stepDays=[];state.noomDays=[];state.targets={};state.waterFavouriteThreshold=100;state.defaultGraphDays=100;state.details={};state.targetsLoaded=false;state.targetsFromCache=true;
  state.weightsLoaded=false;state.watersLoaded=false;state.foodEntriesLoaded=false;state.activityDaysLoaded=false;state.stepDaysLoaded=false;state.privatePending=false;
  state.weightsPending=false;state.watersPending=false;state.foodEntriesPending=false;state.activityDaysPending=false;state.stepDaysPending=false;state.targetsPending=false;
  state.initialRemoteFoods=false;state.pending=false;state.privateFromCache=true;state.graphChange=null;
}
function friendly(error){
  if(!error)return 'Unknown database error';
  const codes={
    'auth/popup-blocked':'Google sign-in pop-up was blocked. Allow pop-ups for this site and try again.',
    'auth/popup-closed-by-user':'Google sign-in was cancelled.',
    'auth/unauthorized-domain':'Add this GitHub Pages domain to Firebase Authentication → Settings → Authorized domains.',
    'permission-denied':'Access denied. Check membership and Firestore security rules.',
    'unavailable':'Firebase is temporarily unreachable. Cached data may remain available offline.'
  };
  return codes[error.code]||error.message||String(error);
}
const configured=['apiKey','authDomain','projectId','appId'].every(k=>typeof firebaseConfig[k]==='string'&&firebaseConfig[k].trim());
state.configured=!!configured;

function subscribe(callback){
  listeners.add(callback);callback(state);return ()=>listeners.delete(callback);
}
function requireMembership(){
  if(state.mode!=='connected')throw new Error('Sign in with an authorised account before saving shared data.');
}
function safeFood(food){
  if(!food||food.approved!==true||!['Food Item','Dish','Meal'].includes(food.type||'Food Item')||
     typeof food.id!=='string'||!/^[a-zA-Z0-9_-]{5,128}$/.test(food.id)||
     !food.name||typeof food.name!=='string')throw new Error('Invalid food library record.');
  const values=food.values||{};
  if(!['calories','protein','carbs','fats','fibre'].every(k=>typeof values[k]==='number'&&Number.isFinite(values[k])&&values[k]>=0))
    throw new Error('Food Items require all five nutrients.');
  const copy=JSON.parse(JSON.stringify({...food,type:food.type||'Food Item'}));
  delete copy.favorite; // Never store an individual's selection in shared Foods.
  if(JSON.stringify(copy).length>40000)throw new Error('Food record is too large.');
  return copy;
}
// Shared-library persistence is identical for Foods and Activities: sanitise
// records, ignore timestamp-only edits, write changed records in one batch,
// and keep each member's favourites exclusively in their own settings.
function saveSharedLibraryChanges(previous,next,{collection,kind,cleanRecord,errorLimit,onWriteError=null}){
  requireMembership();
  const {changes,favoriteChanges}=planLibraryChanges(previous,next,cleanRecord,errorLimit);
  if(favoriteChanges.length&&!state.favoritesLoaded)
    throw new Error('Your personal favourites have not finished loading.');
  if(!changes.length&&!favoriteChanges.length)return false;
  const batch=sdkStore.writeBatch(db);
  for(const [action,id,item] of changes){
    const ref=sdkStore.doc(db,collection,id);
    if(action==='put')batch.set(ref,item);else batch.delete(ref);
  }
  if(favoriteChanges.length){
    // One merged update to the owner's existing favourites document. The
    // fixed shared Activity `favorite:false` compatibility field stays intact.
    const patch=Object.fromEntries(favoriteChanges.map(([id,on])=>[
      id,on?true:sdkStore.deleteField()
    ]));
    batch.set(sdkStore.doc(db,'users',state.uid,'settings','favorites'),
      {[kind]:patch},{merge:true});
  }
  trackWrite(batch.commit(),onWriteError);
  if(!replica)for(const [id,on] of favoriteChanges){
    if(on)state.favorites[kind][id]=true;
    else delete state.favorites[kind][id];
  }
  if(!replica&&favoriteChanges.length){overlayPrivateFavorites();broadcast({library:true});}
  return true;
}

function saveFoodChanges(previous,next){
  return saveSharedLibraryChanges(previous,next,{
    collection:'approvedFoods',kind:'foods',cleanRecord:safeFood,
    errorLimit:'Too many changes in a single save.'
  });
}
// Activity Library is shared by the same two authorised members as approved foods.
// It contains reusable, named activity instances; recorded events remain owner-private.
const LIBRARY_ACTIVITY_TYPES=['Walking','Running','Cycling','Swimming','Weights','Gardening','Housework','Hiking','Yoga','Sport','Other'];
function validOptionalNumber(value,min,max){return value===null||value===undefined||(Number.isFinite(value)&&value>=min&&value<=max);}
function safeLibraryActivity(input){
  if(!input||typeof input!=='object'||typeof input.id!=='string'||!/^[a-zA-Z0-9_-]{5,128}$/.test(input.id)||
     typeof input.name!=='string'||!input.name.trim()||input.name.length>160||!LIBRARY_ACTIVITY_TYPES.includes(input.type)||
     !validOptionalNumber(input.minutes,.1,720)||!validOptionalNumber(input.distanceKm,.01,1000)||
     !validOptionalNumber(input.steps,1,100000)||!['light','moderate','vigorous'].includes(input.intensity||'moderate'))
    throw new Error('Check the activity name, type, and measurements.');
  const copy={id:input.id,name:input.name.trim(),type:input.type,
    minutes:input.minutes??null,distanceKm:input.distanceKm??null,steps:input.steps??null,
    intensity:input.intensity||'moderate',
    // Existing deployed Firestore rules require this legacy field on shared
    // Activity records. It is always false; the account's actual choice is
    // stored exclusively in users/{uid}/settings/favorites.
    favorite:false,
    savedAt:typeof input.savedAt==='string'?input.savedAt:new Date().toISOString()};
  if(copy.minutes===null&&copy.distanceKm===null&&copy.steps===null)
    throw new Error('Save at least one of duration, distance, or steps.');
  return copy;
}
function saveActivityLibraryChanges(previous,next,{onError=null}={}){
  const saved=saveSharedLibraryChanges(previous,next,{
    collection:'approvedActivities',kind:'activities',cleanRecord:safeLibraryActivity,
    errorLimit:'Too many activity library changes at once.',onWriteError:onError
  });
  // Firestore queues local writes immediately. Keep the existing immediate
  // preview; authoritative listener snapshots still reconcile remote edits.
  if(saved&&!replica){
    sharedActivities=next.map(item=>({...item}));
    overlayPrivateFavorites();broadcast({library:true});
  }
  return saved;
}
function watchPersonal(uid,epoch,streamEpoch=dataStreamEpoch){
  const collections=[['weightEntries','weights'],['waterEntries','waters'],['foodEntries','foodEntries'],['exerciseEntries','activityDays'],['dailyTotals','stepDays']];
  for(const [name,key] of collections){
    const records=new Map();privateDocumentMaps.set(name,records);
    const positions=new Map(),stepPositions=new Map(),noomPositions=new Map();
    const isValidDaily=row=>/^\d{4}-\d{2}-\d{2}$/.test(row.date||'');
    const stepRecord=row=>isValidDaily(row)&&Number.isInteger(row.steps)&&row.steps>=0&&row.steps<=100000&&row.source==='health_connect'&&typeof row.complete==='boolean';
    const noomRecord=row=>isValidDaily(row)&&!!row.noom&&typeof row.noom==='object'&&!Array.isArray(row.noom);
    const stop=resilientSnapshot(sdkStore.collection(db,'users',uid,name),{includeMetadataChanges:true},(snapshot,full)=>{
      if(epoch!==authEpoch||streamEpoch!==dataStreamEpoch)return;
      // docChanges contains only changed records. Metadata-only notifications
      // never copy the whole collection or invalidate the chart.
      const changes=full?reconcileChanges(records,snapshot):snapshot.docChanges({includeMetadataChanges:false});
      const affected=applyDocumentChanges(records,changes);
      const ready=snapshot.metadata.localReady!==undefined?snapshot.metadata.localReady:(snapshot.docs.length>0||!snapshot.metadata.fromCache);
      const firstLoad=ready&&!state[key+'Loaded'];
      if(ready)state[key+'Loaded']=true;
      const serverReadyChanged=notePrivateServer(key,snapshot.metadata.fromCache);
      const fromCacheChanged=state.privateFromCache!==snapshot.metadata.fromCache;
      state.privateFromCache=snapshot.metadata.fromCache;
      const pendingKey=key+'Pending';
      const pendingChanged=state[pendingKey]!==snapshot.metadata.hasPendingWrites;
      state[pendingKey]=snapshot.metadata.hasPendingWrites;
      state.privatePending=privateWritesPending(state);
      if(changes.length){
        if(name==='dailyTotals'){
          applyRecordProjection(state.stepDays,stepPositions,changes,stepRecord);
          applyRecordProjection(state.noomDays,noomPositions,changes,noomRecord);
        }else applyRecordProjection(state[key],positions,changes);
      }
      if(changes.length||firstLoad)broadcast({graphDates:[...affected],graphKind:name});
      else if(fromCacheChanged||pendingChanged||serverReadyChanged)broadcast();
    },error=>handleAccountStreamError(error,epoch,streamEpoch));
    if(name==='weightEntries')stopWeights=stop;else if(name==='waterEntries')stopWaters=stop;else if(name==='foodEntries')stopFoodEntries=stop;else if(name==='exerciseEntries')stopActivities=stop;else stopSteps=stop;
  }
  stopTargets=resilientSnapshot(sdkStore.doc(db,'users',uid,'settings','targets'),
    {includeMetadataChanges:true},snapshot=>{
      if(epoch!==authEpoch||streamEpoch!==dataStreamEpoch)return;
      const values=snapshot.data()||{};
      const nextTargets=Object.fromEntries(['weight','water','steps','protein','fibre'].map(k=>
        [k,Number.isFinite(values[k])&&values[k]>0?values[k]:null]));
      nextTargets.goalIntensity=['gentle','moderate','strong'].includes(values.goalIntensity)
        ?values.goalIntensity:'moderate';
      const details=values.details||{};
      const nextDetails={
        dateOfBirth:typeof details.dateOfBirth==='string'&&isValidDateOfBirth(details.dateOfBirth)?details.dateOfBirth:null,
        heightCm:Number.isFinite(details.heightCm)&&details.heightCm>=80&&details.heightCm<=250?details.heightCm:null,
        sex:['female','male'].includes(details.sex)?details.sex:null
      };
      const ready=snapshot.metadata.localReady===true||snapshot.exists()||!snapshot.metadata.fromCache;
      const threshold=Number.isFinite(values.waterFavouriteThreshold)&&values.waterFavouriteThreshold>=0?values.waterFavouriteThreshold:100;
      const graphDays=Number.isInteger(values.defaultGraphDays)&&values.defaultGraphDays>=7&&values.defaultGraphDays<=3650?values.defaultGraphDays:100;
      const configurationChanged=ready&&(threshold!==state.waterFavouriteThreshold||graphDays!==state.defaultGraphDays);
      if(ready){state.waterFavouriteThreshold=threshold;state.defaultGraphDays=graphDays;}
      const changed=ready&&(!state.targetsLoaded||JSON.stringify(nextTargets)!==JSON.stringify(state.targets)||
        JSON.stringify(nextDetails)!==JSON.stringify(state.details));
      const serverReadyChanged=notePrivateServer('targets',snapshot.metadata.fromCache);
      const metadataChanged=state.targetsFromCache!==snapshot.metadata.fromCache||
        state.targetsPending!==snapshot.metadata.hasPendingWrites;
      if(ready){state.targets=nextTargets;state.details=nextDetails;state.targetsLoaded=true;}
      state.targetsFromCache=snapshot.metadata.fromCache;
      state.targetsPending=snapshot.metadata.hasPendingWrites;
      state.privatePending=privateWritesPending(state);
      if(changed)broadcast({graphAll:true,graphKind:'targets'});
      else if(metadataChanged||configurationChanged||serverReadyChanged)broadcast();
    },error=>handleAccountStreamError(error,epoch,streamEpoch));
}
function watchMeasureTypes(epoch,streamEpoch){
  stopMeasureTypes=resilientSnapshot(sdkStore.doc(db,'sharedSettings','measureTypes'),{includeMetadataChanges:true},snapshot=>{
    if(epoch!==authEpoch||streamEpoch!==dataStreamEpoch)return;
    if(snapshot.metadata.localReady===true||snapshot.exists()||!snapshot.metadata.fromCache){
      state.measureTypes=resolveMeasureTypes(snapshot.exists()?snapshot.data().overrides:{});
      state.measureTypesLoaded=true;
    }
    state.measureTypesPending=snapshot.metadata.hasPendingWrites;
    state.measureTypesError='';broadcast();
  },error=>{if(epoch===authEpoch&&streamEpoch===dataStreamEpoch){state.measureTypesError=friendly(error);broadcast();}},{reportError:false});
}
function changeMeasureType(oldName,newName){
  requireMembership();
  if(!state.measureTypesLoaded||state.measureTypesError)throw new Error('Shared measure types are not available.');
  const overrides=measureTypeChange(state.measureTypes,oldName,newName);
  if(!Object.keys(overrides).length)return false;
  const name=newName===null?null:String(newName).trim();
  overrides.order=oldName===null?[...state.measureTypes,name]:state.measureTypes.flatMap(n=>n!==oldName?[n]:name===null?[]:[name]);
  return writeMeasureTypes(overrides);
}
function writeMeasureTypes(overrides){
  trackWrite(sdkStore.setDoc(sdkStore.doc(db,'sharedSettings','measureTypes'),{overrides},{merge:true}),error=>{state.measureTypesError=error;broadcast();});
  return true;
}
function reorderMeasureTypes(order){
  requireMembership();
  if(!state.measureTypesLoaded||state.measureTypesError)throw new Error('Shared measure types are not available.');
  return writeMeasureTypes({order:measureTypeOrder(state.measureTypes,order)});
}
function saveWaterFavouriteThreshold(value){
  requireMembership();
  if(!state.targetsLoaded)throw new Error('Personal settings have not finished loading.');
  if(!Number.isFinite(value)||value<0)throw new Error('Enter a non-negative threshold.');
  trackWrite(sdkStore.setDoc(sdkStore.doc(db,'users',state.uid,'settings','targets'),{waterFavouriteThreshold:value},{merge:true}));
  return true;
}
function saveDefaultGraphDays(value){
  requireMembership();
  if(!state.targetsLoaded)throw new Error('Personal settings have not finished loading.');
  if(!Number.isInteger(value)||value<7||value>3650)throw new Error('Enter between 7 and 3650 calendar days.');
  trackWrite(sdkStore.setDoc(sdkStore.doc(db,'users',state.uid,'settings','targets'),{defaultGraphDays:value},{merge:true}));
  return true;
}
function watchFoods(uid,epoch){
  const streamEpoch=dataStreamEpoch;
  stopFoods=resilientSnapshot(sdkStore.collection(db,'approvedFoods'),{includeMetadataChanges:true},(snapshot,full)=>{
    if(epoch!==authEpoch||streamEpoch!==dataStreamEpoch)return;
    const next=reconcileLibrary(sharedFoods,snapshot,full,state.initialRemoteFoods);
    const changed=next!==null;
    const statusChanged=state.foodsFromCache!==snapshot.metadata.fromCache||state.pending!==snapshot.metadata.hasPendingWrites;
    if(changed){sharedFoods=next;overlayPrivateFavorites();}
    state.foodsFromCache=snapshot.metadata.fromCache;
    state.pending=snapshot.metadata.hasPendingWrites;
    state.initialRemoteFoods=snapshot.metadata.localReady!==undefined?(snapshot.metadata.localReady||snapshot.size>0):true;
    const modeChanged=state.mode!=='connected'&&!replica;
    if(modeChanged)state.mode='connected';
    if(changed)broadcast({library:true});else if(statusChanged||modeChanged)broadcast();
  },error=>handleAccountStreamError(error,epoch,streamEpoch));
  stopActivityLibrary=resilientSnapshot(sdkStore.collection(db,'approvedActivities'),{includeMetadataChanges:true},(snapshot,full)=>{
    if(epoch!==authEpoch||streamEpoch!==dataStreamEpoch)return;
    const next=reconcileLibrary(sharedActivities,snapshot,full,state.activityLibraryLoaded);
    const changed=next!==null;
    const statusChanged=state.activityLibraryFromCache!==snapshot.metadata.fromCache||
      state.activityLibraryPending!==snapshot.metadata.hasPendingWrites;
    if(changed){sharedActivities=next;overlayPrivateFavorites();}
    state.activityLibraryLoaded=snapshot.metadata.localReady!==undefined?(snapshot.metadata.localReady||snapshot.size>0):true;
    state.activityLibraryFromCache=snapshot.metadata.fromCache;
    state.activityLibraryPending=snapshot.metadata.hasPendingWrites;
    if(changed)broadcast({library:true});else if(statusChanged)broadcast();
  },error=>handleAccountStreamError(error,epoch,streamEpoch));
  watchPersonal(uid,epoch,streamEpoch);
  watchFavorites(uid,epoch,streamEpoch);
  watchMeasureTypes(epoch,streamEpoch);
}
function accessDenied(error){return ['permission-denied','unauthenticated'].includes(error?.code);}
function revokeMembership(error=''){
  clearLocalIdentity(state.uid);
  if(state.mode==='not-authorized'&&!stopFoods)return;
  stopAccountSubscriptions();
  const identity={uid:state.uid,email:state.email,displayName:state.displayName};
  clearAccount();Object.assign(state,identity);
  state.mode='not-authorized';state.error=error;
  // The UID can remain the same on revocation: invalidate the diaries and
  // graph explicitly rather than relying on account-change detection.
  broadcast({graphAll:true,library:true});
}
function handleAccountStreamError(error,epoch,streamEpoch){
  if(epoch!==authEpoch||streamEpoch!==dataStreamEpoch||!accessDenied(error))return;
  // These required account paths use the existing membership/owner rules.
  // Access denial is not a network error. Fail closed and recheck membership
  // from the server before starting a new set of account subscriptions.
  const uid=state.uid;
  revokeMembership(friendly(error));
  try{stopMember?.()}catch{}
  stopMember=null;
  if(membershipRetry!==null)clearTimeout(membershipRetry);
  membershipRetry=setTimeout(()=>{
    membershipRetry=null;
    if(epoch===authEpoch&&state.uid===uid)watchMembership(uid,epoch);
  },Math.min(60000,1000*2**Math.min(accessFailures++,6)));
}
function watchMembership(uid,epoch){
  const membershipStore=remoteStore||sdkStore;
  stopMember=resilientSnapshot(membershipStore.doc(db,'members',uid),{includeMetadataChanges:true},membership=>{
    if(epoch!==authEpoch)return;
    if(!membership.exists()||membership.data().active!==true){
      // An inconclusive cache response is not a server decision.
      if(!membership.metadata.fromCache)revokeMembership();
      return;
    }
    // Never reinstate revoked access from a stale cached membership.
    if(state.mode==='not-authorized'&&membership.metadata.fromCache)return;
    if(localDatabase){
      if(state.mode==='not-authorized'&&membership.metadata.fromCache)return;
      if(replica?.uid===uid){setRemoteAccess(!membership.metadata.fromCache||remoteAllowed);syncStatus(remoteAllowed?'connected':'checking-membership');}
      else if(!membership.metadata.fromCache)activateLocal({uid,email:state.email,displayName:state.displayName},epoch,true);
      return;
    }
    if(!stopFoods){
      if(state.mode==='not-authorized'){state.mode='checking-membership';state.error='';broadcast();}
      watchFoods(uid,epoch);
    }
  },error=>{
    if(epoch===authEpoch&&accessDenied(error))revokeMembership(friendly(error));
  },{store:membershipStore});
}
function locallyAuthorised(uid){
  try{return JSON.parse(localStorage.getItem('piechartLocalAccountV1')||'null')?.uid===uid;}
  catch{return false;}
}
function handleAuthUser(user){
  if(localDatabase){handleLocalAuthUser(user);return;}
  if(user&&state.uid===user.uid){
    // A repeated notification for the same identity is not a new session.
    const email=user.email||'',displayName=user.displayName||'';
    if(state.email!==email||state.displayName!==displayName){state.email=email;state.displayName=displayName;broadcast();}
    return;
  }
  if(!user&&!state.uid&&state.mode==='signed-out')return;
  ++authEpoch;const epoch=authEpoch;
  stopSubscriptions();clearAccount();accessFailures=0;
  if(!user){setMode('signed-out');return;}
  state.uid=user.uid;state.email=user.email||'';state.displayName=user.displayName||'';
  setMode('checking-membership');watchMembership(user.uid,epoch);
  if(locallyAuthorised(user.uid)&&!stopFoods&&state.mode!=='not-authorized')watchFoods(user.uid,epoch);
}
async function activateLocal(identity,epoch,confirmed=false){
  if(localActivation?.uid===identity.uid)return localActivation.task;
  const ticket={uid:identity.uid};localActivation=ticket;
  ticket.task=(async()=>{
    let next,lastPending=-1;
    try{
      next=await AccountReplica.open({storage:localDatabase,uid:identity.uid,
        channel:typeof BroadcastChannel==='function'?new BroadcastChannel('PieChartLocalRecordsV1'):null,
        locks:navigator.locks||null,journal:localStorage,
        onError:error=>{if(replica===next)reportLocalError(error);},
        onStatus:()=>{if(replica===next){const ready=['weightsLoaded','watersLoaded','foodEntriesLoaded','activityDaysLoaded','stepDaysLoaded','targetsLoaded'].every(k=>state[k]===true);if(ready!==state.localHistoryReady||lastPending!==next.pending){state.localHistoryReady=ready;lastPending=next.pending;broadcast();}}}
      });
      if(epoch!==authEpoch||localActivation!==ticket||(!confirmed&&(retainedIdentity()?.uid!==identity.uid||explicitlySignedOut()))||(confirmed&&explicitlySignedOut())){next.close();return false;}
      replica=next;sdkStore=replica.api;Object.assign(state,{uid:identity.uid,email:identity.email||'',displayName:identity.displayName||''});
      state.localRecordsReady=true;state.mode='connected';state.syncStatus=confirmed?'connected':'connecting';state.error='';
      saveLocalIdentity();
      // Every UI-facing collection is restored through its normal adapter
      // subscription. These synchronous local snapshots need no Firebase SDK.
      watchFoods(identity.uid,epoch);
      state.localHistoryReady=['weightsLoaded','watersLoaded','foodEntriesLoaded','activityDaysLoaded','stepDaysLoaded','targetsLoaded'].every(k=>state[k]===true);
      broadcast();
      if(confirmed)setRemoteAccess(true);
      return true;
    }catch(error){if(epoch===authEpoch){next?.close();state.error='Unable to open saved records: '+friendly(error);broadcast();}return false;}
    finally{if(localActivation===ticket)localActivation=null;}
  })();return ticket.task;
}
function handleLocalAuthUser(user){
  if(!user){
    // A remote credential may have expired or be missing. An established
    // local account remains usable; only explicit local sign-out or confirmed
    // loss of membership removes its authority.
    if(replica){try{stopMember?.();}catch{}stopMember=null;replica.disconnect();remoteAllowed=false;syncStatus('sign-in-required');return;}
    if(state.mode==='not-authorized')return;
    if(state.uid){++authEpoch;stopSubscriptions();clearAccount();}
    setMode('signed-out');return;
  }
  if(explicitlySignedOut()&&!replica){setMode('signed-out');return;}
  if(replica?.uid===user.uid){
    Object.assign(state,{email:user.email||'',displayName:user.displayName||''});saveLocalIdentity();
    if(!stopMember){syncStatus('checking-membership');watchMembership(user.uid,authEpoch);}
    return;
  }
  if(state.uid===user.uid&&stopMember)return;
  if(replica&&hasUnsyncedWrites()){syncStatus('sign-in-required','Reconnect the saved Google account before switching; changes are waiting to sync.');replica.disconnect();remoteAllowed=false;sdkAuth.signOut(auth).catch(reportLocalError);return;}
  const previous=state.uid;
  ++authEpoch;const epoch=authEpoch;stopSubscriptions();clearAccount();accessFailures=0;
  if(previous)clearLocalIdentity(previous);
  state.uid=user.uid;state.email=user.email||'';state.displayName=user.displayName||'';
  setMode('checking-membership');watchMembership(user.uid,epoch);
}
async function initialize(){
  if(remoteInitTask)return remoteInitTask;
  if(!replica)setMode('connecting');else syncStatus('connecting');
  remoteInitTask=(async()=>{
    try{
      const base='https://www.gstatic.com/firebasejs/13.3.0/';
      const [core,authLib,storeLib]=await Promise.all([
        import(base+'firebase-app.js'),import(base+'firebase-auth.js'),import(base+'firebase-firestore.js')]);
      sdkAuth=authLib;remoteStore=storeLib;if(!replica)sdkStore=storeLib;
      app=core.initializeApp(firebaseConfig);auth=authLib.getAuth(app);
      // Preserve the existing Firestore durable queue, including mutations
      // already queued by an older installed release. The app's local replica
      // is the primary store; this cache is used only by the remote transport.
      db=storeLib.initializeFirestore(app,{localCache:storeLib.persistentLocalCache({cacheSizeBytes:storeLib.CACHE_SIZE_UNLIMITED,tabManager:storeLib.persistentMultipleTabManager()})});
      authLib.onAuthStateChanged(auth,handleAuthUser,error=>{if(replica)syncStatus('sign-in-required',friendly(error));else{state.error=friendly(error);broadcast();}});
    }catch(error){
      if(replica)syncStatus('error',friendly(error));else setMode('error',friendly(error));
      remoteInitTask=null;
      if(remoteRetry===null)remoteRetry=setTimeout(()=>{remoteRetry=null;if(navigator.onLine)initialize();},15000);
    }
  })();return remoteInitTask;
}
async function signIn(){
  if(!state.configured)throw new Error('Firebase has not been configured.');
  if(!auth){await initialize();if(!auth)throw new Error('Firebase is unavailable. Local records remain available.');}
  try{state.error='';try{localStorage.removeItem(LOCAL_SIGNOUT_KEY)}catch{}await sdkAuth.signInWithPopup(auth,new sdkAuth.GoogleAuthProvider());}
  catch(error){state.error=friendly(error);broadcast();throw new Error(state.error);}
}
async function signOut(){
  if(hasUnsyncedWrites())throw new Error('Changes are waiting to sync. Reconnect before signing out.');
  if(localDatabase){
    clearLocalIdentity(state.uid,true);++authEpoch;stopSubscriptions();clearAccount();setMode('signed-out');
  }
  if(auth)await sdkAuth.signOut(auth);
}
async function bootstrapLocal(){
  localLoading=true;
  try{
    localDatabase=await openLocalDatabase(indexedDB);
    const identity=retainedIdentity();
    if(identity?.uid&&typeof identity.uid==='string'&&!explicitlySignedOut())await activateLocal(identity,authEpoch);
  }catch(error){state.error='Device-local record storage unavailable: '+friendly(error);broadcast();}
  finally{localLoading=false;broadcast();window.dispatchEvent(new Event('piechart-local-ready'));}
  if(configured)initialize();
}
function validateFoodEntry(payload){
  if(typeof payload.itemId!=='string'||!payload.itemId||typeof payload.name!=='string'||!payload.name||
     !Number.isFinite(payload.quantity)||payload.quantity<=0||payload.quantity>100000||
     !Number.isFinite(payload.waterMl)||payload.waterMl<0||payload.waterMl>100000||
     !['Food Item','Dish','Meal'].includes(payload.type)||
     !['g','mL','whole'].includes(payload.unit)||
     !['calories','protein','carbs','fats','fibre','energyKj'].every(k=>Number.isFinite(payload.nutrition?.[k])&&payload.nutrition[k]>=0))
    throw new Error('Invalid food record.');
  const basis=payload.snapshotBasis;
  if(basis!==undefined&&(!basis||!Number.isFinite(basis.quantity)||basis.quantity<=0||
     !Number.isFinite(basis.waterMl)||basis.waterMl<0||
     !['calories','protein','carbs','fats','fibre','energyKj'].every(k=>Number.isFinite(basis.nutrition?.[k])&&basis.nutrition[k]>=0)))
    throw new Error('Invalid original serving measurements.');
}
function createPrivateEntry(collection,record,{onWriteError=null}={}){
  requireMembership();
  if(!['weightEntries','waterEntries','foodEntries'].includes(collection))throw new Error('Unsupported private record.');
  const id=crypto.randomUUID();
  const payload={...record,id,createdAt:new Date().toISOString()};
  if(!/^\d{4}-\d{2}-\d{2}$/.test(payload.date))throw new Error('Invalid local record date.');
  if(collection==='weightEntries'&&(!Number.isFinite(payload.kg)||payload.kg<20||payload.kg>400))throw new Error('Invalid weight.');
  if(collection==='waterEntries'&&(!Number.isInteger(payload.ml)||payload.ml<=0||payload.ml>10000))throw new Error('Invalid water amount.');
  if(collection==='foodEntries')validateFoodEntry(payload);
  trackWrite(sdkStore.setDoc(sdkStore.doc(db,'users',state.uid,collection,id),payload),onWriteError);
  return id;
}
function recordWeight(date,kg){return createPrivateEntry('weightEntries',{date,kg});}
// Private-event deletion is the same owner-only operation for recorded food,
// weight, and activity. Keep each public wrapper for a stable UI API.
function deletePrivateEntry(collection,key,id,label){
  requireMembership();
  if(typeof id!=='string'||!state[key].some(e=>e.id===id))
    throw new Error(label+' record not found.');
  trackWrite(sdkStore.deleteDoc(sdkStore.doc(db,'users',state.uid,collection,id)));
  return true;
}
function deleteWeight(id){return deletePrivateEntry('weightEntries','weights',id,'Weight');}
function deleteFoodEntry(id){return deletePrivateEntry('foodEntries','foodEntries',id,'Food entry');}
function deleteWaterEntry(id){return deletePrivateEntry('waterEntries','waters',id,'Water');}
// Each newly-recorded glass of water is a Food Item consumption, not a second
// independent water counter. Old waterEntries are read-only history and remain counted.
function recordFood(date,entry,options){
  return createPrivateEntry('foodEntries',{date,...entry},options);
}
// Edit the original private diary record, preserving its nutrition snapshot,
// identity and creation timestamp. The same validation applies as on recording.
function updateFoodEntry(id,changes){
  requireMembership();
  const entry=state.foodEntries.find(e=>e.id===id);
  if(!entry)throw new Error('Food entry not found in this account.');
  if(!changes||Object.keys(changes).some(k=>!['date','quantity','nutrition','waterMl','snapshotBasis'].includes(k)))
    throw new Error('Only date, quantity, nutrition and water can be edited.');
  const updated={...entry,...changes};
  if(typeof updated.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(updated.date)||
     !Number.isFinite(Date.parse(updated.date+'T00:00:00Z'))||
     new Date(updated.date+'T00:00:00Z').toISOString().slice(0,10)!==updated.date)
    throw new Error('Invalid food entry date.');
  validateFoodEntry(updated);
  const task=sdkStore.updateDoc(sdkStore.doc(db,'users',state.uid,'foodEntries',id),{
    ...changes,updatedAt:new Date().toISOString()
  });
  trackWrite(task);
  return true;
}
function recordWater(date,ml,waterFood,options){
  if(!Number.isInteger(ml)||ml<=0||ml>10000)throw new Error('Invalid water amount.');
  if(!waterFood||waterFood.type!=='Food Item'||String(waterFood.name).trim().toLowerCase()!=='water')
    throw new Error('Add a Food Item named Water to the shared library first.');
  if(waterFood.baseUnit&&waterFood.baseUnit!=='mL')
    throw new Error('The Water Food Item must have Values per 100 set to Millilitres.');
  const values=waterFood.values||{};
  const exact={};
  for(const k of ['calories','protein','carbs','fats','fibre']){
    if(!Number.isFinite(values[k])||values[k]<0)throw new Error('The Water Food Item has incomplete nutrition.');
    exact[k]=values[k]*ml/100;
  }
  exact.energyKj=(Number.isFinite(values.energyKj)?values.energyKj:values.calories*4.184)*ml/100;
  const nutrition=Object.fromEntries(Object.entries(exact).map(([k,v])=>[k,Math.round(v*100)/100]));
  // Use the exact shared Food Item hydration rule used when recording Water as
  // an ordinary serving. Never override an explicitly configured percentage.
  const attributedPer100=window.PieChartShared?.waterPer100?.(waterFood);
  if(!Number.isFinite(attributedPer100))throw new Error('Unable to calculate Water contribution.');
  const waterMl=Math.round(attributedPer100*ml)/100;
  return recordFood(date,{itemId:waterFood.id,name:waterFood.name,type:'Food Item',unit:'mL',
    quantity:ml,waterMl,nutrition,
    snapshotBasis:{quantity:ml,nutrition:exact,waterMl:attributedPer100*ml/100},
    source:'water-shortcut'},options);
}
// Owner-private logged exercise. Existing deployed Firestore rules already allow
// users/{uid}/exerciseEntries; no rule or data migration is needed.
function checkActivityEntry(input){
  if(!input||typeof input!=='object'||!LIBRARY_ACTIVITY_TYPES.includes(input.type)||
     typeof input.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(input.date)||
     !Number.isFinite(Date.parse(input.date+'T00:00:00Z'))||
     new Date(input.date+'T00:00:00Z').toISOString().slice(0,10)!==input.date||
     input.date>new Date().toLocaleDateString('sv-SE'))throw new Error('Check the activity date and type.');
  const minutes=input.minutes??null,distanceKm=input.distanceKm??null,stepsCount=input.stepsCount??null;
  if(!validOptionalNumber(minutes,.1,720)||!validOptionalNumber(distanceKm,.01,1000)||
     !validOptionalNumber(stepsCount,1,100000)||
     (minutes===null&&distanceKm===null&&stepsCount===null)||
     !Number.isFinite(input.mets)||input.mets<1||input.mets>23||
     !validOptionalNumber(input.netKcalPerKg,0,2000)||
     !['light','moderate','vigorous'].includes(input.intensity||'moderate'))
      throw new Error('Enter valid time, distance, or steps.');
  const origin=input.stepOrigin||'none',relation=input.stepRelation||'none';
  if(!['none','manual','estimated'].includes(origin)||!['none','included','additional'].includes(relation)||
     !Number.isInteger(input.stepsIncluded)||input.stepsIncluded<0||input.stepsIncluded>100000||
     (origin==='none'&&relation!=='none')||(origin!=='none'&&relation==='none')||
     (relation==='none'&&input.stepsIncluded!==0)||
     (relation!=='none'&&input.stepsIncluded<=0))throw new Error('Confirm whether activity steps are additional to Health Connect.');
  return {date:input.date,type:input.type,name:String(input.name||input.type).trim().slice(0,160),
    libraryId:typeof input.libraryId==='string'?input.libraryId:'',
    minutes,distanceKm,stepsCount,
    intensity:input.intensity||'moderate',mets:input.mets,
    netKcalPerKg:input.netKcalPerKg??null,
    stepOrigin:origin,stepRelation:relation,
    stepOverlap:relation!=='none',stepsIncluded:input.stepsIncluded};
}
function saveActivity(input,id=null){
  requireMembership();
  const record=checkActivityEntry(input);
  if(id!==null&&(typeof id!=='string'||!/^[a-zA-Z0-9_-]{5,128}$/.test(id)))throw new Error('Invalid activity record.');
  const identifier=id||crypto.randomUUID();
  const existing=id?state.activityDays.find(r=>r.id===id):null;
  if(id&&!existing)throw new Error('Activity not found in this account.');
  const payload={...record,id:identifier,
    createdAt:existing?.createdAt||new Date().toISOString(),updatedAt:new Date().toISOString()};
  trackWrite(sdkStore.setDoc(sdkStore.doc(db,'users',state.uid,'exerciseEntries',identifier),payload));
  return identifier;
}
function deleteActivity(id){
  if(typeof id!=='string'||!/^[a-zA-Z0-9_-]{5,128}$/.test(id))throw new Error('Activity not found in this account.');
  return deletePrivateEntry('exerciseEntries','activityDays',id,'Activity');
}
const TARGET_LIMITS={weight:[20,400],water:[.1,15],steps:[1,100000],protein:[1,1000],fibre:[1,300]};
// Date of birth and stature are stored in the account-private settings document.
// No age, calorie budget, or activity level is guessed from missing fields.
function isValidDateOfBirth(value){
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const [year,month,day]=value.split('-').map(Number);
  const date=new Date(year,month-1,day);
  const today=new Date();
  return year>=1900&&date.getFullYear()===year&&date.getMonth()===month-1&&date.getDate()===day&&
    date.getTime()<=new Date(today.getFullYear(),today.getMonth(),today.getDate()).getTime();
}
function cleanDetails(values){
  if(!values||typeof values!=='object'||Object.keys(values).some(k=>!['dateOfBirth','heightCm','sex'].includes(k)))
    throw new Error('Invalid personal details.');
  const {dateOfBirth=null,heightCm=null,sex=null}=values;
  if(dateOfBirth!==null&&!isValidDateOfBirth(dateOfBirth))throw new Error('Check the date of birth.');
  if(heightCm!==null&&(typeof heightCm!=='number'||!Number.isFinite(heightCm)||heightCm<80||heightCm>250))
    throw new Error('Check the height.');
  if(sex!==null&&!['female','male'].includes(sex))throw new Error('Check the sex used for the energy estimate.');
  return {dateOfBirth,heightCm,sex};
}
function cleanTargets(values){
  if(!values||typeof values!=='object'||Object.keys(values).some(k=>k!=='goalIntensity'&&!Object.hasOwn(TARGET_LIMITS,k)))
    throw new Error('Invalid target fields.');
  const clean={};
  for(const [key,value] of Object.entries(values)){
    if(key==='goalIntensity'){
      if(!['gentle','moderate','strong'].includes(value))throw new Error('Choose a valid goal intensity.');
      clean.goalIntensity=value;
      continue;
    }
    if(value===null){clean[key]=null;continue;}
    const [min,max]=TARGET_LIMITS[key];
    if(typeof value!=='number'||!Number.isFinite(value)||value<min||value>max||
       (key==='steps'&&!Number.isInteger(value)))throw new Error('Invalid '+key+' target.');
    clean[key]=value;
  }
  return clean;
}
function saveDetailsAndTargets(values){
  requireMembership();
  if(!state.targetsLoaded)throw new Error('Details & Targets have not finished loading. Reconnect before editing them.');
  const targets=cleanTargets(values?.targets);
  const details=cleanDetails(values?.details);
  // Same settings/targets document and owner-only rules as previous releases.
  // Single atomic write avoids saving only half a form.
  const task=sdkStore.setDoc(sdkStore.doc(db,'users',state.uid,'settings','targets'),
    {...targets,details},{merge:true});
  trackWrite(task);
  return true;
}

window.addEventListener('online',()=>{state.online=true;replica?.retry();if(configured&&!auth)initialize();broadcast()});
window.addEventListener('storage',event=>{
  if(localDatabase&&(event.key===LOCAL_ACCOUNT_KEY||event.key===LOCAL_SIGNOUT_KEY||event.key===null)&&(replica||localActivation)&&retainedIdentity()?.uid!==(replica?.uid||localActivation?.uid)){
    ++authEpoch;stopSubscriptions();clearAccount();setMode('signed-out');
  }
});
window.addEventListener('offline',()=>{state.online=false;broadcast()});
// The release monitor must not refresh during a queued Firestore write,
// including the interval before a metadata snapshot reports it.
function hasUnsyncedWrites(){
  return localLoading||!!replica?.pending||state.pending||state.activityLibraryPending||state.measureTypesPending||state.privatePending||pendingWritesForCurrentAccount();
}
function retrySync(){state.error='';replica?.retry();if(configured&&!auth)initialize();broadcast();}
window.PieChartDB={state,retrySync,get localLoading(){return localLoading;},hasUnsyncedWrites,subscribe,signIn,signOut,changeMeasureType,reorderMeasureTypes,saveWaterFavouriteThreshold,saveDefaultGraphDays,saveFavorite,saveFoodChanges,saveActivityLibraryChanges,recordWeight,deleteWeight,recordWater,deleteWaterEntry,recordFood,updateFoodEntry,deleteFoodEntry,saveActivity,deleteActivity,saveDetailsAndTargets};
broadcast();
if(configured){if(typeof indexedDB!=='undefined')bootstrapLocal();else initialize();}
