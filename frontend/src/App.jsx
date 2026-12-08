import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { BrowserRouter, Navigate, NavLink, Route, Routes, useNavigate } from 'react-router-dom'
import axios from 'axios'
import { io } from 'socket.io-client'
import QRCode from 'qrcode'
import { Html5QrcodeScanner } from 'html5-qrcode'
import { CircleMarker, MapContainer, TileLayer, Popup } from 'react-leaflet'
import {
  Bell, Box, CircleDollarSign, ClipboardCheck, FileWarning, LayoutDashboard,
  Leaf, LogOut, Menu, PackagePlus, Recycle, Settings, ShieldCheck, Truck, UserRound, Users, X
} from 'lucide-react'

const API_URL = import.meta.env.VITE_API_URL || (import.meta.env.DEV ? 'http://localhost:5000/api' : '/api')
const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || (import.meta.env.DEV ? 'http://localhost:5000' : window.location.origin)

const api = axios.create({ baseURL: API_URL })
api.interceptors.request.use(config => {
  const token = localStorage.getItem('ewaylink_token')
  if (token) config.headers.Authorization = `Bearer ${token}`
  return config
})
api.interceptors.response.use(response => response, error => {
  if (error.response?.status === 401 && localStorage.getItem('ewaylink_token')) {
    localStorage.removeItem('ewaylink_token')
    localStorage.removeItem('ewaylink_user')
    window.location.assign('/login')
  }
  return Promise.reject(error)
})

function Logo({ compact=false }) {
  return <div className="brand"><span className="brand-mark"><Leaf size={compact?18:21}/></span>{!compact&&<span>E-WayLink</span>}</div>
}

function MediaLink({url,label='View image'}){
  const [preview,setPreview]=useState('');const [error,setError]=useState('')
  useEffect(()=>()=>{if(preview)URL.revokeObjectURL(preview)},[preview])
  if(/^https?:/.test(url))return <a href={url} target="_blank" rel="noreferrer">{label}</a>
  const open=async()=>{try{const filename=url.split('/').pop();const response=await api.get(`/media/${encodeURIComponent(filename)}`,{responseType:'blob'});setPreview(URL.createObjectURL(response.data));setError('')}catch(e){setError(e.response?.data?.message||'Cannot open this evidence image')}}
  return <><button type="button" className="link-btn" onClick={open}>{label}</button>{error&&<small className="error-copy">{error}</small>}{preview&&<div className="media-overlay" role="dialog" aria-modal="true" aria-label="Evidence image preview"><button className="btn secondary" onClick={()=>setPreview('')}>Close</button><img src={preview} alt="Uploaded evidence"/></div>}</>
}

function Landing() {
  const navigate=useNavigate()
  return <main className="landing">
    <nav className="landing-nav">
      <Logo/>
      <div className="nav-actions"><button className="btn ghost" onClick={()=>navigate('/login')}>Log in</button><button className="btn primary" onClick={()=>navigate('/register')}>Get started</button></div>
    </nav>
    <section className="hero-section">
      <div>
        <div className="eyebrow"><span/> Circular waste marketplace</div>
        <h1>Small waste lots.<br/><em>Shared value.</em></h1>
        <p>E-WayLink connects local collectors with verified recyclers, pooling compatible nearby material until it reaches the right recycler.</p>
        <div className="hero-actions"><button className="btn primary large" onClick={()=>navigate('/register')}>Join the network <Recycle size={18}/></button><button className="btn text" onClick={()=>document.querySelector('.how')?.scrollIntoView({behavior:'smooth'})}>See how it works</button></div>
        <div className="trust-row"><b>Trusted, local</b><span>Verified recyclers</span><span>QR-verified handover</span></div>
      </div>
      <div className="hero-visual">
        <div className="map-card">
          <div className="map-grid"/>
          <span className="route route-a"/><span className="route route-b"/>
          <div className="map-pin collector-pin"><UserRound size={16}/></div>
          <div className="map-pin collector-pin two"><UserRound size={16}/></div>
          <div className="map-pin recycler-pin"><Recycle size={18}/></div>
          <div className="cluster-card"><span><PackageIcon/> Paper cluster</span><strong>300 kg</strong><small>MOQ reached</small></div>
        </div>
      </div>
    </section>
    <section className="how">
      <div className="section-heading"><span>01 / The process</span><h2>From collection to circularity.</h2></div>
      <div className="process-grid">
        {[['1','List your lot','Collectors add material, weight and location.'],['2','Create a cluster','Compatible nearby lots are pooled within 3 km.'],['3','Accept a verified offer','Recyclers review the cluster and confirm terms.'],['4','Handover & payment','QR verification, dual weights and digital payment close the loop.']].map(([n,t,d])=><article key={n}><span>{n}</span><h3>{t}</h3><p>{d}</p></article>)}
      </div>
    </section>
  </main>
}
function PackageIcon(){return <Box size={15}/>}

function AuthPage({ register=false }) {
  const navigate=useNavigate()
  const [form,setForm]=useState({name:'',email:'',phone:'',password:'',role:'collector',businessName:''})
  const [error,setError]=useState('')
  const [loading,setLoading]=useState(false)
  const submit=async(e)=>{
    e.preventDefault();setError('');setLoading(true)
    try{
      if(register){
        await api.post('/auth/register',form)
        navigate('/login')
      }else{
        const {data}=await api.post('/auth/login',{email:form.email,password:form.password})
        localStorage.setItem('ewaylink_token',data.token);localStorage.setItem('ewaylink_user',JSON.stringify(data.user))
        navigate(`/${data.user.role}`)
      }
    }catch(err){setError(err.response?.data?.message||'Unable to continue')}
    finally{setLoading(false)}
  }
  return <main className="auth-page"><div className="auth-side"><Logo/><div><div className="eyebrow"><span/> Better material movement</div><h2>Every lot can become something useful again.</h2></div><p>Secure role-based access for collectors, recyclers and platform administrators.</p></div>
    <div className="auth-main"><button className="back-link" onClick={()=>navigate('/')}>← Back to website</button><form className="auth-form" onSubmit={submit}>
      <h1>{register?'Create your account':'Welcome back'}</h1><p>{register?'Join the E-WayLink network.':'Log in to manage your recycling activity.'}</p>
      {error&&<div className="alert error">{error}</div>}
      {register&&<><label>Full name<input value={form.name} onChange={e=>setForm({...form,name:e.target.value})} required/></label><label>Phone<input value={form.phone} onChange={e=>setForm({...form,phone:e.target.value})} required/></label><label>I am a<select value={form.role} onChange={e=>setForm({...form,role:e.target.value})}><option value="collector">Collector</option><option value="recycler">Recycler</option></select></label>{form.role==='recycler'&&<label>Business name<input value={form.businessName} onChange={e=>setForm({...form,businessName:e.target.value})} required/></label>}</>}
      <label>Email address<input type="email" value={form.email} onChange={e=>setForm({...form,email:e.target.value})} required/></label><label>Password<input type="password" value={form.password} onChange={e=>setForm({...form,password:e.target.value})} required/></label>
      <button className="btn primary full" disabled={loading}>{loading?'Please wait…':register?'Create account':'Log in'}</button>
      <button type="button" className="auth-switch" onClick={()=>navigate(register?'/login':'/register')}>{register?'Already have an account? Log in':'New to E-WayLink? Create account'}</button>
    </form></div>
  </main>
}

function Protected({children,roles}){
  const token=localStorage.getItem('ewaylink_token');const raw=localStorage.getItem('ewaylink_user');const user=raw?JSON.parse(raw):null
  if(!token||!user)return <Navigate to="/login" replace/>
  if(roles&&!roles.includes(user.role))return <Navigate to={`/${user.role}`} replace/>
  return children
}

function Shell({children,title,subtitle}) {
  const [open,setOpen]=useState(false);const [notifications,setNotifications]=useState([]);const [notificationError,setNotificationError]=useState('');const navigate=useNavigate()
  const user=JSON.parse(localStorage.getItem('ewaylink_user')||'{}')
  useEffect(()=>{
    api.get('/lots/notifications').then(r=>setNotifications(r.data)).catch(()=>{})
    const socket=io(SOCKET_URL,{auth:{token:localStorage.getItem('ewaylink_token')}})
    socket.on('notification',n=>setNotifications(v=>[{...n,is_read:false,created_at:new Date().toISOString()},...v]))
    return ()=>socket.disconnect()
  },[])
  const links={
    collector:[[ '/collector','Overview',LayoutDashboard],['/collector/lots','My waste lots',PackagePlus],['/collector/clusters','Clusters & offers',Users],['/collector/pickups','Pickup & QR',Truck],['/collector/payments','Payments',CircleDollarSign],['/collector/disputes','Disputes',FileWarning],['/collector/settings','Profile & settings',Settings]],
    recycler:[['/recycler','Overview',LayoutDashboard],['/recycler/requirements','Requirements',ClipboardCheck],['/recycler/offers','Cluster offers',Recycle],['/recycler/pickups','Pickup & verification',Truck],['/recycler/payments','Payments',CircleDollarSign],['/recycler/profile','Business profile',Settings],['/recycler/settings','Account settings',UserRound]],
    admin:[['/admin','Overview',LayoutDashboard],['/admin/recyclers','Recycler verification',ShieldCheck],['/admin/users','User management',Users],['/admin/clusters','Clusters',Box],['/admin/transactions','Transactions',CircleDollarSign],['/admin/disputes','Dispute review',FileWarning],['/admin/settings','Profile & settings',Settings]]
  }[user.role]||[]
  const markRead=async()=>{try{await api.post('/lots/notifications/read');setNotifications(v=>v.map(n=>({...n,is_read:true})));setNotificationError('')}catch(error){setNotificationError(error.response?.data?.message||'Could not update notifications')}}
  const logout=()=>{localStorage.removeItem('ewaylink_token');localStorage.removeItem('ewaylink_user');navigate('/')}
  return <div className="app-shell"><aside className={open?'sidebar open':'sidebar'}><div className="sidebar-head"><Logo/><button className="icon-btn close" onClick={()=>setOpen(false)}><X size={18}/></button></div><nav>{links.map(([to,label,Icon])=><NavLink key={to} to={to} end={to===`/${user.role}`}><Icon size={18}/><span>{label}</span></NavLink>)}</nav><div className="sidebar-footer"><div className="avatar">{user.name?.[0]||'U'}</div><div><strong>{user.name}</strong><span>{user.role}</span></div><button className="icon-btn" onClick={logout}><LogOut size={17}/></button></div></aside>
    <section className="workspace"><header className="topbar"><button className="icon-btn menu" onClick={()=>setOpen(true)}><Menu size={20}/></button><div><h1>{title}</h1>{subtitle&&<p>{subtitle}</p>}</div><div className="top-actions"><button className="icon-btn notification" aria-label="Mark notifications as read" onClick={markRead}><Bell size={19}/>{notifications.some(n=>!n.is_read)&&<i/>}</button><div className="top-avatar">{user.name?.[0]||'U'}</div></div></header><main className="page">{notificationError&&<div className="alert error">{notificationError}</div>}{children}</main></section>
  </div>
}

