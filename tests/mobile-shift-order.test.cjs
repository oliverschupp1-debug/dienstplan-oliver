const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
let overrides = {}, model, selectedDay = null;
const people = [{id:'e', name:'Testperson'}];
const mocks = {
  react: {...React, useState: initial => [initial === null ? selectedDay : initial, () => {}]},
  '../useAssignments': {useAssignments: () => ({assignments: ['Früh','Mittel','Spät','Zusatz'].map(shift_name => ({id:shift_name, date:iso, station_id:station, shift_name, employee_id:'e'}))})},
  '../useOverrides': {useOverrides: () => ({overrides})},
  '../store/useShiftModels': {useShiftModels: fn => fn({resolve: () => model})},
  '../hooks/useEmployees': {useEmployees: () => ({employees:people})},
  '../store/useAppStore': {useAppStore: fn => fn({employeeId:'e'})},
};
function load(file) {
 file = path.resolve(file);
 const exports = {};
 const code = ts.transpileModule(fs.readFileSync(file,'utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2022, jsx:ts.JsxEmit.ReactJSX}}).outputText;
 new Function('exports','require',code)(exports, s => s.endsWith('.css') ? {} : mocks[s] || (s.startsWith('.') ? load(path.resolve(path.dirname(file),s+'.ts')) : require(s)));
 return exports;
}
const {sortDisplayShifts} = load('src/utils/sortDisplayShifts.ts');
const {getShiftModelForStation} = load('src/shiftModelsDefault.ts');
const Month = load('src/mobile/MobileMonthViewEmployee.tsx').default;
const Today = load('src/mobile/MobileTodayViewEmployee.tsx').default;
const date = new Date(2026,11,1,12);
const NativeDate = Date;
global.Date = class extends NativeDate { constructor(...args) {super(...(args.length ? args : [date.getTime()]));} };
let iso = '2026-12-01', station = 'seelbach';
const shifts = [
 {name:'Mittel', start:'13:00',end:'18:00',employee:'Testperson'},
 {name:'Spät',start:'18:00',end:'21:30',employee:'Testperson'},
 {name:'Früh',start:'05:30',end:'13:00',employee:'Testperson'},
 {name:'Zusatz',start:'10:00',end:'12:00',employee:'Testperson'},
];
test('effective override times, additional shifts, ties, unknown times and immutability', () => {
 const input = Object.freeze(shifts.map(x => Object.freeze({...x})));
 assert.deepEqual(sortDisplayShifts(input).map(x=>x.name), ['Früh','Zusatz','Mittel','Spät']);
 assert.deepEqual(input.map(x=>x.name), ['Mittel','Spät','Früh','Zusatz']);
 const moved = shifts.map(x => x.name === 'Spät' ? {...x,start:'4:00'} : x);
 assert.equal(sortDisplayShifts(moved)[0].name,'Spät');
 const ties = [{name:'B',start:'530',end:'12:00'}, {name:'A',start:'05:30:00',end:'12:00'}, {name:'C',start:'5:30',end:'11:00'}, {name:'Offen',start:'frei',end:''}];
 assert.deepEqual(sortDisplayShifts(ties).map(x=>x.name), ['C','A','B','Offen']);
 assert.deepEqual(sortDisplayShifts([...ties].reverse()),sortDisplayShifts(ties));
});
test('all station models and day types retain their data and sort chronologically', () => {
 for(const id of ['seelbach','wilnsdorf','lindenberg']) for(const kind of ['weekdays','saturday','sunday','holiday']) {
  const input = getShiftModelForStation(id)[kind].reverse();
  const before = JSON.stringify(input);
  const sorted = sortDisplayShifts(input);
  const {timeMinutes} = load('src/utils/time.ts');
  const starts = sorted.map(x=>timeMinutes(x.start) ?? 1440);
  assert.deepEqual(starts,[...starts].sort((a,b)=>a-b),`${id}/${kind}`);
  assert.equal(JSON.stringify(input),before);
  assert.equal(sorted.length,input.length);
 }
});
test('actual mobile components: month, day detail and today use sorted overrides at every station', () => {
 for(station of ['seelbach','wilnsdorf','lindenberg']) {
  model = getShiftModelForStation(station);
  overrides = {[iso]:shifts}; selectedDay = {iso,date,day:1};
  const html = renderToStaticMarkup(React.createElement(Month,{stationName:station, employees:people}));
  const detail = html.slice(html.indexOf('mobile-day-detail-shifts'));
  const names = [...detail.matchAll(/<strong>(.*?)<\/strong>/g)].map(x=>x[1]);
  assert.deepEqual(names,['Früh','Zusatz','Mittel','Spät']);
  const dayCell = html.match(/<button[^>]*>[\s\S]*?mobile-month-day">1<\/div>([\s\S]*?)<\/button>/)[1];
  assert.deepEqual([...dayCell.matchAll(/<strong>(.*?)<\/strong>/g)].map(x=>x[1]),['F','F','Z','Z','M','M','S','S']);
  const today = renderToStaticMarkup(React.createElement(Today,{stationName:station,employees:people,onOpenMonth:()=>{}}));
  assert.deepEqual([...today.matchAll(/<strong>(.*?)<\/strong>/g)].map(x=>x[1]),names);
  if(process.env.MOBILE_PREVIEW && station === 'seelbach') {
   const css = fs.readFileSync('src/mobile/MobileMonthView.css','utf8');
   fs.writeFileSync(process.env.MOBILE_PREVIEW,`<html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{font-family:Arial;background:#101820;color:white}${css}</style>${html}</html>`);
  }
 }
});
