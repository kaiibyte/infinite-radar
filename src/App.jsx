import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Map, { Marker, Popup, Source, Layer, NavigationControl } from 'react-map-gl/maplibre';
import 'maplibre-gl/dist/maplibre-gl.css';
import { Activity, Plane, Search, Radio, Layers, X, Crosshair, ChevronRight, SlidersHorizontal, Globe2, ExternalLink, Settings, RefreshCw, AlertCircle } from 'lucide-react';

const API = 'https://api.infiniteflight.com/public/v3';
const AUTH = 'https://api.infiniteflight.com/auth/v2';
const POLL_MS = 30000;
const SERVER_TYPES = [{ value: 'all', label: 'All sessions' }, { value: 'expert', label: 'Expert server' }, { value: 'casual', label: 'Casual server' }, { value: 'training', label: 'Training server' }];
const COLORS = ['#77d7ff', '#b5a2ff', '#f4bd72', '#79dfb7', '#ff91a5', '#a9c4ff'];

function randomString(bytes = 48) {
  const data = new Uint8Array(bytes);
  crypto.getRandomValues(data);
  return Array.from(data, b => b.toString(16).padStart(2, '0')).join('');
}
async function challengeFor(verifier) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return btoa(String.fromCharCode(...new Uint8Array(digest))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function parseResult(payload) {
  if (payload?.errorCode && payload.errorCode !== 0) throw new Error(payload.message || ('Infinite Flight API error ' + payload.errorCode));
  return payload?.result ?? payload?.data ?? payload ?? [];
}
function pick(obj, keys, fallback = null) {
  for (const key of keys) if (obj?.[key] !== undefined && obj[key] !== null && obj[key] !== '') return obj[key];
  return fallback;
}
function normalizeFlight(f, index) {
  const lat = Number(pick(f, ['latitude', 'lat'], NaN));
  const lng = Number(pick(f, ['longitude', 'lon', 'lng'], NaN));
  return {
    id: String(pick(f, ['id', 'flightId'], index)),
    callsign: String(pick(f, ['callsign', 'flightNumber'], 'UNKNOWN')),
    pilot: String(pick(f, ['username', 'pilotName', 'userName'], 'Unknown pilot')),
    aircraft: String(pick(f, ['aircraftName', 'aircraft', 'aircraftType'], 'Unknown aircraft')),
    from: String(pick(f, ['departure', 'departureAirport', 'origin'], '----')),
    to: String(pick(f, ['arrival', 'arrivalAirport', 'destination'], '----')),
    altitude: Number(pick(f, ['altitude', 'altitudeFt'], 0)),
    speed: Number(pick(f, ['speed', 'groundSpeed'], 0)),
    heading: Number(pick(f, ['heading', 'track'], 0)),
    verticalSpeed: Number(pick(f, ['verticalSpeed', 'vertical_speed'], 0)),
    lat, lng,
    color: COLORS[index % COLORS.length],
    raw: f
  };
}
function FitMap({ mapRef, flight }) {
  useEffect(() => {
    const map = mapRef.current?.getMap?.();
    if (map && flight && Number.isFinite(flight.lat) && Number.isFinite(flight.lng)) {
      map.flyTo({ center: [flight.lng, flight.lat], zoom: Math.max(map.getZoom(), 5), duration: 850 });
    }
  }, [flight?.id, mapRef]);
  return null;
}
function App() {
  const [clientId, setClientId] = useState(localStorage.getItem('ir_client_id') || '');
  const [showSettings, setShowSettings] = useState(false);
  const [token, setToken] = useState(() => sessionStorage.getItem('ir_access_token') || '');
  const [query, setQuery] = useState('');
  const [sortBy, setSortBy] = useState('altitude');
  const [showPilot, setShowPilot] = useState(false);
  const [pilotUsername, setPilotUsername] = useState('');
  const [pilotStats, setPilotStats] = useState(null);
  const [pilotGrade, setPilotGrade] = useState(null);
  const [pilotFlights, setPilotFlights] = useState([]);
  const [pilotFlightsLoaded, setPilotFlightsLoaded] = useState(false);
  const [pilotLoading, setPilotLoading] = useState(false);
  const [pilotError, setPilotError] = useState('');
  const [sessions, setSessions] = useState([]);
  const [sessionId, setSessionId] = useState('');
  const [flights, setFlights] = useState([]);
  const [selectedId, setSelectedId] = useState('');
  const [route, setRoute] = useState([]);
  const [menuOpen, setMenuOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [showRoutes, setShowRoutes] = useState(true);
  const [mapStyle, setMapStyle] = useState('dark');
  const mapRef = useRef(null);
  const [loading, setLoading] = useState(false);
  const [lastUpdate, setLastUpdate] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [server, setServer] = useState('all');
  const [refreshKey, setRefreshKey] = useState(0);
  const pollRef = useRef(null);
  const selected = flights.find(f => f.id === selectedId) || flights[0] || null;
  const routeProgress = useMemo(() => {
    if (!selected || route.length < 2) return 0;
    let nearest = 0, best = Infinity;
    route.forEach((point, index) => {
      const distance = (point[0] - selected.lat) ** 2 + (point[1] - selected.lng) ** 2;
      if (distance < best) { best = distance; nearest = index; }
    });
    return Math.round(nearest / (route.length - 1) * 100);
  }, [selected?.id, selected?.lat, selected?.lng, route]);
  const redirectUri = window.location.origin + window.location.pathname;

  const apiFetch = useCallback(async (path, accessToken = token, init = {}) => {
    let activeToken = accessToken;
    let response = await fetch(API + path, { ...init, headers: { ...(init.headers || {}), Authorization: 'Bearer ' + activeToken } });
    if (response.status === 401) {
      const refreshToken = sessionStorage.getItem('ir_refresh_token');
      if (refreshToken && clientId) {
        const body = new URLSearchParams({ grant_type: 'refresh_token', client_id: clientId, refresh_token: refreshToken });
        const refreshed = await fetch(AUTH + '/connect/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
        const data = await refreshed.json();
        if (refreshed.ok && data.access_token) {
          activeToken = data.access_token;
          sessionStorage.setItem('ir_access_token', activeToken);
          if (data.refresh_token) sessionStorage.setItem('ir_refresh_token', data.refresh_token);
          setToken(activeToken);
          response = await fetch(API + path, { ...init, headers: { ...(init.headers || {}), Authorization: 'Bearer ' + activeToken } });
        }
      }
      if (response.status === 401) {
        sessionStorage.removeItem('ir_access_token');
        sessionStorage.removeItem('ir_refresh_token');
        setToken('');
        throw new Error('Your Infinite Flight sign-in expired. Please connect again.');
      }
    }
    if (response.status === 429) throw new Error('Rate limit reached. The tracker will wait before trying again.');
    if (!response.ok) throw new Error('Infinite Flight API returned HTTP ' + response.status);
    return parseResult(await response.json());
  }, [token, clientId]);

  const connect = async () => {
    if (!clientId.trim()) { setShowSettings(true); setNotice('Add your Public PKCE Client ID first.'); return; }
    try {
      const verifier = randomString(48);
      const state = randomString(24);
      const challenge = await challengeFor(verifier);
      sessionStorage.setItem('ir_pkce_verifier', verifier);
      sessionStorage.setItem('ir_oauth_state', state);
      sessionStorage.setItem('ir_oauth_redirect', redirectUri);
      const params = new URLSearchParams({
        response_type: 'code', client_id: clientId.trim(), redirect_uri: redirectUri,
        scope: 'openid profile offline_access', code_challenge: challenge, code_challenge_method: 'S256', state
      });
      window.location.assign(AUTH + '/connect/authorize?' + params.toString());
    } catch (e) { setError(e.message); }
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code');
    if (!code) return;
    const state = params.get('state');
    const savedState = sessionStorage.getItem('ir_oauth_state');
    const verifier = sessionStorage.getItem('ir_pkce_verifier');
    const cleanUrl = window.location.pathname + window.location.hash;
    window.history.replaceState({}, '', cleanUrl);
    if (!state || state !== savedState || !verifier || !clientId) {
      setError('Sign-in could not be verified. Please try connecting again.');
      return;
    }
    (async () => {
      try {
        setLoading(true);
        const body = new URLSearchParams({
          grant_type: 'authorization_code', client_id: clientId, code,
          redirect_uri: sessionStorage.getItem('ir_oauth_redirect') || redirectUri,
          code_verifier: verifier
        });
        const response = await fetch(AUTH + '/connect/token', {
          method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body
        });
        const data = await response.json();
        if (!response.ok || !data.access_token) throw new Error(data.error_description || data.error || 'Token exchange failed.');
        sessionStorage.setItem('ir_access_token', data.access_token);
        if (data.refresh_token) sessionStorage.setItem('ir_refresh_token', data.refresh_token);
        setToken(data.access_token);
        setNotice('Connected to Infinite Flight.');
        setError('');
      } catch (e) { setError(e.message); }
      finally {
        sessionStorage.removeItem('ir_pkce_verifier');
        sessionStorage.removeItem('ir_oauth_state');
        sessionStorage.removeItem('ir_oauth_redirect');
        setLoading(false);
      }
    })();
  }, [clientId]);

  const loadSessions = useCallback(async () => {
    if (!token) return;
    try {
      const data = await apiFetch('/sessions');
      const list = Array.isArray(data) ? data : [];
      setSessions(list);
      setSessionId(current => current || list[0]?.id || '');
      setError('');
    } catch (e) { setError(e.message); }
  }, [token, apiFetch]);

  const loadFlights = useCallback(async (id = sessionId) => {
    if (!token || !id) return;
    try {
      const data = await apiFetch('/sessions/' + encodeURIComponent(id) + '/flights');
      const list = Array.isArray(data) ? data : [];
      const normalized = list.map(normalizeFlight).filter(f => Number.isFinite(f.lat) && Number.isFinite(f.lng));
      setFlights(normalized);
      setSelectedId(current => normalized.some(f => f.id === current) ? current : (normalized[0]?.id || ''));
      setLastUpdate(new Date());
      setError('');
    } catch (e) { setError(e.message); }
  }, [token, sessionId, apiFetch]);

  useEffect(() => {
    if (!token) return;
    loadSessions();
    const sessionTimer = window.setInterval(loadSessions, 10 * 60 * 1000);
    return () => window.clearInterval(sessionTimer);
  }, [token, loadSessions]);

  useEffect(() => {
    if (!token || !sessionId) return;
    loadFlights(sessionId);
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') loadFlights(sessionId);
    }, POLL_MS);
    pollRef.current = timer;
    return () => window.clearInterval(timer);
  }, [token, sessionId, refreshKey, loadFlights]);

  useEffect(() => {
    setRoute([]);
    if (!token || !sessionId || !selected?.id) return;
    let cancelled = false;
    apiFetch('/sessions/' + encodeURIComponent(sessionId) + '/flights/' + encodeURIComponent(selected.id) + '/route')
      .then(data => { if (!cancelled && Array.isArray(data)) setRoute(data.filter(p => Number.isFinite(Number(p.latitude)) && Number.isFinite(Number(p.longitude))).map(p => [Number(p.latitude), Number(p.longitude)])); })
      .catch(() => { if (!cancelled) setRoute([]); });
    return () => { cancelled = true; };
  }, [token, sessionId, selected?.id, apiFetch]);

  const visibleSessions = useMemo(() => sessions.filter(s => {
    if (server === 'all') return true;
    const name = String(s.name || '').toLowerCase();
    return name.includes(server);
  }), [sessions, server]);
  const visibleFlights = useMemo(() => flights.filter(f =>
    (f.callsign + ' ' + f.pilot + ' ' + f.aircraft + ' ' + f.from + ' ' + f.to).toLowerCase().includes(query.toLowerCase())
  ).sort((a,b) => sortBy === 'speed' ? b.speed-a.speed : sortBy === 'callsign' ? a.callsign.localeCompare(b.callsign) : b.altitude-a.altitude), [flights, query, sortBy]);
  const activeSession = sessions.find(s => s.id === sessionId);
  const signOut = () => {
    sessionStorage.removeItem('ir_access_token');
    sessionStorage.removeItem('ir_refresh_token');
    setToken('');
    setSessions([]); setFlights([]); setSelectedId(''); setRoute([]); setLastUpdate(null);
    setNotice('Disconnected.'); setError('');
  };
  const saveClient = () => {
    localStorage.setItem('ir_client_id', clientId.trim());
    setClientId(clientId.trim());
    setShowSettings(false);
    setNotice('Client ID saved on this device.');
  };
  const loadPilotFlights = async () => {
    if (!pilotStats?.userId) return;
    setPilotLoading(true); setPilotError('');
    try {
      const logbook = await apiFetch('/users/' + encodeURIComponent(pilotStats.userId) + '/flights?page=1');
      setPilotFlights(Array.isArray(logbook?.data) ? logbook.data : Array.isArray(logbook) ? logbook : []);
      setPilotFlightsLoaded(true);
    } catch (e) { setPilotError(e.message || 'Could not load flight logbook.'); }
    finally { setPilotLoading(false); }
  };
  const refresh = () => { setLoading(true); setRefreshKey(v => v + 1); window.setTimeout(() => setLoading(false), 900); };
  useEffect(() => {
    const onKeyDown = e => {
      if (e.key === '/' && !['INPUT','TEXTAREA','SELECT'].includes(document.activeElement?.tagName)) { e.preventDefault(); document.querySelector('.wp-search input')?.focus(); }
      if (e.key === 'Escape') { setShowPilot(false); setShowSettings(false); setFiltersOpen(false); document.activeElement?.blur?.(); }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
  const lookupPilot = async () => {
    if (!token) { setPilotError('Connect your Infinite Flight account first.'); return; }
    if (!pilotUsername.trim()) { setPilotError('Enter your linked forum username or 8-character in-game pilot hash.'); return; }
    setPilotLoading(true); setPilotError('');
    try {
      const found = await apiFetch('/users', token, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(/^[A-F0-9]{8}$/i.test(pilotUsername.trim()) ? { userHashes: [pilotUsername.trim().toUpperCase()] } : { discourseNames: [pilotUsername.trim()] })
      });
      const profile = Array.isArray(found) ? found[0] : null;
      if (!profile?.userId) throw new Error('No pilot profile found. Check the username or pilot hash and make sure the forum account is linked if using a username.');
      setPilotStats(profile);
      const grade = await apiFetch('/users/' + encodeURIComponent(profile.userId));
      setPilotGrade(grade || null);
      setPilotFlights([]);
      setPilotFlightsLoaded(false);
    } catch (e) { setPilotError(e.message || 'Could not load pilot statistics.'); }
    finally { setPilotLoading(false); }
  };

  return <div className="radar-app waypoint-shell">
    <Map ref={mapRef} initialViewState={{longitude:112,latitude:22,zoom:2.7}} minZoom={1.5} maxZoom={17}
      mapStyle={mapStyle==='dark'?'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json':'https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json'}
      attributionControl dragRotate={false} pitchWithRotate={false} touchPitch={false} cooperativeGestures={false} className="radar-map">
      <NavigationControl position="bottom-right" showCompass={false}/>
      <FitMap mapRef={mapRef} flight={selected}/>
      {showRoutes&&route.length>1&&<Source id="flight-route" type="geojson" data={{type:'Feature',properties:{},geometry:{type:'LineString',coordinates:route.map(p=>[p[1],p[0]])}}}><Layer id="flight-route-line" type="line" paint={{'line-color':'#8c72ff','line-width':2.5,'line-opacity':.95}}/></Source>}
      {visibleFlights.map(f=><Marker key={f.id} longitude={f.lng} latitude={f.lat} anchor="center" rotation={f.heading}><button className={'plane-marker '+(selected?.id===f.id?'selected':'')} style={{'--plane-color':f.color}} onClick={()=>setSelectedId(f.id)} aria-label={'Select '+f.callsign}><svg viewBox="0 0 24 24"><path d="M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5L21 16Z" fill="currentColor"/></svg></button></Marker>)}
      {selected&&<Popup longitude={selected.lng} latitude={selected.lat} anchor="bottom" closeButton={false} closeOnClick={false} offset={23}><b>{selected.callsign}</b><br/>{selected.aircraft}<br/>{selected.from} → {selected.to}</Popup>}
    </Map>

    <header className="wp-topbar">
      <a className="wp-brand" href="#"><span className="wp-brand-mark"><Radio size={19}/></span><b>INFINITE RADAR</b></a>
      <div className="wp-search"><Search size={16}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search flights, pilots, aircraft…"/><kbd>/</kbd></div>
      <label className="wp-server"><Globe2 size={15}/><select value={sessionId} onChange={e=>setSessionId(e.target.value)} disabled={!token}><option value="">{token?'Select server':'All servers'}</option>{visibleSessions.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select><ChevronRight size={13}/></label>
      <span className={'wp-live '+(token?'active':'')}><i/>{token?'CONNECTED':'OFFLINE'}</span>
      {token?<button className="wp-connect connected" onClick={signOut}>Disconnect</button>:<button className="wp-connect" onClick={connect}>Connect IF</button>}
      <button className="wp-top-icon" onClick={()=>setShowPilot(true)} title="Pilot profile"><Activity size={17}/></button>
      <button className="wp-top-icon" onClick={()=>setShowSettings(true)} title="Settings"><Settings size={17}/></button>
    </header>

    <nav className="wp-rail">
      <button className="selected" title="Live traffic"><Plane size={18}/></button>
      <button onClick={()=>setShowPilot(true)} title="My pilot"><Activity size={18}/></button>
      <button onClick={()=>setShowSettings(true)} title="Map settings"><Layers size={18}/></button>
      <span className="rail-spacer"/>
      <span className="rail-brand">IR</span>
    </nav>

    <aside className="wp-traffic-panel">
      <div className="wp-panel-heading"><div><small>INFINITE FLIGHT · MULTIPLAYER</small><h1>Live traffic <span>{visibleFlights.length}</span></h1></div><button className="wp-panel-icon" onClick={()=>setFiltersOpen(v=>!v)} title="Filters"><SlidersHorizontal size={17}/></button></div>
      <div className="wp-panel-tabs"><span className="active">Flights</span><span className="wp-count">{visibleFlights.length} visible</span><label className="wp-sort">SORT <select value={sortBy} onChange={e=>setSortBy(e.target.value)}><option value="altitude">Altitude</option><option value="speed">Speed</option><option value="callsign">Callsign</option></select></label></div>
      {filtersOpen&&<div className="wp-filter-drawer"><label>SERVER<select value={server} onChange={e=>setServer(e.target.value)}>{SERVER_TYPES.map(s=><option key={s.value} value={s.value}>{s.label}</option>)}</select></label><label>MAP STYLE<select value={mapStyle} onChange={e=>setMapStyle(e.target.value)}><option value="dark">Night</option><option value="light">Light</option></select></label><label className="wp-check"><input type="checkbox" checked={showRoutes} onChange={e=>setShowRoutes(e.target.checked)}/> Show selected route</label></div>}
      <div className="wp-list-meta"><span><i/>{token?'LIVE SESSION':'RADAR PREVIEW'}</span><span>{lastUpdate?lastUpdate.toLocaleTimeString():'—'}</span></div>
      <div className="wp-flight-list">{visibleFlights.map(f=><button key={f.id} className={'wp-flight-row '+(selected?.id===f.id?'active':'')} onClick={()=>setSelectedId(f.id)}>
        <span className="wp-aircraft-icon" style={{'--flight-color':f.color}}><Plane size={18}/></span>
        <span className="wp-flight-info"><b>{f.callsign}</b><small>{f.aircraft}</small><span>{f.from}<i>→</i>{f.to}</span></span>
        <span className="wp-flight-alt"><b>{Math.round(f.altitude/100)/10}k</b><small>FT</small></span>
      </button>)}{!visibleFlights.length&&<div className="wp-empty"><Radio size={24}/><b>{token?'No flights in this session':'Waiting for live traffic'}</b><p>{token?'Try another server or clear your search.':'The map is ready. Live traffic will appear when the approved server feed is connected.'}</p></div>}</div>
      <div className="wp-panel-footer"><span><i/>{token?'Updates every 30 seconds':'INFINITE RADAR'}</span><button onClick={refresh} disabled={!token||loading}><RefreshCw size={14}/>{loading?'Updating':'Refresh'}</button></div>
    </aside>

    <div className="wp-map-tools"><button onClick={()=>setFiltersOpen(v=>!v)} title="Map layers"><Layers size={17}/></button><button onClick={()=>selected&&mapRef.current?.flyTo({center:[selected.lng,selected.lat],zoom:Math.max(mapRef.current.getZoom(),6),duration:900})} title="Center selected aircraft" disabled={!selected}><Crosshair size={17}/></button></div>
    {selected&&<aside className="wp-flight-panel">
      <div className="wp-flight-panel-head"><div><small>FLIGHT DETAILS</small><h2>{selected.callsign}</h2><span>{selected.pilot}</span></div><button className="wp-panel-icon" onClick={()=>setSelectedId('')} title="Close"><X size={16}/></button></div>
      <div className="wp-aircraft-banner"><span><Plane size={23}/></span><div><b>{selected.aircraft}</b><small>INFINITE FLIGHT · MULTIPLAYER</small></div></div>
      <div className="wp-route-block"><div><small>DEPARTURE</small><b>{selected.from}</b></div><div className="wp-route-line"><i/><span>EN ROUTE</span><i/></div><div><small>ARRIVAL</small><b>{selected.to}</b></div></div>
      <div className="wp-progress" title={route.length>1?`Aircraft is near ${routeProgress}% of the recorded route`:'Route progress unavailable'}><span style={{width:route.length>1?routeProgress+'%':'0%'}}/></div>
      <div className="wp-metrics"><div><small>ALTITUDE</small><b>{Math.round(selected.altitude).toLocaleString()} <em>FT</em></b></div><div><small>GROUND SPEED</small><b>{Math.round(selected.speed)} <em>KTS</em></b></div><div><small>HEADING</small><b>{Math.round(selected.heading).toString().padStart(3,'0')}<em>°</em></b></div><div><small>VERTICAL SPEED</small><b>{Math.round(selected.verticalSpeed).toLocaleString()} <em>FPM</em></b></div></div>
      <div className="wp-coordinates"><span>POSITION</span><b>{selected.lat.toFixed(3)}°, {selected.lng.toFixed(3)}°</b></div>
      <button className="wp-follow" onClick={()=>mapRef.current?.flyTo({center:[selected.lng,selected.lat],zoom:Math.max(mapRef.current.getZoom(),6),duration:900})}><Crosshair size={15}/> Follow aircraft</button>
    </aside>}
    <div className="wp-map-footer"><span>INFINITE RADAR</span><i/> COMMUNITY FLIGHT TRACKING</div>
    {error&&<div className="radar-error"><AlertCircle size={16}/>{error}<button onClick={()=>setError('')}><X size={14}/></button></div>}

    {showPilot&&<div className="modal-scrim" onClick={()=>setShowPilot(false)}><section className="radar-modal" onClick={e=>e.stopPropagation()}><div className="modal-head"><div><span className="micro-label">PILOT PROFILE</span><h2>My Pilot</h2></div><button className="glass-icon" onClick={()=>setShowPilot(false)}><X size={16}/></button></div><p>Pilot profile lookup currently needs an authenticated Infinite Flight session.</p>{!token&&<div className="inline-warning">Pilot lookup is unavailable until the public radar feed is configured.</div>}<div className="pilot-form"><input value={pilotUsername} onChange={e=>setPilotUsername(e.target.value)} placeholder="Forum username or pilot hash" onKeyDown={e=>e.key==='Enter'&&lookupPilot()}/><button className="connect-cta" onClick={lookupPilot} disabled={!token||pilotLoading}>{pilotLoading?'Loading…':'Load stats'}</button></div>{pilotError&&<div className="inline-warning">{pilotError}</div>}{pilotStats&&<><div className="pilot-identity"><b>{pilotStats.discourseUsername||pilotUsername}</b><span>Grade {pilotStats.grade??'—'}</span></div><div className="pilot-grid"><div><small>TOTAL XP</small><b>{Number(pilotStats.xp??pilotGrade?.totalXP??0).toLocaleString()}</b></div><div><small>FLIGHT TIME</small><b>{(Number(pilotStats.flightTime||0)/60).toFixed(1)} hrs</b></div><div><small>LANDINGS</small><b>{Number(pilotStats.landingCount||0).toLocaleString()}</b></div><div><small>ONLINE FLIGHTS</small><b>{Number(pilotStats.onlineFlights||0).toLocaleString()}</b></div><div><small>ATC OPERATIONS</small><b>{Number(pilotStats.atcOperations||0).toLocaleString()}</b></div><div><small>VIOLATIONS</small><b>{Number(pilotStats.violations??pilotGrade?.total12MonthsViolations??0).toLocaleString()}</b></div></div><button className="secondary-action" onClick={loadPilotFlights} disabled={pilotLoading}>Load recent flights</button>{pilotFlights.map((f,i)=><div className="log-row" key={f.id||i}><b>{f.callsign||'Flight'}</b><span>{f.server||'Multiplayer'}</span><span>{Number(f.totalTime||0).toFixed(0)} min</span></div>)}</>}<small className="modal-note">Data is retrieved from Infinite Flight API and is not saved by this site.</small></section></div>}
    {showSettings&&<div className="modal-scrim" onClick={()=>setShowSettings(false)}><section className="radar-modal" onClick={e=>e.stopPropagation()}><div className="modal-head"><div><span className="micro-label">MAP & DATA</span><h2>Settings</h2></div><button className="glass-icon" onClick={()=>setShowSettings(false)}><X size={16}/></button></div><p>Map appearance and radar data source.</p><div className="wp-settings-row"><span>Map style</span><div className="wp-style-switch"><button className={mapStyle==='dark'?'active':''} onClick={()=>setMapStyle('dark')}>Dark</button><button className={mapStyle==='light'?'active':''} onClick={()=>setMapStyle('light')}>Light</button></div></div>
      <div className="wp-settings-row wp-client-row"><span>Infinite Flight Public PKCE Client ID</span><input className="modal-input" value={clientId} onChange={e=>setClientId(e.target.value)} placeholder="Paste your Client ID" autoComplete="off"/><button className="connect-cta" onClick={saveClient}>Save Client ID</button></div><div className="wp-settings-row"><span>Show flight route</span><input type="checkbox" checked={showRoutes} onChange={e=>setShowRoutes(e.target.checked)}/></div><div className="inline-warning">For this version, connect with your Infinite Flight Public PKCE client. Each visitor signs in with their own Infinite Flight account. A public no-login radar needs a separately approved server-to-server client.</div><a className="api-anchor" href="https://infiniteflight.com/account/api-keys" target="_blank" rel="noreferrer"><ExternalLink size={14}/> Infinite Flight API settings</a></section></div>}
    {notice&&<button className="radar-toast" onClick={()=>setNotice('')}>{notice}</button>}
  </div>;
}
export default App;