function Stat({label,value,icon:Icon,trend}){return <article className="stat-card"><div className="stat-icon"><Icon size={19}/></div><div><span>{label}</span><strong>{value}</strong></div>{trend&&<small>{trend}</small>}</article>}

function CollectorDashboard(){
  const [lots,setLots]=useState([]);const [clusters,setClusters]=useState([]);const [notifications,setNotifications]=useState([])
  useEffect(()=>{Promise.all([api.get('/lots/mine'),api.get('/lots/clusters/mine'),api.get('/lots/notifications')]).then(([a,b,c])=>{setLots(a.data);setClusters(b.data);setNotifications(c.data)}).catch(()=>{})},[])
  const weight=lots.reduce((s,l)=>s+Number(l.estimated_weight_kg||0),0)
  return <><div className="stats-grid"><Stat label="Waste lots" value={lots.length} icon={PackagePlus}/><Stat label="Estimated weight" value={`${weight} kg`} icon={Box}/><Stat label="Active clusters" value={clusters.filter(c=>c.status!=='completed').length} icon={Users}/><Stat label="Notifications" value={notifications.filter(n=>!n.is_read).length} icon={Bell}/></div>
  <div className="dashboard-grid"><section className="panel"><div className="panel-head"><div><span>Recent activity</span><h2>Your waste lots</h2></div><NavLink className="btn secondary" to="/collector/lots/new">Add lot</NavLink></div><LotTable lots={lots.slice(0,5)}/></section><section className="panel"><div className="panel-head"><div><span>Live updates</span><h2>Notifications</h2></div></div><NotificationList items={notifications.slice(0,6)}/></section></div></>
}

function LotTable({lots=[]}){if(!lots.length)return <Empty icon={PackagePlus} title="No waste lots yet" text="Add your first recyclable waste lot."/>;return <div className="table-wrap"><table><thead><tr><th>Material</th><th>Grade</th><th>Weight</th><th>Status</th></tr></thead><tbody>{lots.map(l=><tr key={l.id}><td><b>{l.material_name}</b></td><td>{l.quality_grade}</td><td>{l.estimated_weight_kg} kg</td><td><Status value={l.status}/></td></tr>)}</tbody></table></div>}
function Empty({icon:Icon,title,text}){return <div className="empty"><span><Icon size={22}/></span><h3>{title}</h3><p>{text}</p></div>}
function Status({value}){return <span className={`status ${String(value).replaceAll('_','-')}`}>{value}</span>}
function NotificationList({items=[]}){if(!items.length)return <Empty icon={Bell} title="All caught up" text="New activity will appear here."/>;return <div className="notification-list">{items.map(n=><article key={n.id||n.title+n.created_at}><span className="dot"/><div><strong>{n.title}</strong><p>{n.message}</p></div></article>)}</div>}

