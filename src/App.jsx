import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import MapGL, { Marker, NavigationControl } from 'react-map-gl/maplibre';
import 'maplibre-gl/dist/maplibre-gl.css';
import { Activity, Plane, Search, MapPin, RadioTower, Layers, ChevronDown, Crosshair, Menu, X, ArrowUpRight, Globe2, Clock3, SlidersHorizontal, PlaneLanding, PlaneTakeoff, Wind, Signal, Info } from 'lucide-react';

const API_BASE = '/api';
const AIRPORTS_URL = 'https://raw.githubusercontent.com/davidmegginson/ourairports-data/main/airports.csv';
const DARK_STYLE = {
  version: 8,
  sources: {
    carto: { type: 'raster', tiles: ['https://basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png'], tileSize: 256, attribution: '© OpenStreetMap contributors © CARTO' }
  },
  layers: [{ id: 'carto-dark', type: 'raster', source: 'carto' }]
};
const LIGHT_STYLE = {
  version: 8,
  sources: {
    carto: { type: 'raster', tiles: ['https://basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png'], tileSize: 256, attribution: '© OpenStreetMap contributors © CARTO' }
  },
  layers: [{ id: 'carto-light', type: 'raster', source: 'carto' }]
};

function csvRows(csv) {
  const lines = csv.split(/\r?\n/);
  const parse = line => {
    const out=[]; let value='', quoted=false;
    for(let i=0;i<line.length;i++){const c=line[i];if(c==='"'){if(quoted&&line[i+1]==='"'){value+='"';i++;}else quoted=!quoted;}else if(c===','&&!quoted){out.push(value);value='';}else value+=c;}
    out.push(value); return out;
  };
  const headers=parse(lines[0]||'');
  const idx=Object.fromEntries(headers.map((v,i)=>[v,i]));
  return lines.slice(1).map(line=>{
    if(!line)return null; const row=parse(line); const get=k=>row[idx[k]]||'';
    const lat=Number(get('latitude_deg')),lon=Number(get('longitude_deg'));
    if(!['large_airport','medium_airport'].includes(get('type'))||!Number.isFinite(lat)||!Number.isFinite(lon))return null;
    return {icao:get('gps_code')||get('ident'),iata:get('iata_code'),name:get('name'),city:get('municipality'),country:get('iso_country'),lat,lon,elevation:Number(get('elevation_ft'))||0};
  }).filter(Boolean);
}

function Brand(){return <div className="brand-mark"><span className="brand-symbol"><Activity size={21}/></span><span><b>INFINITE RADAR</b><small>WORLDWIDE FLIGHT TRACKING</small></span></div>}

