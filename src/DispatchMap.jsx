import React, { useState } from 'react';
import { Bike, Minus, Plus, LocateFixed, MapPin } from 'lucide-react';

const project=(lat,lng)=>[(lng+122.459)/0.078*900,(37.799-lat)/0.05*360];
export default function DispatchMap({riders=[],orders=[],selected,onSelect}) {
  const [zoom,setZoom]=useState(1);
  const visible=riders.filter(r=>r.online);
  const width=900/zoom,height=360/zoom;
  return <div className="map-canvas">
    <svg viewBox={`${(900-width)/2} ${(360-height)/2} ${width} ${height}`} preserveAspectRatio="xMidYMid slice" role="img" aria-label="Schematic dispatch map with live rider positions">
      <defs>
        <pattern id="blocks" width="47" height="30" patternUnits="userSpaceOnUse" patternTransform="rotate(-18)">
          <rect width="47" height="30" fill="var(--map-ground)"/>
          <rect x="3" y="3" width="41" height="24" rx="2" fill="var(--map-block)"/>
          <path d="M0 0H47M0 0V30" stroke="var(--map-road)" strokeWidth="4"/>
          <path d="M6 15H40" stroke="var(--map-ground)" strokeWidth="1"/>
        </pattern>
        <pattern id="parklines" width="13" height="13" patternUnits="userSpaceOnUse" patternTransform="rotate(35)">
          <rect width="13" height="13" fill="var(--map-park)"/><path d="M0 0V13" stroke="var(--map-parkline)" strokeWidth="2"/>
        </pattern>
        <filter id="pinshadow" x="-50%" y="-50%" width="200%" height="200%"><feDropShadow dx="0" dy="2" stdDeviation="2" floodOpacity=".2"/></filter>
      </defs>
      <rect width="900" height="360" fill="url(#blocks)"/>
      <path d="M0 0H187L151 36 102 57 70 100 0 113Z" fill="url(#parklines)"/>
      <path d="M71 225L164 192 205 245 115 279Z M460 16L518 0 550 49 490 67Z M347 290L409 266 434 310 370 335Z M690 115L731 101 749 138 707 153Z" fill="url(#parklines)" stroke="var(--map-parkline)" strokeWidth="2"/>
      <path d="M900 0H832L821 35 834 63 812 86 824 115 802 145 814 175 796 202 817 232 808 268 837 302 830 360H900Z" fill="var(--map-water)" stroke="var(--map-shore)" strokeWidth="3"/>
      <g fill="none" strokeLinecap="round">
        <path d="M-20 179 Q160 154 280 117 T530 75 T820 21 M-20 323 Q190 264 320 216 T560 145 T811 96 M106 -20 Q192 97 272 187 T411 380 M391 -20 Q469 98 536 185 T677 380" stroke="var(--map-road-edge)" strokeWidth="12"/>
        <path d="M-20 179 Q160 154 280 117 T530 75 T820 21 M-20 323 Q190 264 320 216 T560 145 T811 96 M106 -20 Q192 97 272 187 T411 380 M391 -20 Q469 98 536 185 T677 380" stroke="var(--map-road)" strokeWidth="8"/>
        <path d="M-20 323 Q190 264 320 216 T560 145 T811 96" stroke="var(--map-route)" strokeWidth="2"/>
      </g>
      <g className="map-labels" fill="var(--map-label)" fontSize="10" fontWeight="700" letterSpacing="1.8">
        <text x="92" y="140">INDIRANAGAR</text><text x="302" y="69">MG ROAD</text>
        <text x="466" y="237">KORAMANGALA</text><text x="650" y="68">WHITEFIELD</text>
        <text x="178" y="317">JAYANAGAR</text><text x="844" y="210" transform="rotate(-75 844 210)" fill="var(--map-label)">LAKE</text>
      </g>
      {orders.filter(o=>o.rider).slice(0,6).map(o=>{
        const [x,y]=project(o.rider.lat,o.rider.lng),[a,b]=project(o.drop_lat,o.drop_lng);
        return <path key={o.id} d={`M${x} ${y} Q${(x+a)/2+22} ${(y+b)/2-15} ${a} ${b}`} stroke="#4f46e5" strokeWidth="2.5" strokeDasharray="5 5" fill="none" opacity=".85"/>;
      })}
      {visible.map((r,i)=>{
        const [x,y]=project(r.lat,r.lng);
        return <g key={r.id} transform={`translate(${x} ${y})`} className="map-pin" onClick={()=>onSelect?.(r)} role="button" tabIndex="0" onKeyDown={e=>{if(e.key==='Enter')onSelect?.(r);}} aria-label={r.name}>
          <circle r="15" fill={r.load?'#4f46e5':'#0d9488'} opacity=".16"/>
          <circle r={selected===r.id?12:10} fill={r.load?'#4f46e5':'#0d9488'} stroke="white" strokeWidth="2" filter="url(#pinshadow)"/>
          <Bike x="-6" y="-6" width="12" height="12" color="white" strokeWidth="2.4"/>
        </g>;
      })}
    </svg>
    <div className="map-controls">
      <button aria-label="Zoom in" onClick={()=>setZoom(z=>Math.min(2,z+.25))}><Plus size={16}/></button>
      <button aria-label="Zoom out" onClick={()=>setZoom(z=>Math.max(1,z-.25))}><Minus size={16}/></button>
      <button aria-label="Reset map view" onClick={()=>setZoom(1)}><LocateFixed size={16}/></button>
    </div>
    <div className="map-caption"><MapPin size={12}/> City view · schematic</div>
  </div>;
}
