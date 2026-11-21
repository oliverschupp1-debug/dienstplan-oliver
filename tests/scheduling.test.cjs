const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const cache = new Map();
function load(file) {
  file=path.resolve(file); if(cache.has(file)) return cache.get(file);
  const exports={}; cache.set(file,exports);
  const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  new Function('exports','require',code)(exports,s=>load(path.resolve(path.dirname(file),s+'.ts'))); return exports;
}
const {normalizeTime,durationHours}=load('src/utils/time.ts');
const {calculateHoursForAssignments}=load('src/utils/hoursUtils.ts');
const {calculateMonthlyHours}=load('src/utils/monthlyHours.ts');
const {readRows}=load('src/lib/readRows.ts');
test('compact, legacy, padded and database clock formats',()=> {
 for(const [input,expected] of [['815','08:15'],['530','05:30'],['21','21:00'],['1300','13:00'],['5:30','05:30'],['05:30:00','05:30'],['0','00:00'],['2359','23:59']])assert.equal(normalizeTime(input),expected,input);
 for(const input of ['2560','2400','12:60','24','-1','8:5','abc','','12345','12:00:30'])assert.equal(normalizeTime(input),null,input);
});
test('overnight and invalid durations',()=> {assert.equal(durationHours('22','530'),7.5);assert.equal(durationHours('2560','12'),0);});
test('override times work independently of base shift and author role',()=> {
 for(const shift_name of ['Früh','Sonstige','Ersatz 1'])assert.equal(calculateHoursForAssignments('seelbach',[{station_id:'seelbach',date:'2026-12-14',shift_name,override_start_time:'5:30',override_end_time:'13:00:00'}]),7.5);
});
test('monthly totals include standalone overrides and count a dual representation once',()=> {
 const employees=[{id:'e',name:'Test',station_id:'seelbach'}];
 const days=[{id:'d',date:'2026-12-14',station_id:'seelbach'}];
 const shifts=[{override_id:'d',name:'Früh',start_time:'5:30',end_time:'13:00',employee:'Test'}];
 const assignments=[{id:'a',date:'2026-12-14',station_id:'seelbach',shift_name:'Früh',employee_id:'e'}];
 assert.equal(calculateMonthlyHours(employees,assignments,days,shifts).e,7.5);
 assert.equal(calculateMonthlyHours(employees,[],days,shifts).e,7.5);
 assert.equal(calculateMonthlyHours(employees,assignments,[],[]).e,6.5);
 assert.equal(calculateMonthlyHours(employees,[],[],[]).e,undefined);
});
test('all pages loaded and a failed page never becomes a partial total',async()=> {
 const rows=Array.from({length:1201},(_,id)=>({id}));
 assert.equal((await readRows({range:async(a,b)=>({data:rows.slice(a,b+1),error:null})})).length,1201);
 await assert.rejects(readRows({range:async(a,b)=>a?{data:null,error:{message:'failed'}}:{data:rows.slice(a,b+1),error:null}}),/failed/);
});
if(process.env.DECEMBER_AUDIT) test('December snapshot: removal on 14 December changes the total by 7.50',()=> {
 const x=JSON.parse(fs.readFileSync(process.env.DECEMBER_AUDIT,'utf8'));
 const id='745e485b-a8f7-431e-a122-361d782a69f9';const e=[{id,name:'Kirsten Bissels',station_id:'seelbach'}];
 const total=calculateMonthlyHours(e,x.december_assignments,x.december_overrides,x.december_shifts)[id];
 const after=calculateMonthlyHours(e,x.december_assignments.filter(a=>a.employee_id!==id||a.date!=='2026-12-14'),x.december_overrides,x.december_shifts)[id];
 assert.equal(total,157.5);assert.equal(after,150);console.log({decemberHours:total,afterSimulatedRemoval:after});
});
const {createModelResolver}=load('src/utils/shiftModels.ts');
const {getShiftModelForStation}=load('src/shiftModelsDefault.ts');
test('dated model resolution protects planned days, year boundary and all day kinds',()=>{
 const old=getShiftModelForStation('seelbach');
 const next=structuredClone(old);next.weekdays=[{name:'Früh',start:'05:30',end:'13:00'},{name:'Mittel',start:'13:00',end:'18:00'},{name:'Spät',start:'18:00',end:'21:30'}];
 const versions=[{id:'a',version_no:1,station_id:'seelbach',valid_from:'0001-01-01',model:old},{id:'b',version_no:2,station_id:'seelbach',valid_from:'2027-01-01',model:next}];
 const resolve=createModelResolver(versions,[{station_id:'seelbach',date:'2027-01-05',model:old}]);
 assert.deepEqual(resolve('seelbach','2026-12-31'),old);
 assert.deepEqual(resolve('seelbach','2027-01-04'),next);
 assert.deepEqual(resolve('seelbach','2027-01-05'),old);
 const hours=(date,shift_name='Früh')=>calculateHoursForAssignments('seelbach',[{station_id:'seelbach',date,shift_name}],resolve);
 assert.equal(hours('2026-12-31'),6.5);assert.equal(hours('2027-01-04'),7.5);assert.equal(hours('2027-01-05'),6.5);
 assert.equal(hours('2027-01-01'),4.5);assert.equal(hours('2027-01-02'),4.5);assert.equal(hours('2027-01-03'),4.5);
 assert.equal(hours('2027-01-04','Spät'),3.5);
 const revised=structuredClone(next);revised.weekdays[0].end='14:00';
 const latest=createModelResolver([...versions,{id:'c',version_no:3,station_id:'seelbach',valid_from:'2027-01-01',model:revised}],[{station_id:'seelbach',date:'2027-01-05',model:old}]);
 assert.equal(latest('seelbach','2027-01-04').weekdays[0].end,'14:00');assert.deepEqual(latest('seelbach','2027-01-05'),old);
 assert.throws(()=>resolve('other','2027-01-04'));
});