function AddLot(){
  const [materials,setMaterials]=useState([]);const [form,setForm]=useState({materialId:'',qualityGrade:'clean',estimatedWeightKg:'',latitude:'',longitude:'',address:'',photo:null,aiSuggestedCategory:''})
  const [voice,setVoice]=useState('');const [voiceResult,setVoiceResult]=useState(null);const [message,setMessage]=useState('');const [locating,setLocating]=useState(false);const [classifying,setClassifying]=useState(false);const [suggestion,setSuggestion]=useState(null);const [voiceLanguage,setVoiceLanguage]=useState('ta-IN');const [listening,setListening]=useState(false)
  const manualEdits=useRef({materialId:false,estimatedWeightKg:false,qualityGrade:false});const recognitionRef=useRef(null);const lastTranscript=useRef('')
  useEffect(()=>{api.get('/lots/materials').then(r=>setMaterials(r.data)).catch(()=>{})},[])
  useEffect(()=>()=>recognitionRef.current?.abort(),[])
  const extractVoice=async text=>{
    setVoice(text)
    try{
      const {data}=await api.post('/lots/voice/parse',{text})
      setVoiceResult(data)
      const detected=data.extracted||{}
      let availableMaterials=materials
      if(!availableMaterials.length){const result=await api.get('/lots/materials');availableMaterials=result.data;setMaterials(result.data)}
      const material=availableMaterials.find(item=>item.name===detected.material)
      setForm(current=>({
        ...current,
        ...(!manualEdits.current.materialId&&material?{materialId:String(material.id),aiSuggestedCategory:''}:{}),
        ...(!manualEdits.current.estimatedWeightKg&&detected.quantityKg!==null&&detected.quantityKg!==undefined?{estimatedWeightKg:String(detected.quantityKg)}:{}),
        ...(!manualEdits.current.qualityGrade&&detected.qualityGrade?{qualityGrade:detected.qualityGrade}:{})
      }))
      setMessage(data.message)
    }catch(error){setVoiceResult(null);setMessage(error.response?.data?.message||'Could not extract the spoken details. Enter material and weight manually.')}
  }
  const getLocation=()=>{
    if(!navigator.geolocation){setMessage('Location is unavailable in this browser. Enter coordinates manually.');return}
    setLocating(true)
    navigator.geolocation.getCurrentPosition(
      p=>{setForm(f=>({...f,latitude:p.coords.latitude,longitude:p.coords.longitude}));setLocating(false)},
      ()=>{setLocating(false);setMessage('Location permission was not available. Enter coordinates manually.')}
    )
  }
  const startVoice=()=>{
    const SpeechRecognition=window.SpeechRecognition||window.webkitSpeechRecognition
    if(!SpeechRecognition){setMessage('Voice recognition is unavailable. Enter the lot details manually.');return}
    lastTranscript.current=''
    const recognition=new SpeechRecognition();recognition.lang=voiceLanguage;recognition.interimResults=true;recognition.continuous=false
    recognitionRef.current=recognition
    recognition.onresult=event=>{
      const text=Array.from(event.results).filter(result=>result.isFinal).map(result=>result[0].transcript).join(' ').trim()
      if(text&&text!==lastTranscript.current){lastTranscript.current=text;extractVoice(text)}
    }
    recognition.onerror=event=>{
      const errors={'not-allowed':'Microphone access was denied. Allow microphone access or type your details.','no-speech':'No speech was detected. Try again or type your details.','audio-capture':'No microphone was found. Type your details instead.'}
      setMessage(errors[event.error]||'Speech recognition could not complete. Try again or type your details.')
    }
    recognition.onend=()=>{setListening(false);recognitionRef.current=null}
    try{recognition.start();setListening(true);setMessage('Listening… Speak your material and weight.')}
    catch{setListening(false);setMessage('Speech recognition could not start. Type your details instead.')}
  }
  const classifyPhoto=async()=>{
    if(!form.photo){setMessage('Select a waste photo first');return}
    const body=new FormData();body.append('photo',form.photo);setClassifying(true);setMessage('')
    try{const r=await api.post('/lots/classify',body);setSuggestion(r.data.suggestion);setMessage(r.data.message)}
    catch(e){setSuggestion(null);setMessage(e.response?.data?.message||'Image suggestion is unavailable. Select a category manually.')}
    finally{setClassifying(false)}
  }
  const useSuggestion=()=>{const material=materials.find(m=>m.name===suggestion);if(material){manualEdits.current.materialId=true;setForm(f=>({...f,materialId:material.id,aiSuggestedCategory:suggestion}))}}
  const understandTypedVoice=async()=>{if(!voice.trim()){setMessage('Type what material and weight you have first.');return}await extractVoice(voice)}
  const submit=async(e)=>{e.preventDefault();setMessage('');
    const data=new FormData();Object.entries(form).forEach(([k,v])=>{if(v!==null&&v!==''&&k==='photo')data.append('photo',v);else if(v!==null&&v!==''&&k!=='photo')data.append(k,v)})
    try{await api.post('/lots',data);setMessage('Waste lot created successfully.');setForm({materialId:'',qualityGrade:'clean',estimatedWeightKg:'',latitude:'',longitude:'',address:'',photo:null,aiSuggestedCategory:''});manualEdits.current={materialId:false,estimatedWeightKg:false,qualityGrade:false};setVoice('');setVoiceResult(null)}catch(e){setMessage(e.response?.data?.message||'Could not create waste lot')}
  }
  return <div className="form-layout"><form className="panel form-panel" onSubmit={submit}><div className="panel-head"><div><span>New listing</span><h2>Waste lot details</h2></div></div>
    {message&&<div className={`alert ${/(could not|unavailable|not configured|permission|failed|select a|error)/i.test(message)?'error':'success'}`}>{message}</div>}
    <section className="voice-preview" aria-live="polite"><b>Lot details preview</b><span>Material: {materials.find(item=>String(item.id)===String(form.materialId))?.name||'Not selected'}</span><span>Approximate weight: {form.estimatedWeightKg?`${form.estimatedWeightKg} kg`:'Not added yet'}</span><span>Quality: {form.qualityGrade||'Not selected'}</span><span>Location: {form.address|| (form.latitude&&form.longitude?`${form.latitude}, ${form.longitude}`:'Not added yet')}</span><span>Photo: {form.photo?.name||'Not uploaded yet'}</span></section>
    <div className="form-grid"><label>Material category<select value={form.materialId} onChange={e=>{manualEdits.current.materialId=true;setForm({...form,materialId:e.target.value,aiSuggestedCategory:''})}} required><option value="">Select material</option>{materials.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select></label><label>Quality grade<select value={form.qualityGrade} onChange={e=>{manualEdits.current.qualityGrade=true;setForm({...form,qualityGrade:e.target.value})}}><option value="clean">Clean</option><option value="sorted">Sorted</option><option value="mixed">Mixed</option><option value="contaminated">Contaminated</option></select></label><label>Approximate weight (kg)<input type="number" min="0.1" step="0.1" value={form.estimatedWeightKg} onChange={e=>{manualEdits.current.estimatedWeightKg=true;setForm({...form,estimatedWeightKg:e.target.value})}} required/></label><label>Address<input value={form.address} onChange={e=>setForm({...form,address:e.target.value})}/></label></div>
    <div className="location-row"><label>Latitude<input type="number" step="any" value={form.latitude} onChange={e=>setForm({...form,latitude:e.target.value})} required/></label><label>Longitude<input type="number" step="any" value={form.longitude} onChange={e=>setForm({...form,longitude:e.target.value})} required/></label><button type="button" className="btn secondary" onClick={getLocation}>{locating?'Locating…':'Use my location'}</button></div>
    <label>Waste photo<input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" onChange={e=>{setSuggestion(null);setForm({...form,photo:e.target.files[0],aiSuggestedCategory:''})}}/></label><div className="photo-actions"><button type="button" className="btn secondary" disabled={!form.photo||classifying} onClick={classifyPhoto}>{classifying?'Checking photo…':'Suggest material from photo'}</button>{suggestion&&<div className="suggestion-row"><span>AI suggestion: <b>{suggestion}</b> · not a weight estimate</span><button type="button" className="link-btn" onClick={useSuggestion}>Use suggestion</button></div>}</div>
    <button className="btn primary" type="submit">Create waste lot</button>
  </form><aside className="panel voice-panel"><div className="panel-head"><div><span>Tamil / Tanglish / English</span><h2>Voice assistant</h2></div></div><label>Recognition language<select value={voiceLanguage} onChange={e=>setVoiceLanguage(e.target.value)}><option value="ta-IN">Tamil (India)</option><option value="en-IN">English (India)</option></select></label><button className="voice-button" type="button" disabled={listening} onClick={startVoice}><span><MicIcon/></span>{listening?'Listening…':'Speak now'}</button><div className="text-voice"><label>Or type what you have<input value={voice} onChange={e=>setVoice(e.target.value)} placeholder="En kitta 2.5 kg paper irukku"/></label><button className="btn secondary" type="button" onClick={understandTypedVoice}>Understand text</button></div>{voiceResult&&<div className="voice-result" aria-live="polite"><b>Extracted details</b><p>Material: {voiceResult.extracted.material?`${voiceResult.extracted.material} ✓`:'Not detected — select manually.'}</p><p>Quantity: {voiceResult.extracted.quantityKg!==null&&voiceResult.extracted.quantityKg!==undefined?`${voiceResult.extracted.quantityKg} kg ✓`:'Not detected — enter manually.'}</p>{voiceResult.extracted.qualityGrade&&<p>Quality: {voiceResult.extracted.qualityGrade} ✓</p>}<small>Detected details are filled into the form when those fields have not been manually edited. Review them before submitting.</small></div>}</aside></div>
}
function MicIcon(){return <span style={{fontSize:20}}>●</span>}

function SimpleLots(){
  const [lots,setLots]=useState([]);useEffect(()=>{api.get('/lots/mine').then(r=>setLots(r.data)).catch(()=>{})},[])
  return <section className="panel"><div className="panel-head"><div><span>Inventory</span><h2>My waste lots</h2></div><NavLink className="btn primary" to="/collector/lots/new">Add waste lot</NavLink></div><LotTable lots={lots}/></section>
}
function CollectorClusters(){
  const [clusters,setClusters]=useState([]);const [offers,setOffers]=useState([]);const [alternatives,setAlternatives]=useState([]);const [error,setError]=useState('');const [loading,setLoading]=useState(false)
  const load=async()=>{try{const [c,o,a]=await Promise.all([api.get('/lots/clusters/mine'),api.get('/lots/offers/mine'),api.get('/lots/alternative-offers/mine')]);setClusters(c.data);setOffers(o.data);setAlternatives(a.data);setError('')}catch(e){setError(e.response?.data?.message||'Could not load cluster matches')}}
  useEffect(()=>{load()},[])
  const rebuild=async()=>{setLoading(true);try{await api.post('/lots/cluster/rebuild');await load()}catch(e){setError(e.response?.data?.message||'Could not rebuild compatible clusters')}finally{setLoading(false)}}
  const confirmAlternative=async(offerId,decision)=>{try{await api.post(`/lots/alternative-offers/${offerId}/confirm`,{decision});await load()}catch(e){setError(e.response?.data?.message||'Could not update your alternative offer decision')}}
  const mapClusters=clusters.filter(c=>Number.isFinite(Number(c.latitude))&&Number.isFinite(Number(c.longitude)))
  const mapCenter=mapClusters.length?[Number(mapClusters[0].latitude),Number(mapClusters[0].longitude)]:[13.0827,80.2707]
  return <>
    <div className="panel-head page-head"><div><span>Pooling</span><h2>Clusters & offers</h2></div><button className="btn secondary" disabled={loading} onClick={rebuild}>{loading?'Matching…':'Rebuild matches'}</button></div>
    {error&&<div className="alert error">{error}</div>}
    {mapClusters.length>0&&<section className="panel map-panel"><div className="panel-head"><div><span>OpenStreetMap</span><h2>Cluster locations</h2></div></div><MapContainer center={mapCenter} zoom={12} scrollWheelZoom={false}><TileLayer attribution='&copy; OpenStreetMap contributors' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"/>{mapClusters.map(c=><CircleMarker key={c.id} center={[Number(c.latitude),Number(c.longitude)]} radius={9} pathOptions={{color:'#123d32',fillColor:'#b8d46a',fillOpacity:.85}}><Popup>{c.material_name}: {c.total_weight_kg} kg · {c.status}</Popup></CircleMarker>)}</MapContainer></section>}
    <h2 className="subheading">Your clusters</h2>
    <div className="card-grid">{clusters.length?clusters.map(c=>{const required=Number(c.required_qty_kg||0);const collected=Number(c.total_weight_kg||0);const remaining=required?Math.max(0,required-collected):0;const percent=required?Math.min(100,collected/required*100):0;return <article className="cluster-detail" key={c.id}><div className="cluster-icon"><Users size={20}/></div><span>{c.material_name}</span><h3>{collected} / {required||'—'} kg</h3><p>{c.quality_grade} · {required?(collected>=required?'MOQ reached':'Collecting'):c.status}</p>{required&&<><div className="progress-track"><span style={{width:`${percent}%`}}/></div><small>Remaining: {remaining} kg</small><small>{c.member_count||0} contributing collector(s)</small><small>{c.recycler_business_name||'Matching verified recycler'} · ₹{c.offered_rate||0}/kg</small></>}<small>{c.collector_member_count} of your lot(s)</small></article>}):<section className="panel"><Empty icon={Users} title="No matching cluster" text="Add lots or rebuild matches to search nearby compatible material."/></section>}</div>
    <h2 className="subheading">Recycler offers</h2>
    <section className="panel">{offers.length?<div className="offer-list">{offers.map(o=><article key={o.id}><div><b>{o.material_name} · {o.business_name}</b><p>{o.total_weight_kg} kg · {o.quality_grade} · {o.terms}</p></div><strong>₹{o.rate_per_kg}/kg</strong><Status value={o.status}/></article>)}</div>:<Empty icon={Recycle} title="No recycler offers yet" text="Offers appear once a verified recycler matches your cluster."/>}</section>
    {alternatives.length>0&&<section className="panel alternative-panel"><div className="panel-head"><div><span>Requires group confirmation</span><h2>Alternative recycler offers</h2></div></div><div className="offer-list">{alternatives.map(o=><article key={o.id}><div><b>{o.material_name} · {o.business_name}</b><p>{o.total_weight_kg} kg · ₹{o.rate_per_kg}/kg · {o.confirmed_count}/{o.member_count} collectors confirmed</p></div><Status value={o.status}/>{o.status==='accepted'&&!o.my_decision?<div className="offer-actions"><button className="btn primary" onClick={()=>confirmAlternative(o.id,'confirm')}>Confirm offer</button><button className="btn ghost" onClick={()=>confirmAlternative(o.id,'decline')}>Decline</button></div>:o.my_decision==='confirmed'?<span>Confirmed</span>:null}</article>)}</div></section>}
  </>
}

function QRScanner({onToken,onError}){const id='qr-reader';useEffect(()=>{const scanner=new Html5QrcodeScanner(id,{fps:10,qrbox:250});scanner.render(text=>onToken(text),error=>onError(error));return()=>scanner.clear().catch(()=>{})},[onToken,onError]);return <div id={id}/>}

function CollectorPickups(){
  const [pickups,setPickups]=useState([]);const [qr,setQr]=useState({});const [error,setError]=useState('');const [message,setMessage]=useState('')
  const load=useCallback(()=>api.get('/pickups/mine').then(r=>setPickups(r.data)).catch(e=>setError(e.response?.data?.message||'Could not load pickups')),[])
  useEffect(()=>{load()},[load])
  useEffect(()=>{const socket=io(SOCKET_URL,{auth:{token:localStorage.getItem('ewaylink_token')}});socket.on('notification',event=>{if(event.type==='handover')load()});return()=>socket.disconnect()},[load])
  useEffect(()=>{Promise.all(pickups.filter(p=>p.qr_token).map(async p=>[`${p.id}:${p.lot_id}`,await QRCode.toDataURL(p.qr_token)])).then(entries=>setQr(Object.fromEntries(entries)))},[pickups])
  const copyToken=async token=>{try{await navigator.clipboard.writeText(token);setMessage('Handover token copied')}catch{setMessage('Clipboard access is unavailable. Select and copy the token shown below.')}}
  return <section className="panel"><div className="panel-head"><div><span>Handover</span><h2>Pickups & QR</h2></div></div>{error&&<div className="alert error">{error}</div>}{message&&<div className="alert">{message}</div>}{!pickups.length?<Empty icon={Truck} title="No pickups scheduled" text="Accepted cluster offers will appear here."/>:<div className="pickup-grid">{pickups.map(p=><article key={`${p.id}:${p.lot_id}`}><div><Status value={p.qr_status||p.status}/><h3>{p.material_name} · Lot #{p.lot_id}</h3><p>{p.business_name} · estimated {p.collector_estimated_weight_kg} kg</p>{p.scheduled_at&&<p>Pickup scheduled: {new Date(p.scheduled_at).toLocaleString()}</p>}</div>{qr[`${p.id}:${p.lot_id}`]?<img className="qr" src={qr[`${p.id}:${p.lot_id}`]} alt={`Handover QR for lot ${p.lot_id}`}/>:<span className="qr-placeholder">Handover {p.qr_status||p.status}</span>}{p.qr_token&&<div className="token-display"><b>Handover token ID</b><code>{p.qr_token}</code><button type="button" className="btn ghost" onClick={()=>copyToken(p.qr_token)}>Copy token</button></div>}<div className="weight-summary"><b>Your initial weight</b><span>{p.collector_weight_kg?`${p.collector_weight_kg} kg`:'Not recorded'}</span><b>Recycler verified weight</b><span>{p.recycler_weight_kg?`${p.recycler_weight_kg} kg`:'Not recorded'}</span>{p.difference_percent!=null&&<><b>Difference</b><span>{p.difference_percent}% · {p.weight_review_status}</span></>}</div>{p.qr_status==='used'&&!p.collector_weight_kg&&<CollectorWeightForm pickupId={p.id} lotId={p.lot_id} onSaved={load}/>}</article>)}</div>}</section>
}

function CollectorWeightForm({pickupId,lotId,onSaved}){
  const [weight,setWeight]=useState('');const [evidence,setEvidence]=useState(null);const [message,setMessage]=useState('')
  const submit=async(e)=>{e.preventDefault();const form=new FormData();form.append('side','collector');form.append('weightKg',weight);if(evidence)form.append('evidence',evidence);try{await api.post(`/pickups/${pickupId}/lots/${lotId}/weights`,form);setMessage('Initial weight recorded');onSaved()}catch(error){setMessage(error.response?.data?.message||'Could not record initial weight')}}
  return <form className="weight-entry" onSubmit={submit}><label>Record your initial weight (kg)<input type="number" min="0.1" step="0.1" value={weight} onChange={e=>setWeight(e.target.value)} required/></label><label>Weight evidence photo<input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" onChange={e=>setEvidence(e.target.files[0])}/></label><button className="btn secondary">Save initial weight</button>{message&&<small>{message}</small>}</form>
}

function PaymentReceiptDocument({receipt,receiptRef}){
  const weights=receipt.weights||[]
  const collectorWeight=weights.find(weight=>weight.side==='collector')
  const recyclerWeight=weights.find(weight=>weight.side==='recycler')
  const formatDate=value=>value?new Date(value).toLocaleString():'—'
  const demo=receipt.provider==='simulated'||['Demo Paid','Demo Confirmed'].includes(receipt.payment_status)
  return <article ref={receiptRef} className="receipt-card receipt-print-root">
    {demo&&<div className="receipt-demo-banner">DEMO TRANSACTION – NO REAL MONEY TRANSFERRED</div>}
    <header className="receipt-header"><div><strong>E-WayLink</strong><span>Digital transaction receipt</span></div><div><b>{receipt.transaction_reference}</b><small>{formatDate(receipt.payment_created_at||receipt.created_at)}</small></div></header>
    <section className="receipt-parties"><div><h3>Collector</h3><b>{receipt.collector_name}</b><span>{receipt.collector_email||'—'}</span><span>Lot #{receipt.lot_id}</span></div><div><h3>Recycler</h3><b>{receipt.recycler_name} · {receipt.recycler_business_name}</b><span>{receipt.recycler_email||'—'}</span><span>Cluster #{receipt.cluster_id}</span></div></section>
    <section className="receipt-section"><h3>Material & weights</h3><p><b>Material:</b> {receipt.material_name} · <b>Quality:</b> {receipt.quality_grade}</p><table><tbody>
      <tr><th>Collector initial weight</th><td>{collectorWeight?.weight_kg??receipt.collector_estimated_weight_kg??'—'} kg</td><td>{formatDate(collectorWeight?.recorded_at)}</td></tr>
      <tr><th>Recycler verified weight</th><td>{recyclerWeight?.weight_kg??'—'} kg</td><td>{formatDate(recyclerWeight?.recorded_at)}</td></tr>
      <tr><th>Accepted weight</th><td>{receipt.accepted_quantity_kg} kg</td><td>{formatDate(receipt.price_confirmed_at)}</td></tr>
    </tbody></table></section>
    <section className="receipt-section"><h3>Payment calculation</h3><table><tbody>
      <tr><th>Agreed rate</th><td>₹{receipt.agreed_rate_per_kg} / kg</td></tr>
      <tr><th>Gross amount</th><td>₹{receipt.gross_amount}</td></tr>
      <tr><th>Deductions</th><td>₹{receipt.approved_deductions}{receipt.approved_deduction_reason?` · ${receipt.approved_deduction_reason}`:''}</td></tr>
      <tr className="receipt-total"><th>Net payable</th><td>₹{receipt.final_payable}</td></tr>
    </tbody></table><p><b>Payment status:</b> {receipt.payment_status} · <b>Method:</b> {receipt.payment_method||receipt.provider||'—'}</p><p><b>Payment reference:</b> {receipt.provider_reference||'—'}</p></section>
    <section className="receipt-section receipt-timeline"><h3>Handover & timestamps</h3>
      <p><b>QR handover reference:</b> {receipt.handover?.qr_reference||'—'}</p>
      <p><b>Handover completed:</b> {formatDate(receipt.handover?.handover_at)}</p>
      <p><b>Pickup scheduled:</b> {formatDate(receipt.scheduled_at)} · <b>Pickup created:</b> {formatDate(receipt.pickup_created_at)}</p>
      <p><b>Price confirmed:</b> {formatDate(receipt.price_confirmed_at)}</p>
      <p><b>Payment confirmed:</b> {formatDate(receipt.demo_confirmed_at||receipt.paid_at)}</p>
      <p><b>Payment reference:</b> {receipt.provider_reference||receipt.transaction_reference}</p>
    </section>
    <footer className="receipt-footer">Generated from E-WayLink transaction records. {demo?'This is a simulated payment; no bank or UPI transfer was made.':'Payment status is shown as recorded by the configured provider.'}</footer>
  </article>
}

function Payments(){
  const [rows,setRows]=useState([])
  const [materials,setMaterials]=useState([])
  const [error,setError]=useState('')
  const [receipt,setReceipt]=useState(null)
  const [receiptAction,setReceiptAction]=useState(null)
  const [receiptLoading,setReceiptLoading]=useState(false)
  const [filters,setFilters]=useState({from:'',to:'',materialId:'',paymentStatus:'',clusterId:'',reference:''})
  const receiptRef=useRef(null)
  const receiptActionSequence=useRef(0)
  const lastReceiptAction=useRef(0)
  const load=useCallback(async(values={})=>{
    try {
      const params=Object.fromEntries(Object.entries(values).filter(([,value])=>value!==''&&value!=null))
      const {data}=await api.get('/transactions/mine',{params})
      setRows(data)
      setError('')
    } catch(e) { setError(e.response?.data?.message||'Could not load transaction history') }
  },[])
  useEffect(()=>{
    let mounted=true
    Promise.all([api.get('/transactions/mine'),api.get('/lots/materials')])
      .then(([transactionsResponse,materialsResponse])=>{
        if(mounted){setRows(transactionsResponse.data);setMaterials(materialsResponse.data)}
      })
      .catch(e=>{if(mounted)setError(e.response?.data?.message||'Could not load transaction history')})
    return()=>{mounted=false}
  },[])
  useEffect(()=>{
    const socket=io(SOCKET_URL,{auth:{token:localStorage.getItem('ewaylink_token')}})
    socket.on('notification',event=>{if(event.type==='payment')load()})
    return()=>socket.disconnect()
  },[load])
  useEffect(()=>{
    if(!receipt||!receiptAction||!receiptRef.current||receiptAction.id===lastReceiptAction.current)return
    lastReceiptAction.current=receiptAction.id
    if(receiptAction.type==='print'){
      window.print()
      return
    }
    const filename=`E-WayLink-${receipt.transaction_reference.replace(/[^a-zA-Z0-9_-]/g,'-')}.pdf`
    import('html2pdf.js')
      .then(({default:html2pdf})=>html2pdf().set({
        margin:10,filename,
        image:{type:'jpeg',quality:0.98},
        html2canvas:{scale:2,useCORS:true,backgroundColor:'#ffffff'},
        jsPDF:{unit:'mm',format:'a4',orientation:'portrait'},
        pagebreak:{mode:['css','avoid-all']}
      }).from(receiptRef.current).save())
      .catch(()=>setError('Could not generate the receipt PDF'))
  },[receipt,receiptAction])
  const showReceipt=async(id,action)=>{
    setReceiptLoading(true)
    try {
      const {data}=await api.get(`/transactions/${id}/receipt`)
      setReceipt(data)
      setReceiptAction({type:action,id:++receiptActionSequence.current})
      setError('')
    } catch(e) {
      setError(e.response?.data?.message||'Receipt is available after payment confirmation')
    } finally { setReceiptLoading(false) }
  }
  const applyFilters=async e=>{e.preventDefault();await load(filters)}
  const formatDate=value=>value?new Date(value).toLocaleString():'—'
  const clearFilters=()=>{const empty={from:'',to:'',materialId:'',paymentStatus:'',clusterId:'',reference:''};setFilters(empty);load(empty)}
  return <section className="panel">
    <div className="panel-head"><div><span>Settlement · transaction ledger</span><h2>Transaction history & receipts</h2></div></div>
    {error&&<div className="alert error">{error}</div>}
    <form className="form-grid" onSubmit={applyFilters}>
      <label>From<input type="date" value={filters.from} onChange={e=>setFilters({...filters,from:e.target.value})}/></label>
      <label>To<input type="date" value={filters.to} onChange={e=>setFilters({...filters,to:e.target.value})}/></label>
      <label>Material<select value={filters.materialId} onChange={e=>setFilters({...filters,materialId:e.target.value})}><option value="">All materials</option>{materials.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
      <label>Payment status<select value={filters.paymentStatus} onChange={e=>setFilters({...filters,paymentStatus:e.target.value})}><option value="">All statuses</option>{['Not initiated','Pending','Processing','Demo Paid','Demo Confirmed','Paid','Failed'].map(s=><option key={s}>{s}</option>)}</select></label>
      <label>Cluster ID<input type="number" min="1" value={filters.clusterId} onChange={e=>setFilters({...filters,clusterId:e.target.value})}/></label>
      <label>Transaction reference<input value={filters.reference} onChange={e=>setFilters({...filters,reference:e.target.value})}/></label>
      <button className="btn secondary">Apply filters</button><button type="button" className="btn ghost" onClick={clearFilters}>Clear</button>
    </form>
    <div className="table-wrap"><table><thead><tr><th>Reference</th><th>Lot / cluster</th><th>Material</th><th>Weights (initial / measured / accepted)</th><th>Rate / gross / deductions / net</th><th>Payment</th><th>Receipt actions</th></tr></thead><tbody>
      {rows.map(p=>{
        const settled=['Paid','Demo Paid','Demo Confirmed'].includes(p.payment_status)
        return <tr key={`${p.pickup_id}:${p.lot_id}:${p.transaction_id||'pending'}`}>
          <td>{p.transaction_reference||'Not priced yet'}<br/><small>{formatDate(p.transaction_created_at||p.pickup_created_at)}</small></td>
          <td>Lot #{p.lot_id}<br/>Cluster #{p.cluster_id}</td>
          <td>{p.material_name}<br/><small>{p.quality_grade}</small></td>
          <td>{p.collector_weight_kg??p.collector_estimated_weight_kg??'—'} / {p.recycler_weight_kg??'—'} / {p.accepted_quantity_kg??'—'} kg{p.weight_review_status==='pending'&&<small>Discrepancy review pending</small>}</td>
          <td>{p.agreed_rate_per_kg?`₹${p.agreed_rate_per_kg}/kg`:'—'}<br/>₹{p.gross_amount??'—'} / ₹{p.approved_deductions??0} / ₹{p.final_payable??'—'}</td>
          <td><Status value={p.payment_status}/>{p.payment_provider==='simulated'&&<small>Demo only</small>}</td>
          <td>{p.transaction_id&&settled?<div className="receipt-actions"><button className="link-btn" disabled={receiptLoading} onClick={()=>showReceipt(p.transaction_id,'download')}>Download Receipt (PDF)</button><button className="link-btn" disabled={receiptLoading} onClick={()=>showReceipt(p.transaction_id,'print')}>Print Receipt</button></div>:'—'}</td>
        </tr>
      })}
    </tbody></table></div>
    {!rows.length&&<Empty icon={CircleDollarSign} title="No transactions" text="Pending pickups and completed payments will appear here."/>}
    {receipt&&<div className="receipt-view"><div className="receipt-controls"><b>Digital receipt · {receipt.transaction_reference}</b><button type="button" className="link-btn" onClick={()=>setReceipt(null)}>Close</button></div><PaymentReceiptDocument receipt={receipt} receiptRef={receiptRef}/></div>}
  </section>
}

function Disputes(){
  const [rows,setRows]=useState([]);const [transactions,setTransactions]=useState([]);const [form,setForm]=useState({transactionId:'',description:''});const [evidence,setEvidence]=useState(null);const [message,setMessage]=useState('')
  const load=()=>Promise.all([api.get('/disputes/mine'),api.get('/transactions/mine')]).then(([d,t])=>{setRows(d.data);setTransactions(t.data.filter(tx=>tx.transaction_id&&tx.transaction_status!=='disputed'))}).catch(e=>setMessage(e.response?.data?.message||'Could not load dispute history'))
  useEffect(()=>{let mounted=true;Promise.all([api.get('/disputes/mine'),api.get('/transactions/mine')]).then(([d,t])=>{if(mounted){setRows(d.data);setTransactions(t.data.filter(tx=>tx.transaction_id&&tx.transaction_status!=='disputed'))}}).catch(e=>{if(mounted)setMessage(e.response?.data?.message||'Could not load dispute history')});return()=>{mounted=false}},[])
  const submit=async(e)=>{e.preventDefault();const data=new FormData();data.append('transactionId',form.transactionId);data.append('description',form.description);if(evidence)data.append('evidence',evidence);try{await api.post('/disputes',data);setMessage('Dispute submitted for review');await load()}catch(e){setMessage(e.response?.data?.message||'Could not submit dispute')}}
  return <div className="form-layout"><section className="panel"><div className="panel-head"><div><span>Resolution</span><h2>Raise a dispute</h2></div></div><form className="form-stack" onSubmit={submit}>{message&&<div className="alert">{message}</div>}<label>Transaction<select value={form.transactionId} onChange={e=>setForm({...form,transactionId:e.target.value})} required><option value="">Select a transaction</option>{transactions.map(tx=><option key={tx.transaction_id} value={tx.transaction_id}>{tx.transaction_reference} · {tx.material_name} · Lot #{tx.lot_id} · {tx.accepted_quantity_kg} kg</option>)}</select></label><label>Description<textarea rows="5" minLength="10" value={form.description} onChange={e=>setForm({...form,description:e.target.value})} required/></label><label>Supporting photo<input type="file" accept="image/*" onChange={e=>setEvidence(e.target.files[0])}/></label><button className="btn primary" disabled={!transactions.length}>Submit dispute</button></form></section><section className="panel"><div className="panel-head"><div><span>Case history</span><h2>Your disputes</h2></div></div>{rows.length?<div className="dispute-list">{rows.map(d=><article key={d.id}><Status value={d.status}/><h3>Transaction #{d.transaction_id}</h3><p>{d.description}</p>{d.resolution_notes&&<small>Resolution: {d.resolution_notes}</small>}</article>)}</div>:<Empty icon={FileWarning} title="No disputes" text="Transaction disputes you raise will appear here."/>}</section></div>
}

function RecyclerDashboard(){
  const [offers,setOffers]=useState([]);const [profile,setProfile]=useState(null);const [pickups,setPickups]=useState([])
  useEffect(()=>{Promise.all([api.get('/recycler/offers'),api.get('/recycler/profile'),api.get('/recycler/pickups')]).then(([a,b,c])=>{setOffers(a.data);setProfile(b.data);setPickups(c.data)}).catch(()=>{})},[])
  return <><div className="stats-grid"><Stat label="Verification" value={profile?.verification_status||'pending'} icon={ShieldCheck}/><Stat label="MOQ" value={`${profile?.moq_kg||0} kg`} icon={Box}/><Stat label="Cluster offers" value={offers.filter(o=>o.status==='pending').length} icon={Recycle}/><Stat label="Pickups" value={pickups.length} icon={Truck}/></div><div className="dashboard-grid"><section className="panel"><div className="panel-head"><div><span>Marketplace</span><h2>Latest cluster offers</h2></div><NavLink className="btn secondary" to="/recycler/offers">View all</NavLink></div>{offers.length?<div className="offer-list">{offers.slice(0,4).map(o=><article key={o.id}><div><b>{o.material_name}</b><p>{o.total_weight_kg} kg · {o.quality_grade}</p></div><strong>₹{o.rate_per_kg}/kg</strong><Status value={o.status}/></article>)}</div>:<Empty icon={Recycle} title="No offers" text="Matching clusters will appear here."/>}</section><section className="panel"><div className="panel-head"><div><span>Acceptance</span><h2>Pickup schedule</h2></div></div>{pickups.length?<div className="offer-list">{pickups.slice(0,5).map(p=><article key={p.id}><div><b>{p.material_name}</b><p>{p.total_weight_kg} kg</p></div><Status value={p.status}/></article>)}</div>:<Empty icon={Truck} title="No scheduled pickups" text="Accepted offers create pickup records."/>}</section></div></>
}

function RecyclerProfile(){
  const [form,setForm]=useState({businessName:'',registrationNumber:'',address:'',latitude:'',longitude:'',moqKg:'',pickupAvailable:true})
  const [materials,setMaterials]=useState([]);const [documents,setDocuments]=useState([]);const [documentType,setDocumentType]=useState('Business authorisation');const [documentFile,setDocumentFile]=useState(null)
  const [message,setMessage]=useState('');const [error,setError]=useState('')
  const load=async()=>{try{const [p,m,d]=await Promise.all([api.get('/recycler/profile'),api.get('/recycler/materials'),api.get('/recycler/documents')]);  const profile=p.data;if(profile)setForm({businessName:profile.business_name||'',registrationNumber:profile.registration_number||'',address:profile.address||'',latitude:profile.latitude||'',longitude:profile.longitude||'',moqKg:profile.moq_kg??'',pickupAvailable:Boolean(profile.pickup_available)});setMaterials(m.data);setDocuments(d.data)}catch(e){setError(e.response?.data?.message||'Could not load recycler profile')}}
  useEffect(()=>{load()},[])
  const submit=async(e)=>{e.preventDefault();const body={...form,moqKg:Number(form.moqKg),latitude:form.latitude===''?undefined:Number(form.latitude),longitude:form.longitude===''?undefined:Number(form.longitude)};try{await api.put('/recycler/profile',body);setMessage('Profile updated');setError('')}catch(e){setError(e.response?.data?.message||'Update failed')}}
  const updateMaterial=(id,change)=>setMaterials(current=>current.map(m=>m.id===id?{...m,...change}:m))
  const saveMaterials=async(e)=>{e.preventDefault();try{const accepted=materials.filter(m=>m.accepted_grade).map(m=>({materialId:m.id,acceptedGrade:m.accepted_grade,indicativeRate:Number(m.indicative_rate)}));await api.put('/recycler/materials',{materials:accepted});setMessage('Accepted materials and rates updated');setError('')}catch(e){setError(e.response?.data?.message||'Could not save material acceptance')}}
  const uploadDocument=async(e)=>{e.preventDefault();if(!documentFile){setError('Select a document image first');return}const body=new FormData();body.append('documentType',documentType);body.append('document',documentFile);try{await api.post('/recycler/documents',body);setDocumentFile(null);setMessage('Document submitted for admin review');setError('');await load()}catch(e){setError(e.response?.data?.message||'Could not upload document')}}
  return <div className="settings-stack">{error&&<div className="alert error">{error}</div>}{message&&<div className="alert success">{message}</div>}
    <form className="panel form-panel" onSubmit={submit}><div className="panel-head"><div><span>Business setup</span><h2>Recycler profile</h2></div></div><div className="form-grid"><label>Business name<input value={form.businessName} onChange={e=>setForm({...form,businessName:e.target.value})} required/></label><label>Registration number<input value={form.registrationNumber} onChange={e=>setForm({...form,registrationNumber:e.target.value})}/></label><label>Address<input value={form.address} onChange={e=>setForm({...form,address:e.target.value})}/></label><label>Minimum order quantity (kg)<input type="number" min="0.1" step="0.1" value={form.moqKg} onChange={e=>setForm({...form,moqKg:e.target.value})} required/></label><label>Latitude<input type="number" step="any" value={form.latitude} onChange={e=>setForm({...form,latitude:e.target.value})}/></label><label>Longitude<input type="number" step="any" value={form.longitude} onChange={e=>setForm({...form,longitude:e.target.value})}/></label></div><label className="check"><input type="checkbox" checked={form.pickupAvailable} onChange={e=>setForm({...form,pickupAvailable:e.target.checked})}/> Pickup availability enabled</label><button className="btn primary">Save profile</button></form>
    <section className="panel"><div className="panel-head"><div><span>Material acceptance</span><h2>Categories, grades & rates</h2></div></div><form onSubmit={saveMaterials}><div className="material-config">{materials.map(m=><div className="material-config-row" key={m.id}><label className="check"><input type="checkbox" checked={Boolean(m.accepted_grade)} onChange={e=>updateMaterial(m.id,{accepted_grade:e.target.checked?'clean':null,indicative_rate:m.indicative_rate||''})}/>{m.name}{m.regulated?' · regulated':''}</label>{m.accepted_grade&&<><select value={m.accepted_grade} onChange={e=>updateMaterial(m.id,{accepted_grade:e.target.value})}><option value="clean">Clean / sorted</option><option value="mixed">Mixed</option><option value="sorted">Sorted</option><option value="contaminated">Contaminated</option></select><input aria-label={`${m.name} rate per kg`} type="number" min="0.01" step="0.01" placeholder="Rate / kg" value={m.indicative_rate??''} onChange={e=>updateMaterial(m.id,{indicative_rate:e.target.value})}/></>}</div>)}</div><button className="btn primary">Save accepted materials</button></form></section>
    <section className="panel"><div className="panel-head"><div><span>Verification documents</span><h2>Authorisation evidence</h2></div></div><form className="document-form" onSubmit={uploadDocument}><label>Document type<select value={documentType} onChange={e=>setDocumentType(e.target.value)}><option>Business authorisation</option><option>Recycling permit</option><option>Business registration</option><option>Other authorisation</option></select></label><label>Document photo<input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" onChange={e=>setDocumentFile(e.target.files[0])} required/></label><button className="btn secondary">Upload for review</button></form>{documents.length?<div className="document-list">{documents.map(d=><article key={d.id}><span>{d.document_type}</span><MediaLink url={d.file_url} label="View file"/><Status value={d.review_status}/></article>)}</div>:<p className="muted-copy">No authorisation documents submitted.</p>}</section>
  </div>
}

function ProfileSettings(){
  const [form,setForm]=useState({name:'',phone:''});const [message,setMessage]=useState('');const [error,setError]=useState('')
  useEffect(()=>{api.get('/auth/me').then(r=>setForm({name:r.data.name||'',phone:r.data.phone||''})).catch(e=>setError(e.response?.data?.message||'Could not load profile'))},[])
  const submit=async e=>{e.preventDefault();try{const {data}=await api.put('/auth/me',form);const user=JSON.parse(localStorage.getItem('ewaylink_user')||'{}');localStorage.setItem('ewaylink_user',JSON.stringify({...user,name:data.name}));setMessage('Account profile updated');setError('')}catch(e){setError(e.response?.data?.message||'Could not update profile')}}
  return <form className="panel form-panel" onSubmit={submit}><div className="panel-head"><div><span>Account</span><h2>Profile & settings</h2></div></div>{error&&<div className="alert error">{error}</div>}{message&&<div className="alert success">{message}</div>}<div className="form-grid"><label>Full name<input value={form.name} onChange={e=>setForm({...form,name:e.target.value})} required minLength="2"/></label><label>Phone<input value={form.phone} onChange={e=>setForm({...form,phone:e.target.value})} required minLength="7"/></label></div><p className="muted-copy">Email address and account role are managed by the platform and cannot be changed here.</p><button className="btn primary">Save profile</button></form>
}

function RecyclerRequirements(){const [form,setForm]=useState({materialId:'',qualityGrade:'clean',requestedQtyKg:'',deadlineDays:'10'});const [rows,setRows]=useState([]);const [message,setMessage]=useState('');const [materials,setMaterials]=useState([])
useEffect(()=>{api.get('/lots/materials').then(r=>setMaterials(r.data));api.get('/recycler/requirements').then(r=>setRows(r.data)).catch(()=>{})},[])
const submit=async(e)=>{e.preventDefault();setMessage('');try{await api.post('/recycler/requirements',{...form,materialId:Number(form.materialId),requestedQtyKg:Number(form.requestedQtyKg),deadlineDays:Number(form.deadlineDays)});setMessage('Requirement created');const r=await api.get('/recycler/requirements');setRows(r.data)}catch(e){setMessage(e.response?.data?.message||'Could not create requirement')}}
const decide=async(id,decision)=>{try{const {data}=await api.post(`/recycler/requirements/${id}/decision`,{decision});setMessage(data.message);const r=await api.get('/recycler/requirements');setRows(r.data)}catch(e){setMessage(e.response?.data?.message||'Could not update requirement')}}
return <div className="form-layout"><form className="panel form-panel" onSubmit={submit}><div className="panel-head"><div><span>Demand</span><h2>Create material requirement</h2></div></div>{message&&<div className={`alert ${message.startsWith('Could not')?'error':''}`}>{message}</div>}<div className="form-grid"><label>Material<select value={form.materialId} onChange={e=>setForm({...form,materialId:e.target.value})} required><option value="">Select</option>{materials.map(m=><option value={m.id} key={m.id}>{m.name}</option>)}</select></label><label>Quality<select value={form.qualityGrade} onChange={e=>setForm({...form,qualityGrade:e.target.value})}><option>clean</option><option>mixed</option><option>sorted</option><option>contaminated</option></select></label><label>Required quantity (kg)<input type="number" min="0.1" step="0.1" value={form.requestedQtyKg} onChange={e=>setForm({...form,requestedQtyKg:e.target.value})} placeholder="Enter quantity" required/></label><label>Deadline (days)<input type="number" min="1" max="365" value={form.deadlineDays} onChange={e=>setForm({...form,deadlineDays:e.target.value})}/></label></div><button className="btn primary">Create requirement</button></form><section className="panel"><div className="panel-head"><div><span>Requests</span><h2>Requirements & cluster progress</h2></div></div>{rows.length?<div className="request-list">{rows.map(r=>{const collected=Number(r.collected_qty_kg||0);const required=Number(r.requested_qty_kg||0);const percent=required?Math.min(100,collected/required*100):0;const reached=collected>=required;return <article key={r.id}><div><b>{r.material_name} — {r.quality_grade}</b><p>Required: {required} kg · Collected: {collected} kg · Remaining: {Number(r.remaining_qty_kg||0)} kg</p><p>{r.collector_count||0} contributing collector(s) · ₹{r.rate_per_kg||0}/kg</p><div className="progress-track" aria-label={`${percent.toFixed(0)} percent of MOQ collected`}><span style={{width:`${percent}%`}}/></div><small>{reached?'MOQ Reached':'Collecting / Waiting for MOQ'} · {r.fallback_status}</small>{r.deadline_at&&<small>Decision deadline: {new Date(r.deadline_at).toLocaleString()}</small>}</div>{r.fallback_status==='fallback_pending'&&<div><button className="btn secondary" onClick={()=>decide(r.id,'continue')}>Continue waiting</button><button className="link-btn" onClick={()=>decide(r.id,'close')}>Close request</button></div>}</article>})}</div>:<Empty icon={ClipboardCheck} title="No requirements" text="Create a material requirement to begin matching."/>}</section></div>}

function RecyclerOffers(){const [offers,setOffers]=useState([]);const [error,setError]=useState('');const load=()=>api.get('/recycler/offers').then(r=>setOffers(r.data)).catch(e=>setError(e.response?.data?.message||'Could not load cluster offers'));useEffect(()=>{load()},[])
const respond=async(id,status)=>{try{await api.post(`/recycler/offers/${id}/respond`,{status});setError('');load()}catch(e){setError(e.response?.data?.message||'Could not respond to offer')}}
return <section className="panel"><div className="panel-head"><div><span>Marketplace</span><h2>Cluster offers & progress</h2></div></div>{error&&<div className="alert error">{error}</div>}{offers.length?<div className="offer-cards">{offers.map(o=>{const required=Number(o.requested_qty_kg||0);const collected=Number(o.total_weight_kg||0);const remaining=Math.max(0,required-collected);const percent=required?Math.min(100,collected/required*100):0;const reached=collected>=required;const available=['forming','eligible','offered','fallback'].includes(o.cluster_status)||(o.cluster_status==='reserved'&&Boolean(o.can_accept_cluster));if(!o.id)return <article key={`progress-${o.recycler_request_id}`}><div className="cluster-icon"><Recycle size={20}/></div><span>{o.material_name}</span><h3>{collected} / {required} kg</h3><p>{o.quality_grade} · Remaining {remaining} kg · ₹{o.rate_per_kg}/kg</p><div className="progress-track"><span style={{width:`${percent}%`}}/></div><Status value={reached?'MOQ Reached':'Collecting'}/><small>{o.collector_count||0} contributing collector(s)</small></article>;return <article key={o.id}><div className="cluster-icon"><Recycle size={20}/></div><span>{o.material_name}</span><h3>{collected} / {required} kg</h3><p>{o.quality_grade} · ₹{o.rate_per_kg}/kg</p><div className="progress-track"><span style={{width:`${percent}%`}}/></div><Status value={o.status}/>{o.status==='pending'&&reached&&available&&<div className="offer-actions"><button className="btn primary" onClick={()=>respond(o.id,'accepted')}>Accept offer</button><button className="btn ghost" onClick={()=>respond(o.id,'rejected')}>Reject</button></div>}</article>})}</div>:!error?<Empty icon={Recycle} title="No cluster offers" text="Compatible cluster progress will appear here while quantities collect."/>:null}</section>}

function PickupScheduleForm({pickup,onScheduled}){
  const [scheduledAt,setScheduledAt]=useState('');const [transportDetails,setTransportDetails]=useState('');const [message,setMessage]=useState('')
  const submit=async e=>{e.preventDefault();try{const {data}=await api.post(`/recycler/pickups/${pickup.id}/schedule`,{scheduledAt:new Date(scheduledAt).toISOString(),transportDetails});setMessage(data.message);onScheduled()}catch(error){setMessage(error.response?.data?.message||'Could not schedule pickup')}}
  return <form className="weight-entry" onSubmit={submit}><b>Schedule pickup #{pickup.id}</b><label>Pickup date and time<input type="datetime-local" value={scheduledAt} onChange={e=>setScheduledAt(e.target.value)} required/></label><label>Transport details (optional)<input maxLength="255" value={transportDetails} onChange={e=>setTransportDetails(e.target.value)}/></label><button className="btn secondary">Schedule pickup & create QR tokens</button>{message&&<small>{message}</small>}</form>
}

function RecyclerPickups(){const [rows,setRows]=useState([]);const [token,setToken]=useState('');const [message,setMessage]=useState('');const [scan,setScan]=useState(false);const [error,setError]=useState('');const [verified,setVerified]=useState(null)
const lastScannedToken=useRef('')
const load=()=>api.get('/recycler/pickups').then(r=>setRows(r.data)).catch(e=>setError(e.response?.data?.message||'Could not load recycler pickups'));useEffect(()=>{load()},[])
const onToken=useCallback(t=>{if(lastScannedToken.current===t)return;lastScannedToken.current=t;setToken(t);setVerified(null);setMessage('')},[])
const onScanError=useCallback(()=>{},[])
const verifyToken=async()=>{try{const {data}=await api.post('/handover/verify',{tokenId:token.trim()});setVerified(data);setMessage('');setError('')}catch(e){setVerified(null);setError(e.response?.data?.message||'Could not verify handover token')}}
const confirmHandover=async()=>{try{const {data}=await api.post('/handover/confirm',{tokenId:token.trim()});setMessage(data.message);setError('');setVerified(null);setToken('');lastScannedToken.current='';setScan(false);load()}catch(e){setError(e.response?.data?.message||'Could not confirm handover')}}
const pickupGroups=rows.filter((pickup,index)=>rows.findIndex(row=>row.id===pickup.id)===index)
const mapRows=rows.filter(row=>Number.isFinite(Number(row.lot_latitude))&&Number.isFinite(Number(row.lot_longitude))&&row.lot_latitude!==null&&row.lot_longitude!==null)
const onSchedule=()=>load()
return <><div className="panel-head page-head"><div><span>Physical verification</span><h2>Pickup & QR handover</h2></div><button className="btn primary" onClick={()=>setScan(v=>!v)}>Scan QR</button></div>{error&&<div className="alert error">{error}</div>}{scan&&<section className="panel scanner-panel"><h3>Scan QR or enter the Collector's token ID</h3><QRScanner onToken={onToken} onError={onScanError}/><label>Enter token ID manually<input value={token} onChange={e=>{lastScannedToken.current='';setToken(e.target.value);setVerified(null)}} autoComplete="off"/></label><button className="btn primary" disabled={!token.trim()} onClick={verifyToken}>Verify token</button>{verified&&<div className="handover-confirm"><h3>Verified handover details</h3><p><b>Collector:</b> {verified.collectorName}</p><p><b>Lot:</b> #{verified.lotId} · <b>Material:</b> {verified.material}</p><p><b>Estimated weight:</b> {verified.estimatedWeightKg} kg · <b>Quality:</b> {verified.qualityGrade}</p><p><b>Pickup:</b> #{verified.pickupId} · <b>Cluster:</b> #{verified.clusterId}</p><button className="btn primary" onClick={confirmHandover}>Confirm handover</button></div>}</section>}{message&&<div className="alert">{message}</div>}{rows.length>0&&<><section className="panel"><div className="panel-head"><div><span>Collection points</span><h2>Collector pickup locations</h2></div></div>{mapRows.length?<MapContainer center={[Number(mapRows[0].lot_latitude),Number(mapRows[0].lot_longitude)]} zoom={11} scrollWheelZoom={false}><TileLayer attribution='&copy; OpenStreetMap contributors' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"/>{mapRows.map(row=><CircleMarker key={`${row.id}:${row.lot_id}`} center={[Number(row.lot_latitude),Number(row.lot_longitude)]} radius={8} pathOptions={{color:'#123d32',fillColor:'#b8d46a',fillOpacity:.85}}><Popup>Pickup #{row.id} · {row.collector_name} · Lot #{row.lot_id}<br/>{row.lot_address||'Address not provided'}<br/>{row.material_name} · {row.collector_estimated_weight_kg} kg</Popup></CircleMarker>)}</MapContainer>:<p>Collector location coordinates are not available. Pickup addresses are shown on each lot below.</p>}{pickupGroups.filter(p=>!p.scheduled_at&&p.status!=='cancelled').map(p=><PickupScheduleForm key={p.id} pickup={p} onScheduled={onSchedule}/>)}</section><div className="pickup-grid">{rows.map(p=><article key={`${p.id}:${p.lot_id}`}><div><Status value={p.qr_status||p.status}/><h3>{p.material_name} · Lot #{p.lot_id}</h3><p>{p.collector_name} · {p.collector_estimated_weight_kg} kg estimated · {p.quality_grade}</p><p><b>Address:</b> {p.lot_address||'Not provided'}</p>{p.scheduled_at&&<p><b>Scheduled:</b> {new Date(p.scheduled_at).toLocaleString()}{p.transport_details?` · ${p.transport_details}`:''}</p>}</div><div className="weight-summary"><b>Collector initial weight</b><span>{p.collector_weight_kg?`${p.collector_weight_kg} kg`:'Awaiting collector'}</span><b>Recycler verified weight</b><span>{p.recycler_weight_kg?`${p.recycler_weight_kg} kg`:'Not recorded'}</span>{p.difference_percent!=null&&<><b>Difference</b><span>{p.difference_percent}% · {p.weight_review_status}</span></>}</div>{p.qr_status==='used'&&<WeightAndPayment key={`${p.id}:${p.lot_id}:${p.collector_weight_kg||''}:${p.recycler_weight_kg||''}`} pickup={p} onComplete={load}/>}</article>)}</div></>}{!rows.length&&<section className="panel"><Empty icon={Truck} title="No pickups" text="Accepted offers will appear here. Schedule a pickup to generate handover tokens."/></section>}</>
}
function WeightAndPayment({pickup,onComplete}){const maxWeight=Math.min(Number(pickup.collector_weight_kg||0),Number(pickup.recycler_weight_kg||0));const [weight,setWeight]=useState('');const [quantity,setQuantity]=useState(String(pickup.accepted_quantity_kg||maxWeight||''));const [rate,setRate]=useState(String(pickup.agreed_rate_per_kg||pickup.offered_rate_per_kg||''));const [deductions,setDeductions]=useState(String(pickup.approved_deductions||0));const [deductionReason,setDeductionReason]=useState(pickup.approved_deduction_reason||'');const [changeReason,setChangeReason]=useState('');const [evidence,setEvidence]=useState(null);const [message,setMessage]=useState('')
const record=async(e)=>{e.preventDefault();const body=new FormData();body.append('side','recycler');body.append('weightKg',weight);if(evidence)body.append('evidence',evidence);try{const {data}=await api.post(`/pickups/${pickup.id}/lots/${pickup.lot_id}/weights`,body);setMessage(data.discrepancyFlag?`Weight saved. ${Number(data.differencePercent).toFixed(1)}% discrepancy requires administrator review.`:'Verified weight recorded');onComplete()}catch(error){setMessage(error.response?.data?.message||'Could not record verified weight')}}
const confirm=async(e)=>{e.preventDefault();try{await api.post(`/pickups/${pickup.id}/lots/${pickup.lot_id}/confirm`,{acceptedQuantityKg:Number(quantity),agreedRatePerKg:Number(rate),deductions:Number(deductions),deductionReason,changeReason});setMessage('Price confirmed. Payment has not yet been initiated.');onComplete()}catch(error){setMessage(error.response?.data?.message||'Could not confirm transaction')}}
const confirmDemoPayment=async()=>{if(!window.confirm(`Confirm DEMO payment for ${pickup.transaction_reference}? No real money will be transferred.`))return;try{const {data}=await api.post(`/transactions/${pickup.transaction_id}/demo-payment/confirm`);setMessage(data.idempotent?`Payment is already ${data.status}. No real money was transferred.`:'Payment confirmed as Demo Paid. No real money was transferred.');onComplete()}catch(error){setMessage(error.response?.data?.message||'Could not confirm demo payment')}}
return <div className="weight-detail">{!pickup.recycler_weight_kg&&<form className="weight-entry" onSubmit={record}><label>Final recycler verified weight (kg)<input type="number" min="0.01" step="0.01" value={weight} onChange={e=>setWeight(e.target.value)} required/></label><label>Weight evidence photo<input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" onChange={e=>setEvidence(e.target.files[0])}/></label><button className="btn secondary">Record verified weight</button></form>}
{pickup.recycler_weight_kg&&pickup.weight_review_status==='pending'&&<div className="alert">Price confirmation is blocked while the weight discrepancy awaits administrator review.</div>}
{pickup.recycler_weight_kg&&pickup.weight_review_status==='rejected'&&<div className="alert error">This weight was rejected by an administrator. Contact support for review before pricing.</div>}
{pickup.collector_weight_kg&&pickup.recycler_weight_kg&&!['pending','rejected'].includes(pickup.weight_review_status)&&<form className="weight-entry transaction-entry" onSubmit={confirm}><label>Accepted quantity (kg)<input type="number" min="0.01" max={maxWeight} step="0.01" value={quantity} onChange={e=>setQuantity(e.target.value)} required/></label><label>Accepted offer rate (₹/kg)<input type="number" min="0.01" step="0.01" value={rate} onChange={e=>setRate(e.target.value)} readOnly required/></label><label>Approved deductions (₹)<input type="number" min="0" step="0.01" value={deductions} onChange={e=>setDeductions(e.target.value)}/></label>{Number(deductions)>0&&<label>Deduction reason<input value={deductionReason} onChange={e=>setDeductionReason(e.target.value)} required maxLength="500"/></label>}{pickup.transaction_id&&<label>Reason for changing the confirmed price<input value={changeReason} onChange={e=>setChangeReason(e.target.value)} placeholder="Required only when changing confirmed values"/></label>}<button className="btn primary">{pickup.transaction_id?'Confirm price update':'Confirm final price'}</button></form>}
{pickup.transaction_id&&<div className="transaction-entry"><b>Transaction {pickup.transaction_reference}</b><p>{pickup.accepted_quantity_kg} kg × ₹{pickup.agreed_rate_per_kg}/kg = ₹{pickup.gross_amount} gross · ₹{pickup.approved_deductions} deductions · ₹{pickup.final_payable} net</p><p>Payment status: {pickup.payment_status}{pickup.payment_provider==='simulated'?' · Demo only; no bank or UPI transfer is connected.':''}</p>{['Not initiated','Pending','Processing'].includes(pickup.payment_status)&&<button className="btn primary" onClick={confirmDemoPayment}>Confirm Demo Payment</button>}{['Demo Paid','Demo Confirmed','Paid'].includes(pickup.payment_status)&&<p className="alert success">Payment confirmed · {pickup.payment_status}. Open Payments for the downloadable receipt.</p>}{pickup.payment_status==='Failed'&&<p className="alert error">This payment attempt failed. Ask an administrator to authorize a retry.</p>}</div>}
{message&&<small>{message}</small>}</div>}

function AdminDashboard(){const [data,setData]=useState(null);useEffect(()=>{api.get('/admin/dashboard').then(r=>setData(r.data)).catch(()=>{})},[]);if(!data)return <div className="loading">Loading platform data…</div>
return <><div className="stats-grid"><Stat label="Collectors" value={data.users.find(x=>x.role==='collector')?.count||0} icon={UserRound}/><Stat label="Recyclers" value={data.users.find(x=>x.role==='recycler')?.count||0} icon={Recycle}/><Stat label="Available lots" value={data.lots.find(x=>x.status==='available')?.count||0} icon={PackagePlus}/><Stat label="Open disputes" value={data.disputes.find(x=>x.status==='open')?.count||0} icon={FileWarning}/></div><section className="panel"><div className="panel-head"><div><span>Operations</span><h2>Platform status</h2></div></div><div className="admin-summary">{data.clusters.map(c=><article key={c.status}><b>{c.count}</b><span>{c.status} clusters</span></article>)}</div></section></>
}
function AdminRecyclers(){const [rows,setRows]=useState([]);const [documents,setDocuments]=useState({});const [expanded,setExpanded]=useState(null);const [error,setError]=useState('')
const load=()=>api.get('/admin/recyclers').then(r=>setRows(r.data)).catch(e=>setError(e.response?.data?.message||'Could not load recyclers'));useEffect(()=>{load()},[])
const loadDocuments=async id=>{const r=await api.get(`/admin/recyclers/${id}/documents`);setDocuments(v=>({...v,[id]:r.data}));setExpanded(id)}
const toggleDocuments=async id=>{if(expanded===id){setExpanded(null);return}try{await loadDocuments(id);setError('')}catch(e){setError(e.response?.data?.message||'Could not load recycler documents')}}
const review=async(recyclerId,docId,decision)=>{try{await api.post(`/admin/recyclers/${recyclerId}/documents/${docId}/review`,{decision});await loadDocuments(recyclerId);setError('')}catch(e){setError(e.response?.data?.message||'Could not review document')}}
const decide=async(r,decision)=>{try{await api.post(`/admin/recyclers/${r.id}/verify`,{decision,notes:decision==='verified'?'Authorisation document approved and business details reviewed':'Recycler verification rejected'});load();setError('')}catch(e){setError(e.response?.data?.message||'Could not update recycler verification')}}
return <section className="panel"><div className="panel-head"><div><span>Authorization</span><h2>Recycler verification</h2></div></div>{error&&<div className="alert error">{error}</div>}<div className="table-wrap"><table><thead><tr><th>Business</th><th>Registration</th><th>MOQ</th><th>Status</th><th>Action</th></tr></thead><tbody>{rows.map(r=><Fragment key={r.id}><tr><td><b>{r.business_name}</b><br/><small>{r.email}</small><br/><button className="link-btn" onClick={()=>toggleDocuments(r.id)}>{expanded===r.id?'Hide':'Review'} documents</button></td><td>{r.registration_number||'—'}</td><td>{r.moq_kg} kg</td><td><Status value={r.verification_status}/></td><td>{r.verification_status==='pending'&&<><button className="link-btn" onClick={()=>decide(r,'verified')}>Verify</button>{' '}<button className="link-btn danger" onClick={()=>decide(r,'rejected')}>Reject</button></>}</td></tr>{expanded===r.id&&<tr><td colSpan="5"><div className="document-list">{(documents[r.id]||[]).length?(documents[r.id]||[]).map(d=><article key={d.id}><span>{d.document_type}</span><MediaLink url={d.file_url} label="Open document"/><Status value={d.review_status}/>{d.review_status==='pending'&&<div><button className="link-btn" onClick={()=>review(r.id,d.id,'approved')}>Approve</button><button className="link-btn danger" onClick={()=>review(r.id,d.id,'rejected')}>Reject</button></div>}</article>):<p className="muted-copy">No documents submitted. The recycler cannot be verified until at least one document is approved.</p>}</div></td></tr>}</Fragment>)}</tbody></table></div></section>}
function AdminUsers(){const [rows,setRows]=useState([]);const load=()=>api.get('/admin/users').then(r=>setRows(r.data)).catch(()=>{});useEffect(()=>{load()},[]);const toggle=async u=>{await api.post(`/admin/users/${u.id}/status`,{status:u.status==='active'?'suspended':'active'});load()}
return <section className="panel"><div className="panel-head"><div><span>Accounts</span><h2>User management</h2></div></div><div className="table-wrap"><table><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th>Action</th></tr></thead><tbody>{rows.map(r=><tr key={r.id}><td><b>{r.name}</b></td><td>{r.email}</td><td>{r.role}</td><td><Status value={r.status}/></td><td>{r.role!=='admin'&&<button className="link-btn" onClick={()=>toggle(r)}>{r.status==='active'?'Suspend':'Activate'}</button>}</td></tr>)}</tbody></table></div></section>}
function AdminClusters(){const [rows,setRows]=useState([]);const [error,setError]=useState('');useEffect(()=>{api.get('/admin/clusters').then(r=>setRows(r.data)).catch(e=>setError(e.response?.data?.message||'Could not load clusters'))},[]);return <section className="panel"><div className="panel-head"><div><span>Pooling monitor</span><h2>Clusters</h2></div></div>{error&&<div className="alert error">{error}</div>}{rows.length?<div className="card-grid">{rows.map(c=><article className="cluster-detail" key={c.id}><div className="cluster-icon"><Users size={20}/></div><span>{c.material_name}</span><h3>{c.total_weight_kg} kg</h3><p>{c.member_count} members · {c.quality_grade}</p><Status value={c.status}/></article>)}</div>:!error&&<Empty icon={Box} title="No clusters" text="Newly pooled recyclable lots will appear here."/>}</section>}
function AdminTransactions(){const [rows,setRows]=useState([]);const [discrepancies,setDiscrepancies]=useState([]);const [error,setError]=useState('')
const load=async()=>{try{const [tx,weights]=await Promise.all([api.get('/admin/transactions'),api.get('/admin/weight-discrepancies')]);setRows(tx.data);setDiscrepancies(weights.data);setError('')}catch(e){setError(e.response?.data?.message||'Could not load transaction activity')}}
useEffect(()=>{let mounted=true;Promise.all([api.get('/admin/transactions'),api.get('/admin/weight-discrepancies')]).then(([tx,weights])=>{if(mounted){setRows(tx.data);setDiscrepancies(weights.data)}}).catch(e=>{if(mounted)setError(e.response?.data?.message||'Could not load transaction activity')});return()=>{mounted=false}},[])
const review=async(item,decision)=>{const notes=window.prompt(`Explain why weight record #${item.weight_record_id} is ${decision}:`);if(!notes?.trim())return;try{await api.post(`/admin/weight-records/${item.weight_record_id}/review`,{decision,notes});await load()}catch(e){setError(e.response?.data?.message||'Could not review discrepancy')}}
const confirmDemo=async(row)=>{const note=window.prompt(`Confirm this is a demo-only payment for ${row.transaction_reference}. No funds will transfer. Add an audit note:`);if(!note?.trim())return;try{await api.post(`/payments/${row.payment_id}/demo-confirm`,{note});await load()}catch(e){setError(e.response?.data?.message||'Could not confirm demo payment')}}
const updateDemo=async(row,status)=>{const note=status==='Failed'?window.prompt(`Explain why demo payment ${row.payment_id} failed:`):'Admin authorized retry';if(!note?.trim())return;try{await api.post(`/payments/${row.payment_id}/status`,{status,note});await load()}catch(e){setError(e.response?.data?.message||'Could not update demo payment')}}
return <><section className="panel"><div className="panel-head"><div><span>Weight verification review</span><h2>Discrepancy alerts</h2></div></div>{error&&<div className="alert error">{error}</div>}{discrepancies.length?<div className="table-wrap"><table><thead><tr><th>Lot / collector</th><th>Material</th><th>Initial / measured</th><th>Difference</th><th>Status</th><th>Review</th></tr></thead><tbody>{discrepancies.map(item=><tr key={item.weight_record_id}><td>#{item.lot_id} · {item.collector_name}<br/><small>{item.recycler_business_name}</small></td><td>{item.material_name}</td><td>{item.collector_weight_kg??'—'} / {item.recycler_weight_kg} kg</td><td>{item.difference_kg} kg · {item.difference_percent}%</td><td><Status value={item.review_status}/></td><td><button className="link-btn" onClick={()=>review(item,'approved')}>Approve</button>{' '}<button className="link-btn danger" onClick={()=>review(item,'rejected')}>Reject</button></td></tr>)}</tbody></table></div>:<Empty icon={FileWarning} title="No open discrepancy reviews" text="Weight differences above the configured tolerance will appear here."/>}</section><section className="panel"><div className="panel-head"><div><span>Monitored activity</span><h2>Transactions</h2></div></div><div className="table-wrap"><table><thead><tr><th>Reference</th><th>Collector / recycler</th><th>Lot / cluster</th><th>Material</th><th>Quantity / payable</th><th>Pickup / payment</th><th>Action</th></tr></thead><tbody>{rows.map(r=><tr key={r.id}><td>{r.transaction_reference}</td><td>{r.collector_name||'Legacy cluster transaction'}<br/><small>{r.recycler_business_name}</small></td><td>{r.lot_id?`Lot #${r.lot_id}`:'Unallocated'} / #{r.cluster_id}</td><td>{r.material_name}</td><td>{r.accepted_quantity_kg} kg / ₹{r.final_payable}</td><td><Status value={r.pickup_status}/><Status value={r.payment_status}/></td><td>{r.payment_provider==='simulated'&&['Pending','Processing'].includes(r.payment_status)&&<><button className="link-btn" onClick={()=>confirmDemo(r)}>Confirm demo payment</button>{' '}<button className="link-btn danger" onClick={()=>updateDemo(r,'Failed')}>Mark failed</button></>}{r.payment_provider==='simulated'&&r.payment_status==='Failed'&&<button className="link-btn" onClick={()=>updateDemo(r,'Processing')}>Retry demo</button>}</td></tr>)}</tbody></table></div>{!rows.length&&<Empty icon={CircleDollarSign} title="No transactions" text="Confirmed lot prices will appear here."/>}</section></>}
function AdminDisputes(){const [rows,setRows]=useState([]);const [error,setError]=useState('');const load=()=>api.get('/admin/disputes').then(r=>setRows(r.data)).catch(e=>setError(e.response?.data?.message||'Could not load disputes'));useEffect(()=>{load()},[]);const resolve=async(r,status)=>{const resolutionNotes=window.prompt(`Enter resolution notes for dispute #${r.id}:`);if(!resolutionNotes?.trim())return;try{await api.post(`/admin/disputes/${r.id}/resolve`,{status,resolutionNotes});setError('');load()}catch(e){setError(e.response?.data?.message||'Could not update dispute')}}
return <section className="panel"><div className="panel-head"><div><span>Evidence review</span><h2>Disputes</h2></div></div>{error&&<div className="alert error">{error}</div>}<div className="dispute-list">{rows.map(d=><article key={d.id}><Status value={d.status}/><h3>Transaction #{d.transaction_id}</h3><p>{d.description}</p><small>Raised by {d.raised_by_name} · ₹{d.final_payable}</small>{(d.status==='open'||d.status==='under_review')&&<div className="offer-actions"><button className="btn primary" onClick={()=>resolve(d,'resolved')}>Resolve</button><button className="btn ghost" onClick={()=>resolve(d,'rejected')}>Reject</button></div>}</article>)}</div>{!rows.length&&!error&&<Empty icon={FileWarning} title="No disputes" text="No platform disputes require review."/>}</section>}

function RoleRoutes({role}){
  const path=role==='collector'?'/collector':role==='recycler'?'/recycler':'/admin'
  if(role==='collector')return <Routes><Route path="/" element={<Shell title="Collector overview" subtitle="Collection activity and cluster progress"><CollectorDashboard/></Shell>}/><Route path="/lots" element={<Shell title="My waste lots" subtitle="Manage recyclable inventory"><SimpleLots/></Shell>}/><Route path="/lots/new" element={<Shell title="Add waste lot" subtitle="Create and list recyclable material"><AddLot/></Shell>}/><Route path="/clusters" element={<Shell title="Clusters & offers" subtitle="Nearby compatible material pools"><CollectorClusters/></Shell>}/><Route path="/pickups" element={<Shell title="Pickup & QR" subtitle="Handover and verified collection"><CollectorPickups/></Shell>}/><Route path="/payments" element={<Shell title="Payments" subtitle="Transaction history and receipts"><Payments/></Shell>}/><Route path="/disputes" element={<Shell title="Disputes" subtitle="Raise and track evidence-based disputes"><Disputes/></Shell>}/><Route path="/settings" element={<Shell title="Profile & settings" subtitle="Manage your account details"><ProfileSettings/></Shell>}/><Route path="*" element={<Navigate to={path}/>}/></Routes>
  if(role==='recycler')return <Routes><Route path="/" element={<Shell title="Recycler overview" subtitle="Material demand and pickup activity"><RecyclerDashboard/></Shell>}/><Route path="/requirements" element={<Shell title="Material requirements" subtitle="Manage demand and fallback decisions"><RecyclerRequirements/></Shell>}/><Route path="/offers" element={<Shell title="Cluster offers" subtitle="Review and accept compatible clusters"><RecyclerOffers/></Shell>}/><Route path="/pickups" element={<Shell title="Pickup & verification" subtitle="Scan QR and verify weights"><RecyclerPickups/></Shell>}/><Route path="/payments" element={<Shell title="Payments" subtitle="Settlement and transaction records"><Payments/></Shell>}/><Route path="/profile" element={<Shell title="Business profile" subtitle="Business details, accepted materials and verification"><RecyclerProfile/></Shell>}/><Route path="/settings" element={<Shell title="Account settings" subtitle="Manage your account details"><ProfileSettings/></Shell>}/><Route path="*" element={<Navigate to={path}/>}/></Routes>
  return <Routes><Route path="/" element={<Shell title="Platform overview" subtitle="Monitor E-WayLink operations"><AdminDashboard/></Shell>}/><Route path="/recyclers" element={<Shell title="Recycler verification" subtitle="Review business authorisation"><AdminRecyclers/></Shell>}/><Route path="/users" element={<Shell title="User management" subtitle="Review and suspend accounts"><AdminUsers/></Shell>}/><Route path="/clusters" element={<Shell title="Cluster monitoring" subtitle="Pooling and offer activity"><AdminClusters/></Shell>}/><Route path="/transactions" element={<Shell title="Transactions" subtitle="Weights, prices and payments"><AdminTransactions/></Shell>}/><Route path="/disputes" element={<Shell title="Dispute management" subtitle="Evidence review and resolution"><AdminDisputes/></Shell>}/><Route path="/settings" element={<Shell title="Profile & settings" subtitle="Manage your admin account"><ProfileSettings/></Shell>}/><Route path="*" element={<Navigate to={path}/>}/></Routes>
}

function App(){
 const raw=localStorage.getItem('ewaylink_user');const user=raw?JSON.parse(raw):null
 return <BrowserRouter><Routes>
  <Route path="/" element={<Landing/>}/><Route path="/login" element={<AuthPage/>}/><Route path="/register" element={<AuthPage register/>}/>
  <Route path="/collector/*" element={<Protected roles={['collector']}><RoleRoutes role="collector"/></Protected>}/>
  <Route path="/recycler/*" element={<Protected roles={['recycler']}><RoleRoutes role="recycler"/></Protected>}/>
  <Route path="/admin/*" element={<Protected roles={['admin']}><RoleRoutes role="admin"/></Protected>}/>
  <Route path="/profile" element={user?<Navigate to={`/${user.role}/${user.role==='recycler'?'profile':'settings'}`}/>:<Navigate to="/login"/>}/>
  <Route path="*" element={<Navigate to="/"/>}/>
 </Routes></BrowserRouter>
}

export default App