function App(){
  const [activeTab,setActiveTab]=useState('Live map');
  const [search,setSearch]=useState('');
  const [searchOpen,setSearchOpen]=useState(false);
  const [airports,setAirports]=useState([]);
  const [airportLoading,setAirportLoading]=useState(true);
  const [selectedAirport,setSelectedAirport]=useState(null);
  const [mapStyle,setMapStyle]=useState('dark');
  const [layersOpen,setLayersOpen]=useState(false);
  const [sidebarOpen,setSidebarOpen]=useState(true);
  const [clock,setClock]=useState(new Date());
  const [feedState,setFeedState]=useState('not-connected');
  const mapRef=useRef(null);

  useEffect(()=>{const t=setInterval(()=>setClock(new Date()),1000);return()=>clearInterval(t);},[]);
  useEffect(()=>{let live=true;fetch(AIRPORTS_URL).then(r=>{if(!r.ok)throw new Error('Airport index unavailable');return r.text();}).then(csv=>{if(live)setAirports(csvRows(csv));}).catch(()=>{}).finally(()=>{if(live)setAirportLoading(false);});return()=>{live=false;};},[]);
  useEffect(()=>{let live=true;fetch(API_BASE+'/realworld/health',{cache:'no-store'}).then(r=>r.ok?r.json():null).then(data=>{if(live&&data?.connected)setFeedState('connected');}).catch(()=>{});return()=>{live=false;};},[]);

  const matches=useMemo(()=>{
    const q=search.trim().toLowerCase(); if(!q)return [];
    return airports.filter(a=>[a.icao,a.iata,a.name,a.city,a.country].some(v=>String(v||'').toLowerCase().includes(q))).slice(0,8);
  },[airports,search]);

  const selectAirport=useCallback(a=>{
    setSelectedAirport(a);setSearch(a.iata||a.icao||a.name);setSearchOpen(false);setActiveTab('Airports');
    mapRef.current?.flyTo({center:[a.lon,a.lat],zoom:9,duration:1100});
  },[]);

  const goHome=()=>{setSelectedAirport(null);mapRef.current?.flyTo({center:[10,18],zoom:2.25,duration:1000});};
  const tabs=[['Live map',Globe2],['Airports',MapPin],['Airlines',RadioTower],['Fleet',Plane],['Statistics',Activity]];
  const currentStyle=mapStyle==='dark'?DARK_STYLE:LIGHT_STYLE;

  return <main className="radar-app">
    <MapGL ref={mapRef} initialViewState={{longitude:10,latitude:18,zoom:2.25}} mapStyle={currentStyle} mapStyleVersion="v8" minZoom={1.5} maxZoom={18} attributionControl={true} dragRotate={false} touchPitch={false} doubleClickZoom={false} className="radar-map">
      {selectedAirport&&<Marker longitude={selectedAirport.lon} latitude={selectedAirport.lat} anchor="center"><div className="airport-pin"><span/><b>{selectedAirport.iata||selectedAirport.icao}</b></div></Marker>}
      <div className="map-controls"><NavigationControl showCompass={false}/></div>
    </MapGL>

    <header className="topbar">
      <button className="mobile-menu icon-button" onClick={()=>setSidebarOpen(v=>!v)} aria-label="Toggle menu"><Menu size={19}/></button>
      <Brand/>
      <div className="global-search">
        <Search size={17}/>
        <input value={search} onChange={e=>{setSearch(e.target.value);setSearchOpen(true);}} onFocus={()=>setSearchOpen(true)} onKeyDown={e=>{if(e.key==='Escape')setSearchOpen(false);if(e.key==='Enter'&&matches[0])selectAirport(matches[0]);}} placeholder="Search flights, aircraft, airports..."/>
        <kbd>⌘ K</kbd>
        {searchOpen&&search.trim()&&<div className="search-results">
          {matches.length?matches.map((a,i)=><button key={a.icao+'-'+i} onClick={()=>selectAirport(a)}><span className="result-code">{a.iata||a.icao}</span><span className="result-copy"><b>{a.name}</b><small>{[a.city,a.country,a.icao].filter(Boolean).join(' · ')}</small></span><span className="result-type">AIRPORT</span></button>):<div className="search-empty">{airportLoading?'Loading airport index…':'No matching airports. Flight search activates when a live data provider is connected.'}</div>}
        </div>}
      </div>
      <div className="topbar-right">
        <div className={'feed-pill '+(feedState==='connected'?'is-connected':'')}><i/>{feedState==='connected'?'DATA CONNECTED':'DATA SOURCE NOT CONNECTED'}</div>
        <button className="icon-button" onClick={()=>setLayersOpen(v=>!v)} aria-label="Map layers"><Layers size={18}/></button>
      </div>
    </header>

    {layersOpen&&<section className="layers-menu"><b>MAP APPEARANCE</b><button className={mapStyle==='dark'?'chosen':''} onClick={()=>{setMapStyle('dark');setLayersOpen(false);}}>Dark map <span/></button><button className={mapStyle==='light'?'chosen':''} onClick={()=>{setMapStyle('light');setLayersOpen(false);}}>Light map <span/></button></section>}

    <aside className={'side-panel '+(!sidebarOpen?'closed':'')}>
      <div className="panel-head"><div><span className="eyebrow">EXPLORE</span><h1>{activeTab}</h1></div><button className="icon-button close-panel" onClick={()=>setSidebarOpen(false)} aria-label="Close panel"><X size={17}/></button></div>
      <nav className="main-nav">{tabs.map(([label,Icon])=><button key={label} className={activeTab===label?'active':''} onClick={()=>{setActiveTab(label);if(label!=='Airports')setSelectedAirport(null);}}><Icon size={17}/><span>{label}</span>{label==='Live map'&&<i className="nav-dot"/>}</button>)}</nav>
      {activeTab==='Live map'?<section className="panel-content">
        <div className="section-title"><span>LIVE AIR TRAFFIC</span><span className="count-chip">—</span></div>
        <div className="empty-feed"><span className="empty-icon"><Plane size={23}/></span><b>Aircraft feed not connected</b><p>Connect a real-world ADS-B data provider to display live aircraft, positions and flight details here.</p></div>
        <div className="data-card"><div className="data-card-icon"><Signal size={17}/></div><div><b>Live data setup</b><p>Provider integration is the next step. No simulated aircraft are being shown.</p></div><ArrowUpRight size={16}/></div>
        <div className="section-title lower"><span>MAP STATUS</span></div>
        <div className="status-row"><span>Basemap</span><b>Online</b></div>
        <div className="status-row"><span>Airport index</span><b>{airportLoading?'Loading':airports.length.toLocaleString()+' airports'}</b></div>
        <div className="status-row"><span>Aircraft positions</span><b className="muted-value">Awaiting provider</b></div>
      </section>:activeTab==='Airports'?<section className="panel-content">
        <div className="section-title"><span>AIRPORT DETAILS</span></div>
        {selectedAirport?<><div className="airport-hero"><span>{selectedAirport.iata||selectedAirport.icao}</span><div><b>{selectedAirport.name}</b><small>{[selectedAirport.city,selectedAirport.country].filter(Boolean).join(', ')}</small></div></div><div className="airport-stats"><div><small>ICAO</small><b>{selectedAirport.icao||'—'}</b></div><div><small>IATA</small><b>{selectedAirport.iata||'—'}</b></div><div><small>ELEVATION</small><b>{selectedAirport.elevation.toLocaleString()} ft</b></div></div><p className="panel-note">Live arrivals and departures will appear here after the real-world flight data provider is connected.</p><button className="subtle-button" onClick={goHome}>Clear airport selection</button></>:<div className="empty-feed"><span className="empty-icon"><MapPin size={22}/></span><b>Explore airports worldwide</b><p>Search an airport by name, city, IATA or ICAO code using the search bar above.</p><small>{airportLoading?'Loading airport database…':airports.length.toLocaleString()+' major airports indexed'}</small></div>}
      </section>:<section className="panel-content"><div className="coming-soon"><span className="empty-icon">{activeTab==='Airlines'?<RadioTower size={22}/>:activeTab==='Fleet'?<Plane size={22}/>:<Activity size={22}/>}</span><b>{activeTab} workspace</b><p>This section will use verified provider data. It will not display invented airline, fleet or traffic statistics.</p><span className="coming-label">DATA INTEGRATION PENDING</span></div></section>}
      <footer className="panel-footer"><span className="footer-brand">INFINITE RADAR</span><span>WORLDWIDE · BETA</span></footer>
    </aside>

    {!sidebarOpen&&<button className="reopen-panel" onClick={()=>setSidebarOpen(true)}><Menu size={17}/> Explore</button>}
    <div className="map-top-label"><span className="map-cross"><Crosshair size={13}/></span><span>GLOBAL VIEW</span><i/></div>
    <div className="map-bottom-left"><div className="map-coord"><Globe2 size={14}/><span>WORLDWIDE COVERAGE</span></div><span className="map-separator"/><span>NO FLIGHT POSITIONS LOADED</span></div>
    <div className="map-bottom-right"><div><Clock3 size={13}/>{clock.toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit',second:'2-digit',timeZone:'UTC'})} UTC</div><button onClick={goHome} title="Reset map"><Crosshair size={16}/></button></div>
    {selectedAirport&&<div className="selected-airport-card"><div className="selected-airport-top"><span>SELECTED AIRPORT</span><button onClick={()=>setSelectedAirport(null)}><X size={15}/></button></div><b>{selectedAirport.name}</b><small>{selectedAirport.iata||selectedAirport.icao} · {[selectedAirport.city,selectedAirport.country].filter(Boolean).join(', ')}</small></div>}
    <div className="map-disclaimer"><Info size={12}/> Live aircraft data requires an external ADS-B provider.</div>
  </main>;
}

export default App;
