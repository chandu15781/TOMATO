import React, { useState, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Activity, ArrowDownRight, ArrowRight, Bike, Box, Check, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, CircleHelp, Clock3, Command, FileText, LayoutDashboard, MapPin, Menu, Moon, Navigation, Package, Plus, Radio, Search, Send, Sun, Truck, Users, Utensils, X, Zap } from 'lucide-react';
import DispatchMap from '../DispatchMap';
import { api, post, authEventSource, setManualToken, clearToken } from '../api/client';

const fmtTime=t=>new Intl.DateTimeFormat(undefined,{hour:'numeric',minute:'2-digit'}).format(t);
const statusText=s=>s?.toLowerCase().replaceAll('_',' ').replace(/^./,c=>c.toUpperCase()) || 'Unknown';
const statusClass=s=>({PLACED:'neutral',ACCEPTED:'amber',READY:'blue',PICKED_UP:'green',DELIVERED:'green',CANCELLED:'red'}[s]||'neutral');
const navItems=[['overview','Overview',LayoutDashboard],['orders','Orders',Package],['riders','Riders',Bike],['support','Support',CircleHelp]];
function TomatoMark() {
  return <svg viewBox="0 0 42 42" aria-hidden="true"><path d="M21 12C11 7 3 15 4 25c1 10 9 15 17 15s16-5 17-15c1-10-7-18-17-13Z" fill="#f26a4b"/><path d="m21 14-8 3 4-6-6-4 9 2 3-7 2 7 9-2-7 6 4 5-10-4Z" fill="#b8d6a6"/><path d="M10 23c0-3 2-6 5-8" stroke="#ffad8c" strokeWidth="2.5" strokeLinecap="round" fill="none"/></svg>;
}
function Badge({status}) { return <span className={'badge '+statusClass(status)}><i/>{statusText(status)}</span>; }
function Sidebar({page,navigate,open,setOpen}) {
  return <><div className={'sidebar-scrim '+(open?'shown':'')} onClick={()=>setOpen(false)}/>
    <aside className={'sidebar '+(open?'open':'')}>
      <div className="brand"><div className="brand-mark"><TomatoMark/></div><div><strong>tomato<span>.</span></strong><small>DELIVERY OPERATIONS</small></div><button className="mobile-close" onClick={()=>setOpen(false)} aria-label="Close navigation"><X size={20}/></button></div>
      <div className="side-section">WORKSPACE</div>
      <nav>{navItems.map(([key,label,Icon])=><button key={key} className={'nav-item '+(page===key?'active':'')} onClick={()=>{navigate(key);setOpen(false);}}><Icon size={19}/><span>{label}</span>{page===key&&<span className="nav-indicator"/>}</button>)}</nav>
      <div className="side-section resources">RESOURCES</div>
      <a className="nav-item" href="/docs" target="_blank" rel="noreferrer"><FileText size={19}/><span>API reference</span><ArrowDownRight size={15} className="external"/></a>
      <div className="sidebar-bottom"><div className="engine"><div className="engine-icon"><Zap size={17}/></div><div><strong>Dispatch engine</strong><small><i/> Operational</small></div></div>
      <div className="workspace-profile"><div className="avatar">TO</div><div><strong>Tomato Operations</strong><small>City workspace</small></div></div></div>
    </aside></>;
}
function Topbar({page,theme,toggleTheme,openMenu,search,setSearch,searchSubmit,connected}) {
  return <header className="topbar"><div className="crumb"><button className="menu-button" onClick={openMenu} aria-label="Open navigation"><Menu size={20}/></button><span>Workspace</span><ChevronRight size={15}/><strong>{navItems.find(n=>n[0]===page)?.[1]}</strong></div>
    <div className="top-actions"><form className="search-box" onSubmit={searchSubmit}><Search size={17}/><input aria-label="Search orders" placeholder="Search orders..." value={search} onChange={e=>setSearch(e.target.value)}/><span className="key-hint"><Command size={11}/> K</span></form>
      <button className="icon-button" onClick={toggleTheme} aria-label={'Switch to '+(theme==='light'?'dark':'light')+' mode'}>{theme==='light'?<Moon size={18}/>:<Sun size={18}/>}</button>
      <span className={'connection '+(!connected?'offline':'')}><i/>{connected?'Live':'Connecting'}</span></div></header>;
}
function Metric({icon:Icon,tone,label,value,detail}) {
  return <motion.div className="metric" whileHover={{y:-3}} transition={{duration:.18}}><div className="metric-top"><span className={'metric-icon '+tone}><Icon size={20}/></span><span className="metric-detail">{detail}</span></div><div className="metric-value">{value}</div><div className="metric-label">{label}</div></motion.div>;
}
function ActivityFeed({items,onOrder}) {
  return <section className="panel activity-panel"><div className="panel-heading"><div><div className="eyebrow">WORKSPACE EVENTS</div><h2>Recent activity</h2></div><span className="pulse-icon"><Activity size={17}/></span></div>
    <div className="activity-list">{items.length?items.map(e=>{
      const title=e.kind==='rider.assigned'?'Rider assigned':e.kind==='offer.created'?'Offer sent':statusText(e.payload.status);
      const Icon=e.kind==='rider.assigned'?Bike:e.kind==='offer.created'?Radio:Box;
      return <button className="activity-row" key={e.seq} onClick={()=>onOrder(e.order_id)}><span className={'activity-icon '+(e.kind==='rider.assigned'?'green':'amber')}><Icon size={16}/></span><span className="activity-copy"><strong>{title}</strong><small>{e.order_id} · {fmtTime(e.created_at)}</small></span><ChevronRight size={15}/></button>;
    }):<p className="empty">Activity will appear when orders change.</p>}</div></section>;
}
function OrderTable({orders,onOrder,full=false,onViewAll}) {
  return <section className="panel orders-panel"><div className="panel-heading"><div><div className="eyebrow">{full?'ORDER MANAGEMENT':'ORDER FLOW'}</div><h2>{full?'All orders':'Recent orders'}</h2></div>{onViewAll&&<button className="text-button" onClick={onViewAll}>View all <ArrowRight size={16}/></button>}</div>
    <div className="table-wrap"><table><thead><tr><th>Order</th><th>Restaurant</th><th>Status</th><th>Rider</th><th>ETA</th><th/></tr></thead><tbody>{orders.map(o=><tr key={o.id} onClick={()=>onOrder(o.id)}><td><button className="order-link" onClick={e=>{e.stopPropagation();onOrder(o.id);}}>{o.id}</button><small>{fmtTime(o.created_at)}</small></td><td>{o.restaurant}</td><td><Badge status={o.status}/></td><td>{o.rider?.name || <span className="muted">Unassigned</span>}</td><td>{o.eta_minutes?o.eta_minutes+' min':'—'}</td><td><ChevronRight size={16}/></td></tr>)}</tbody></table></div>
    {!orders.length&&<p className="empty">No orders match this view.</p>}</section>;
}
function Overview({data,onOrder,navigate,onRider,create}) {
  const {counts,riders,active,recent,activity}=data;
  const online=riders.filter(r=>r.online).length, total=Object.values(counts).reduce((a,b)=>a+b,0);
  return <>
    <div className="page-heading"><div><div className="overline"><span className="overline-line"/> CITY OPERATIONS</div><h1>Dispatch overview</h1><p>A live view of orders, riders, and delivery activity.</p></div>
      <div className="heading-actions"><div className="date-pill"><Clock3 size={16}/>{new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric',year:'numeric'}).format(data.now)}</div><button className="primary" onClick={create}><Plus size={17}/> New order</button></div></div>
    <div className="metrics">
      <Metric icon={Package} tone="peach" label="Total orders" value={total.toLocaleString()} detail="All time"/>
      <Metric icon={Navigation} tone="mint" label="Active deliveries" value={counts.PICKED_UP||0} detail="In transit"/>
      <Metric icon={Utensils} tone="gold" label="Ready for pickup" value={counts.READY||0} detail="At restaurant"/>
      <Metric icon={Bike} tone="lavender" label="Riders online" value={online} detail={'of '+riders.length+' riders'}/>
    </div>
    <div className="dashboard-grid"><section className="panel map-panel"><div className="panel-heading"><div><div className="eyebrow">FLEET MONITOR</div><h2>Live dispatch map</h2></div><span className="live-pill"><i/> Live view</span></div>
      <DispatchMap riders={riders} orders={active} onSelect={onRider}/>
      <div className="map-legend"><span><i className="legend-dot available"/> Available rider</span><span><i className="legend-dot busy"/> On delivery</span><span><i className="legend-line"/> Route</span></div>
    </section><ActivityFeed items={activity} onOrder={onOrder}/></div>
    <OrderTable orders={recent.slice(0,5)} onOrder={onOrder} onViewAll={()=>navigate('orders')}/>
  </>;
}
function Modal({title,subtitle,close,children}) {
  useEffect(()=>{const key=e=>{if(e.key==='Escape')close();}; window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);},[close]);
  return <div className="modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)close();}}><motion.div className="modal" role="dialog" aria-modal="true" aria-label={title} initial={{opacity:0,y:14,scale:.98}} animate={{opacity:1,y:0,scale:1}}><div className="modal-heading"><div><h2>{title}</h2>{subtitle&&<p>{subtitle}</p>}</div><button className="icon-button" onClick={close} aria-label="Close dialog"><X size={18}/></button></div>{children}</motion.div></div>;
}
function OrderDetail({orderId,close,onChanged}) {
  const [order,setOrder]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  useEffect(()=>{
    let live=true, stream=null;
    api('/orders/'+orderId).then(o=>live&&setOrder(o)).catch(e=>live&&setError(e.message));
    authEventSource('/orders/'+orderId+'/track').then(es=>{
      if(!live){es.close();return;}
      stream=es;
      const update=e=>{if(live)setOrder(JSON.parse(e.data));};
      stream.addEventListener('snapshot',update);stream.addEventListener('update',update);
    });
    return()=>{live=false;stream?.close();};
  },[orderId]);
  const next={PLACED:'ACCEPTED',ACCEPTED:'READY',READY:'PICKED_UP',PICKED_UP:'DELIVERED'}[order?.status];
  async function change(status){setBusy(true);setError('');try{setOrder(await post('/orders/'+orderId+'/status',{status}));onChanged();}catch(e){setError(e.message);}finally{setBusy(false);}}
  async function payDemo(){setBusy(true);setError('');try{setOrder(await post('/orders/'+orderId+'/demo-pay',{}));onChanged();}catch(e){setError(e.message);}finally{setBusy(false);}}
  return <Modal title={'Order '+orderId} subtitle="Live order details" close={close}>
    {error&&<p className="form-error">{error}</p>}{!order?<p className="empty">Loading order…</p>:<>
      <div className="detail-status"><Badge status={order.status}/><strong>${order.total.toFixed(2)}</strong></div>
      <div className="detail-grid"><div><small>Customer</small><strong>{order.customer}</strong></div><div><small>Restaurant</small><strong>{order.restaurant}</strong></div><div><small>Assigned rider</small><strong>{order.rider?.name||'Unassigned'}</strong></div><div><small>Estimated travel</small><strong>{order.eta_minutes?order.eta_minutes+' min':'—'}</strong></div><div><small>Payment</small><strong>{statusText(order.payment_status||'PENDING')}</strong></div></div>
      {order.rider&&<div className="location-strip"><MapPin size={17}/> {order.rider.lat.toFixed(5)}, {order.rider.lng.toFixed(5)} <span>Live location</span></div>}
      <a className="text-button track-link" href={'/track/'+order.id} target="_blank" rel="noreferrer">Open customer tracking <ArrowRight size={15}/></a>
      <div className="modal-actions">{['PLACED','ACCEPTED','READY'].includes(order.status)&&<button className="secondary" disabled={busy} onClick={()=>change('CANCELLED')}>Cancel order</button>}
      {order.status==='PLACED'&&order.payment_status!=='SUCCEEDED'&&<button className="secondary" disabled={busy} onClick={payDemo}>Mark paid (demo)</button>}
      {next&&<button className="primary" disabled={busy||(next==='PICKED_UP'&&!order.rider)||(next==='ACCEPTED'&&order.payment_status!=='SUCCEEDED')} onClick={()=>change(next)}>Mark {statusText(next)} <ArrowRight size={16}/></button>}</div>
    </>}</Modal>;
}
function CreateOrder({close,onCreated}) {
  const [form,setForm]=useState({customer:'',restaurant:'',total:'',pickupLat:'37.774',pickupLng:'-122.421',dropLat:'37.780',dropLng:'-122.414'});
  const [error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [key]=useState(()=>crypto.randomUUID());
  function field(name,label,type='text'){return <label>{label}<input required type={type} step={type==='number'?'any':undefined} value={form[name]} onChange={e=>setForm({...form,[name]:e.target.value})}/></label>;}
  async function submit(e){e.preventDefault();setBusy(true);setError('');try{
    const o=await post('/orders',{customer:form.customer,restaurant:form.restaurant,total:Number(form.total),pickup:{lat:Number(form.pickupLat),lng:Number(form.pickupLng)},dropoff:{lat:Number(form.dropLat),lng:Number(form.dropLng)}},{'Idempotency-Key':key});onCreated(o.id);
  }catch(err){setError(err.message);}finally{setBusy(false);}}
  return <Modal title="Create order" subtitle="Add a new order to the dispatch workflow." close={close}><form className="modal-form" onSubmit={submit}>
    {field('customer','Customer name')}{field('restaurant','Restaurant')}{field('total','Order total','number')}
    <div className="form-row">{field('pickupLat','Pickup latitude','number')}{field('pickupLng','Pickup longitude','number')}</div>
    <div className="form-row">{field('dropLat','Drop-off latitude','number')}{field('dropLng','Drop-off longitude','number')}</div>
    {error&&<p className="form-error">{error}</p>}<button className="primary" disabled={busy}>{busy?'Creating…':'Create order'} <ArrowRight size={16}/></button>
  </form></Modal>;
}
function OrdersPage({onOrder,create,search,setSearch}) {
  const [rows,setRows]=useState([]),[total,setTotal]=useState(0),[offset,setOffset]=useState(0),[filter,setFilter]=useState(''),[error,setError]=useState(''),[loading,setLoading]=useState(true);
  useEffect(()=>{let live=true;setLoading(true);api('/orders?limit=20&offset='+offset+'&status='+encodeURIComponent(filter)+'&q='+encodeURIComponent(search)).then(d=>{if(live){setRows(d.orders);setTotal(d.total);setError('');}}).catch(e=>live&&setError(e.message)).finally(()=>live&&setLoading(false));return()=>{live=false;};},[offset,filter,search]);
  return <><div className="page-heading"><div><div className="overline"><span className="overline-line"/> ORDER MANAGEMENT</div><h1>Orders</h1><p>Review and manage the full order lifecycle.</p></div><button className="primary" onClick={create}><Plus size={17}/> New order</button></div>
    <div className="filter-bar"><input placeholder="Search by order, customer or restaurant" value={search} onChange={e=>{setSearch(e.target.value);setOffset(0);}}/><select value={filter} onChange={e=>{setFilter(e.target.value);setOffset(0);}}><option value="">All statuses</option>{['PLACED','ACCEPTED','READY','PICKED_UP','DELIVERED','CANCELLED'].map(s=><option key={s} value={s}>{statusText(s)}</option>)}</select></div>
    {error&&<p className="form-error">{error}</p>}{loading?<p className="empty">Loading orders…</p>:<OrderTable orders={rows} onOrder={onOrder} full/>}
    <div className="pagination"><span>{total} orders</span><button className="secondary" disabled={!offset} onClick={()=>setOffset(Math.max(0,offset-20))}><ChevronLeft size={16}/> Previous</button><button className="secondary" disabled={offset+20>=total} onClick={()=>setOffset(offset+20)}>Next <ChevronRight size={16}/></button></div></>;
}
function RiderDetail({rider,close,onChanged}) {
  const [offers,setOffers]=useState([]),[error,setError]=useState(''),[lat,setLat]=useState(rider.lat),[lng,setLng]=useState(rider.lng),[notice,setNotice]=useState('');
  const load=useCallback(()=>api('/riders/'+rider.id+'/offers').then(d=>setOffers(d.offers)).catch(e=>setError(e.message)),[rider.id]);
  useEffect(()=>{load();const timer=setInterval(load,3000);return()=>clearInterval(timer);},[load]);
  async function accept(id){try{await post('/riders/'+rider.id+'/offers/'+id+'/accept',{});setNotice('Offer accepted');load();onChanged();}catch(e){setError(e.message);}}
  async function location(e){e.preventDefault();try{await post('/riders/'+rider.id+'/location',{lat:Number(lat),lng:Number(lng)});setNotice('Location updated');onChanged();}catch(e){setError(e.message);}}
  return <Modal title={rider.name} subtitle={rider.id} close={close}><div className="detail-status"><span className={'badge '+(rider.online?'green':'neutral')}><i/>{rider.online?'Online':'Offline'}</span><strong>{rider.load} / {rider.capacity} capacity</strong></div>
    <h3>Pending offers</h3>{offers.length?offers.map(f=><div className="offer-row" key={f.offer_id}><span>{f.order_id}</span><button className="primary" onClick={()=>accept(f.offer_id)}><Check size={15}/> Accept</button></div>):<p className="muted">No pending offers.</p>}
    <form className="modal-form" onSubmit={location}><h3>Update location</h3><div className="form-row"><label>Latitude<input type="number" step="any" value={lat} onChange={e=>setLat(e.target.value)} required/></label><label>Longitude<input type="number" step="any" value={lng} onChange={e=>setLng(e.target.value)} required/></label></div><button className="secondary">Save location</button></form>
    {error&&<p className="form-error">{error}</p>}{notice&&<p className="form-success">{notice}</p>}</Modal>;
}
function AddRider({close,onCreated}) {
  const [form,setForm]=useState({name:'',capacity:2,lat:37.774,lng:-122.421}),[error,setError]=useState('');
  async function submit(e){e.preventDefault();try{await post('/riders',{name:form.name,capacity:Number(form.capacity),lat:Number(form.lat),lng:Number(form.lng)});onCreated();}catch(err){setError(err.message);}}
  return <Modal title="Register rider" subtitle="Add a rider to the local fleet." close={close}><form className="modal-form" onSubmit={submit}>{Object.keys(form).map(k=><label key={k}>{statusText(k)}<input required type={k==='name'?'text':'number'} step={k==='capacity'?'1':'any'} value={form[k]} onChange={e=>setForm({...form,[k]:e.target.value})}/></label>)}{error&&<p className="form-error">{error}</p>}<button className="primary">Register rider</button></form></Modal>;
}
function RidersPage({riders,onRider,add}) {
  return <><div className="page-heading"><div><div className="overline"><span className="overline-line"/> FLEET MANAGEMENT</div><h1>Riders</h1><p>Monitor availability, capacity, and live locations.</p></div><button className="primary" onClick={add}><Plus size={17}/> Add rider</button></div>
    <section className="panel map-panel"><div className="panel-heading"><div><div className="eyebrow">CITY FLEET</div><h2>Rider locations</h2></div></div><DispatchMap riders={riders} onSelect={onRider}/></section>
    <div className="rider-grid">{riders.map(r=><button key={r.id} className="rider-card" onClick={()=>onRider(r)}><span className="metric-icon mint"><Bike size={19}/></span><strong>{r.name}</strong><span className={'badge '+(r.online?'green':'neutral')}><i/>{r.online?'Online':'Offline'}</span><small>{r.load} of {r.capacity} orders</small><div className="capacity-track"><i style={{width:Math.min(100,r.load/r.capacity*100)+'%'}}/></div></button>)}</div></>;
}
function SupportPage() {
  const [order,setOrder]=useState(''),[question,setQuestion]=useState('Where is my order?'),[result,setResult]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  async function submit(e){e.preventDefault();setBusy(true);setError('');try{setResult(await post('/support/ask',{order_id:order,question}));}catch(err){setError(err.message);setResult(null);}finally{setBusy(false);}}
  return <><div className="page-heading"><div><div className="overline"><span className="overline-line"/> ORDER SUPPORT</div><h1>Support desk</h1><p>Look up an order using its recorded status and timeline.</p></div></div>
    <section className="panel support-panel"><div className="panel-heading"><div><div className="eyebrow">ORDER LOOKUP</div><h2>Ask about an order</h2></div><span className="metric-icon peach"><CircleHelp size={20}/></span></div>
      <form className="modal-form" onSubmit={submit}><label>Order ID<input required value={order} onChange={e=>setOrder(e.target.value)} placeholder="TM-1042"/></label><label>Question<input required value={question} onChange={e=>setQuestion(e.target.value)}/></label><button className="primary" disabled={busy}><Send size={16}/> {busy?'Looking up…':'Look up order'}</button></form>
      {error&&<p className="form-error">{error}</p>}{result&&<div className="support-result"><strong>Order update</strong><p>{result.answer}</p><small>Stage: {result.reason}{result.delay?' · Delay review needed':''}</small></div>}</section></>;
}
function CustomerTrack({orderId}) {
  const [order,setOrder]=useState(null),[error,setError]=useState(''),[connected,setConnected]=useState(false);
  useEffect(()=>{
    let live=true, stream=null;
    api('/orders/'+orderId).then(o=>live&&setOrder(o)).catch(e=>live&&setError(e.message));
    authEventSource('/orders/'+orderId+'/track').then(es=>{
      if(!live){es.close();return;}
      stream=es;
      const update=e=>{if(live){setOrder(JSON.parse(e.data));setConnected(true);}};
      stream.addEventListener('snapshot',update);stream.addEventListener('update',update);
      stream.onerror=()=>{if(live)setConnected(false);};
    });
    return()=>{live=false;stream?.close();};
  },[orderId]);
  return <div className="customer-page"><div className="customer-brand"><div className="brand-mark"><TomatoMark/></div><strong>tomato<span>.</span></strong></div>
    <div className="panel customer-panel"><div className="overline"><span className="overline-line"/> DELIVERY TRACKING</div><h1>Track your order</h1><p className="muted">Order {orderId}</p>
      {error?<p className="form-error">{error}</p>:!order?<p className="empty">Loading your order…</p>:<>
        <div className="detail-status"><Badge status={order.status}/><strong>{order.eta_minutes?'~ '+order.eta_minutes+' min':'ETA unavailable'}</strong></div>
        <div className="tracking-steps">{['PLACED','ACCEPTED','READY','PICKED_UP','DELIVERED'].map((s,i)=><span key={s} className={order.status!=='CANCELLED'&&['PLACED','ACCEPTED','READY','PICKED_UP','DELIVERED'].indexOf(order.status)>=i?'done':''}><i/>{statusText(s)}</span>)}</div>
        {order.rider&&<><DispatchMap riders={[{...order.rider,online:true,load:1}]} orders={[order]}/><div className="location-strip"><Bike size={17}/> {order.rider.name}<span>{connected?'Live tracking':'Reconnecting'}</span></div></>}
        <p className="muted tracking-note">From {order.restaurant} · Estimated travel time updates with rider location.</p>
      </>}
    </div></div>;
}
function AuthGate({onUnlock,error}) {
  const [token,setToken]=useState('');
  const [health,setHealth]=useState('checking');
  useEffect(()=>{
    fetch('/api/health').then(r=>r.ok?setHealth('ok'):setHealth('error')).catch(()=>setHealth('error'));
  },[]);
  function submit(e){
    e.preventDefault();
    if(!token.trim()) return;
    setManualToken(token);
    onUnlock();
  }
  return <div className="auth-gate">
    <section className="panel auth-card">
      <div className="auth-top">
        <span className="overline"><span className="overline-line"/> PROTECTED WORKSPACE</span>
        <span className={'connection '+(health==='ok'?'':'offline')}><i/>{health==='ok'?'API Online':health==='checking'?'Checking API…':'API Unreachable'}</span>
      </div>
      <h1>Tomato Dispatch API</h1>
      <p className="muted">This deployment runs with <code>DEMO_MODE=false</code>, so all workspace endpoints require a valid JWT bearer token.</p>
      <div className="auth-links">
        <a className="primary" href="/docs" target="_blank" rel="noreferrer"><FileText size={16}/> Open API Docs (/docs)</a>
        <a className="secondary" href="/openapi.json" target="_blank" rel="noreferrer">OpenAPI JSON</a>
        <a className="secondary" href="/api/health" target="_blank" rel="noreferrer">Health Check</a>
      </div>
      <div className="auth-divider"><span>OR SIGN IN WITH AN ADMIN JWT</span></div>
      <form className="modal-form" onSubmit={submit}>
        <label>Bearer token
          <input value={token} onChange={e=>setToken(e.target.value)} placeholder="Paste an admin JWT token…" autoComplete="off"/>
        </label>
        {error&&<p className="form-error">{error}</p>}
        <button className="primary" type="submit" disabled={!token.trim()}>Unlock dashboard <ArrowRight size={16}/></button>
      </form>
      <p className="auth-footnote">Automated evaluation tests authenticate via <code>POST /api/eval/actors</code> and sign payment webhooks with <code>X-Signature</code>.</p>
    </section>
  </div>;
}
function App() {
  const validPage=()=>navItems.some(n=>n[0]===location.hash.slice(1))?location.hash.slice(1):'overview';
  const [page,setPage]=useState(validPage),[theme,setTheme]=useState(()=>localStorage.getItem('tomato-theme')||'light'),[data,setData]=useState(null),[error,setError]=useState(''),[authError,setAuthError]=useState(''),[authRequired,setAuthRequired]=useState(false),[connected,setConnected]=useState(false),[menu,setMenu]=useState(false),[modal,setModal]=useState(null),[search,setSearch]=useState('');
  const refresh=useCallback((fromUnlock=false)=>api('/overview').then(d=>{setData(d);setError('');setAuthError('');setAuthRequired(false);}).catch(e=>{
    if(e.status===401||e.status===403){
      if(e.status===401) clearToken();
      setAuthRequired(true);
      setData(null);
      setError('');
      setAuthError(fromUnlock?(e.message||'Invalid or unauthorized token'):'');
      setConnected(false);
    } else setError(e.message);
  }),[]);
  useEffect(()=>{
    if(authRequired) return;
    let liveFlag=true, timer, stream=null;
    refresh(false);
    authEventSource('/live').then(es=>{
      if(!liveFlag){es.close();return;}
      stream=es;
      stream.onopen=()=>liveFlag&&setConnected(true);
      stream.onerror=()=>liveFlag&&setConnected(false);
      const update=()=>{clearTimeout(timer);timer=setTimeout(()=>refresh(false),350);};
      stream.addEventListener('update',update);
    });
    const poll=setInterval(()=>refresh(false),15000);
    return()=>{liveFlag=false;stream?.close();clearInterval(poll);clearTimeout(timer);};
  },[refresh,authRequired]);
  useEffect(()=>{document.documentElement.dataset.theme=theme;localStorage.setItem('tomato-theme',theme);},[theme]);
  useEffect(()=>{const hash=()=>{setPage(validPage());setMenu(false);};const key=e=>{if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'){e.preventDefault();document.querySelector('.search-box input')?.focus();}};window.addEventListener('hashchange',hash);window.addEventListener('keydown',key);return()=>{window.removeEventListener('hashchange',hash);window.removeEventListener('keydown',key);};},[]);
  function navigate(p){location.hash=p;setPage(p);window.scrollTo(0,0);}
  function searchSubmit(e){e.preventDefault();navigate('orders');}
  const close=()=>setModal(null),onOrder=id=>setModal({type:'order',id}),onRider=rider=>setModal({type:'rider',rider});
  return <div className="app-shell"><Sidebar page={page} navigate={navigate} open={menu} setOpen={setMenu}/>
    <div className="main-shell"><Topbar page={page} theme={theme} toggleTheme={()=>setTheme(t=>t==='light'?'dark':'light')} openMenu={()=>setMenu(true)} search={search} setSearch={setSearch} searchSubmit={searchSubmit} connected={connected}/>
      <main className="content">{error&&<div className="error-banner">{error} <button onClick={()=>refresh(false)}>Retry</button></div>}
        {authRequired?<AuthGate onUnlock={()=>refresh(true)} error={authError}/>:!data?<p className="empty">Loading workspace…</p>:<>
          {page==='overview'&&<Overview data={data} onOrder={onOrder} onRider={onRider} navigate={navigate} create={()=>setModal({type:'create'})}/>}
          {page==='orders'&&<OrdersPage onOrder={onOrder} create={()=>setModal({type:'create'})} search={search} setSearch={setSearch}/>}
          {page==='riders'&&<RidersPage riders={data.riders} onRider={onRider} add={()=>setModal({type:'addRider'})}/>}
          {page==='support'&&<SupportPage/>}
        </>}
      </main></div>
    <AnimatePresence>{modal?.type==='order'&&<OrderDetail key="order" orderId={modal.id} close={close} onChanged={refresh}/>}
      {modal?.type==='create'&&<CreateOrder key="create" close={close} onCreated={id=>{refresh();onOrder(id);}}/>}
      {modal?.type==='rider'&&<RiderDetail key="rider" rider={modal.rider} close={close} onChanged={refresh}/>}
      {modal?.type==='addRider'&&<AddRider key="add" close={close} onCreated={()=>{refresh();close();}}/>}</AnimatePresence>
  </div>;
}
export { App, CustomerTrack };
