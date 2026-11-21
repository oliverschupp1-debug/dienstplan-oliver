import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAppStore } from '../store/useAppStore';
import { useStations } from '../hooks/useStations';
import { supabase } from '../lib/supabaseClient';
import { assignmentsChanged } from '../events';
import { createModelResolver, type ModelVersion } from '../utils/shiftModels';
import { normalizeTime } from '../utils/time';
import type { StationShiftModel } from '../shiftModelsDefault';
import TimeInput from './TimeInput';
import './ShiftModelAdmin.css';
const groups = { weekdays: 'Montag bis Freitag', saturday: 'Samstag', sunday: 'Sonntag', holiday: 'Feiertage' };
type DayKind = keyof StationShiftModel;
type AdminData = { revision: string; versions: ModelVersion[]; protected_days: string[] };
function editable(model: StationShiftModel): StationShiftModel {
  return Object.fromEntries(Object.entries(model).map(([k,rows]) => [k, rows.map(s => ({...s,start:normalizeTime(s.start)??'',end:normalizeTime(s.end)??''}))])) as StationShiftModel;
}
export default function ShiftModelAdmin() {
  const role = useAppStore(s => s.role);
  const { stations } = useStations();
  const [station, setStation] = useState('seelbach');
  const [date, setDate] = useState('2027-01-01');
  const [data,setData] = useState<AdminData|null>(null);
  const [model,setModel] = useState<StationShiftModel|null>(null);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState('');
  const [refresh,setRefresh] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setData(null); setModel(null); setMessage('');
    if (role !== 'admin') return;
    supabase.rpc('schedule_model_admin',{p_station:station}).then(({data,error}) => {
      if (cancelled) return;
      if(error) {setMessage(error.message);return;}
      const state = data as AdminData;
      setData(state); setModel(editable(createModelResolver(state.versions,[])(station,date)));
    });
    return () => {cancelled=true;};
  },[station,role,refresh]);
  if (role !== 'admin') return <p>Nur der Admin darf Schichtmodelle verwalten. <Link to="/">Zum Dienstplan</Link></p>;
  const protectedDays = data?.protected_days.filter(d=>d>=date)??[];
  const update = (kind:DayKind,index:number,field:string,value:string) => setModel(m=>m && ({...m,[kind]:m[kind].map((s,i)=>i===index?{...s,[field]:value}:s)}));
  async function save() {
    if(!model||!data||busy)return;
    try {
      if(!date)throw new Error('Bitte ein Gültigkeitsdatum wählen.');
      const normalized = Object.fromEntries(Object.entries(model).map(([kind,rows])=>[kind,rows.map(s=>{
        if(!s.name.trim())throw new Error('Bitte jeder Schicht einen Namen geben.');
        if(!s.start.trim()&&!s.end.trim())return {...s,name:s.name.trim(),start:'',end:''};
        const start=normalizeTime(s.start),end=normalizeTime(s.end);
        if(!start||!end||start===end)throw new Error('Bitte gültige, unterschiedliche Uhrzeiten eingeben. Für freie Zeiten beide Felder leeren.');
        return {name:s.name.trim(),start,end};
      })])) as StationShiftModel;
      if(!window.confirm(`Schichtmodell für ${stations.find(s=>s.id===station)?.name??station} ab ${date} speichern?\nBereits geplante Tage behalten ihre bisherigen Modelle und Overrides. Das neue Modell gilt nur für noch ungeplante Tage.`))return;
      setBusy(true); setMessage('');
      const result=await supabase.rpc('schedule_model_save',{p_station:station,p_valid_from:date,p_model:normalized,p_revision:data.revision});
      if(result.error)throw new Error(result.error.message);
      const latest=await supabase.rpc('schedule_model_admin',{p_station:station});
      if(latest.error)throw new Error('Gespeichert. Bitte neu laden, um den aktuellen Stand zu sehen.');
      setData(latest.data);setModel(normalized);assignmentsChanged();
      setMessage(`Gespeichert. ${result.data.protected_days} bereits geplante Tage ab diesem Datum bleiben unverändert.`);
    }catch(e){setMessage(e instanceof Error?e.message:'Speichern fehlgeschlagen.');}
    finally{setBusy(false);}
  }
  return <main className="model-admin">
    <Link to="/">← Zum Dienstplan</Link><h1>Schichtmodelle</h1>
    <p>Neue Modelle gelten ab ihrem Gültigkeitsdatum für noch ungeplante Tage. Sobald ein Tag geplant wurde, behält er sein Modell dauerhaft. Einzelne Anpassungen erfolgen weiterhin über Overrides.</p>
    <fieldset disabled={busy}>
      <label>Station<select value={station} onChange={e=>setStation(e.target.value)}>{stations.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      <label>Gültig ab<input type="date" value={date} onChange={e=>setDate(e.target.value)} /></label>
      <button type="button" disabled={!data||!date} onClick={()=>data&&setModel(editable(createModelResolver(data.versions,[])(station,date)))}>Vorlage für dieses Datum laden</button>
      <button type="button" onClick={()=>setRefresh(n=>n+1)}>Gespeicherten Stand neu laden</button>
    </fieldset>
    {message&&<p role="status">{message}</p>}
    {!data&&!message&&<p>Lade gespeicherte Modelle…</p>}
    {data&&<details><summary>Gespeicherte Versionen ({data.versions.length}) · {protectedDays.length} geschützte Tage ab {date}</summary>
      <ul>{data.versions.map(v=><li key={v.id}>Ab {v.valid_from} · Version {v.version_no}</li>)}</ul>
      <p>Bei gleichem Gültigkeitsdatum gilt für ungeplante Tage die neueste Version.</p>
      {protectedDays.length>0&&<p>Geschützte Tage: {protectedDays.join(', ')}</p>}
    </details>}
    {model&&<fieldset disabled={busy||!data}>
      {(Object.keys(groups) as DayKind[]).map(kind=><section key={kind}><h2>{groups[kind]}</h2>
        {model[kind].length===0&&<p>Keine regulären Schichten.</p>}
        {model[kind].map((s,i)=><div className="model-shift" key={i}>
          <label>Schicht<input value={s.name} maxLength={80} onChange={e=>update(kind,i,'name',e.target.value)}/></label>
          <label>Start<TimeInput aria-label={`${groups[kind]} ${s.name} Start`} value={s.start} onChange={v=>update(kind,i,'start',v)}/></label>
          <label>Ende<TimeInput aria-label={`${groups[kind]} ${s.name} Ende`} value={s.end} onChange={v=>update(kind,i,'end',v)}/></label>
          <button type="button" onClick={()=>setModel({...model,[kind]:model[kind].filter((_,n)=>n!==i)})}>Schicht entfernen</button>
        </div>)}
        <button type="button" onClick={()=>setModel({...model,[kind]:[...model[kind],{name:'',start:'',end:''}]})}>+ Schicht hinzufügen</button>
      </section>)}
      <p>Beide Zeitfelder leer bedeutet „Zeit frei wählbar“. Eine Endzeit vor der Startzeit bedeutet eine Schicht über Mitternacht. Feiertage haben Vorrang vor Wochentagen.</p>
      <button type="button" onClick={save}>{busy?'Speichert…':'Neue Version speichern'}</button>
    </fieldset>}
  </main>;
}
