'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../app.js'),'utf8');
function load(initial=[]){
  const values=new Map(initial);
  const ctx=vm.createContext({document:{addEventListener(){}},localStorage:{
    getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)}});
  vm.runInContext(source,ctx);
  return {ctx,values,run:expr=>vm.runInContext(expr,ctx)};
}
const valid=()=>({version:1,id:'abc',revision:2,status:'running',targetTime:'07:30',startTimestamp:1000,taskStartTimestamp:2000,
  deadlineMs:3600000,currentTaskIdx:1,tasks:[{id:'a',name:'朝',emoji:'🍚',color:'#FF9A76',minutes:1},{id:'b',name:'次',emoji:'🎒',color:'#123456',minutes:2}],
  taskResults:[{id:'a',name:'朝',emoji:'🍚',planned:60,actual:1}],voiceEnabled:false,spokenFlags:{w5:true},finishedAt:null});
test('validate checkpoint structure, order, timestamps and completed state',()=>{
  const {ctx,run}=load();ctx.input=valid();assert.equal(run('validateRoutine(input).currentTaskIdx'),1);
  for(const patch of [{version:2},{revision:0},{currentTaskIdx:2},{taskStartTimestamp:0},{deadlineMs:0},{targetTime:'99:99'},
    {spokenFlags:{unknown:true}},{taskResults:[]},{finishedAt:5000},{tasks:[valid().tasks[0],valid().tasks[0]]}]){
    ctx.input={...valid(),...patch};assert.equal(run('validateRoutine(input)'),null,JSON.stringify(patch));
  }
  ctx.input={...valid(),status:'completed',finishedAt:5000,currentTaskIdx:2,
    taskResults:[...valid().taskResults,{id:'b',name:'次',emoji:'🎒',planned:120,actual:3}]};
  assert.equal(run('validateRoutine(input).status'),'completed');
});
test('history idempotence and corrupt history is never silently overwritten',()=>{
  const {ctx,values,run}=load([['asa_history','[{ "date": "2026-12-28", "routineId": "one" }]']]);
  ctx.entry={date:'2026-12-28',routineId:'one'};run('saveHistory(entry)');assert.equal(JSON.parse(values.get('asa_history')).length,1);
  values.set('asa_history','damaged bytes');assert.throws(()=>run('saveHistory(entry)'));assert.equal(values.get('asa_history'),'damaged bytes');
});
