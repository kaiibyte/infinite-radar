import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MapContainer, TileLayer, Marker, Popup, Polyline, ZoomControl, useMap } from 'react-leaflet';
import L from 'leaflet';
import { Activity, Plane, Search, Radio, Layers, X, Crosshair, ChevronRight, SlidersHorizontal, Globe2, ExternalLink, LogIn, LogOut, Settings, RefreshCw, AlertCircle } from 'lucide-react';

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
function planeIcon(color, selected, heading) {
  return L.divIcon({
    className: 'plane-marker-wrap',
    html: '<div class="plane-marker ' + (selected ? 'selected' : '') + '" style="--plane-color:' + color + ';transform:rotate(' + heading + 'deg)"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5L21 16Z" fill="currentColor"/></svg></div>',
    iconSize: [36, 36], iconAnchor: [18, 18]
  });
}
function FitMap({ flight }) {
  const map = useMap();
  useEffect(() => {
    if (flight && Number.isFinite(flight.lat) && Number.isFinite(flight.lng)) map.flyTo([flight.lat, flight.lng], Math.max(map.getZoom(), 5), { duration: 0.8 });
  }, [flight?.id, map]);
  return null;
}
function App() {
  const [clientId, setClientId] = useState(localStorage.getItem('ir_client_id') || '');
  const [showSettings, setShowSettings] = useState(false);
  const [token, setToken] = useState(() => sessionStorage.getItem('ir_access_token') || '');
  const [query, setQuery] = useState('');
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
  const [mapStyle, setMapStyle] = useState('colorful');
  const [loading, setLoading] = useState(false);
  const [lastUpdate, setLastUpdate] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [server, setServer] = useState('all');
  const [refreshKey, setRefreshKey] = useState(0);
  const pollRef = useRef(null);
  const selected = flights.find(f => f.id === selectedId) || flights[0] || null;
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
  ), [flights, query]);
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

  return <div className="radar-app">
    <MapContainer center={[22,112]} zoom={3} minZoom={2} maxZoom={13} zoomControl={false} scrollWheelZoom touchZoom doubleClickZoom worldCopyJump className="radar-map">
      <TileLayer attribution="Tiles &copy; Esri &mdash; OpenStreetMap contributors" url={mapStyle==='dark'?'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png':'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}'} updateWhenZooming={false} updateWhenIdle keepBuffer={4}/>
      <ZoomControl position="bottomright"/><FitMap flight={selected}/>
      {showRoutes&&route.length>1&&<Polyline positions={route} pathOptions={{color:'#f39a52',weight:3,opacity:.9,dashArray:'8 7'}}/>}
      {visibleFlights.map(f=><Marker key={f.id} position={[f.lat,f.lng]} icon={planeIcon(f.color,selected?.id===f.id,f.heading)} eventHandlers={{click:()=>setSelectedId(f.id)}}><Popup><b>{f.callsign}</b><br/>{f.pilot}<br/>{f.from} → {f.to}</Popup></Marker>)}
    </MapContainer>
    <header className="radar-top">
      <a className="radar-brand" href="#"><span className="brand-glyph"><Radio size={19}/></span><span><b>INFINITE RADAR</b><small>LIVE FLIGHT INTELLIGENCE</small></span></a>
      <div className="radar-search"><Search size={17}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search callsign, pilot, aircraft or airport"/></div>
      <div className="radar-top-actions"><span className={'live-state '+(token?'is-live':'')}><i/>{token?'LIVE':'OFFLINE'}</span><button className="glass-icon" onClick={()=>setShowPilot(true)} title="My Pilot"><Activity size={17}/></button><button className="glass-icon" onClick={()=>setShowSettings(true)} title="Settings"><Settings size={17}/></button>{token?<button className="connect-cta" onClick={signOut}><LogOut size={15}/> Disconnect</button>:<button className="connect-cta" onClick={connect}><LogIn size={15}/> Connect</button>}</div>
    </header>
    <section className="traffic-dock">
      <div className="dock-head"><div><span className="micro-label">WORLDWIDE TRAFFIC</span><h1>Live flights <span>{visibleFlights.length}</span></h1></div><button className="glass-icon" onClick={()=>setFiltersOpen(v=>!v)}><SlidersHorizontal size={16}/></button></div>
      <div className="dock-controls"><label className="session-control"><Globe2 size={15}/><select value={sessionId} onChange={e=>setSessionId(e.target.value)} disabled={!token}><option value="">{token?'Choose server':'Connect to view servers'}</option>{visibleSessions.map(s=><option key={s.id} value={s.id}>{s.name} · {s.userCount??'—'} pilots</option>)}</select></label><button className={'filter-chip '+(filtersOpen?'active':'')} onClick={()=>setFiltersOpen(v=>!v)}><SlidersHorizontal size={14}/> Filters</button></div>
      {filtersOpen&&<div className="filter-drawer"><label>SERVER<select value={server} onChange={e=>setServer(e.target.value)}>{SERVER_TYPES.map(s=><option key={s.value} value={s.value}>{s.label}</option>)}</select></label><label>MAP<select value={mapStyle} onChange={e=>setMapStyle(e.target.value)}><option value="colorful">Classic</option><option value="dark">Night</option></select></label><label className="route-toggle"><input type="checkbox" checked={showRoutes} onChange={e=>setShowRoutes(e.target.checked)}/> Route line</label></div>}
      <div className="traffic-summary"><span><i/>{token?'Infinite Flight connected':'Waiting for connection'}</span><span>{activeSession?.userCount??'—'} pilots</span></div>
      <div className="traffic-list">{visibleFlights.map(f=><button key={f.id} className={'traffic-row '+(selected?.id===f.id?'chosen':'')} onClick={()=>setSelectedId(f.id)}><span className="traffic-plane" style={{'--flight-color':f.color}}><Plane size={17}/></span><span className="traffic-copy"><b>{f.callsign}</b><small>{f.pilot} · {f.aircraft}</small><span>{f.from}<i>→</i>{f.to}</span></span><ChevronRight size={15}/></button>)}{!visibleFlights.length&&<div className="traffic-empty"><Radio size={24}/><b>{token?'No active flights':'Your radar is ready'}</b><p>{token?'Try another server or clear your search.':'Connect to Infinite Flight to see live multiplayer traffic.'}</p>{!token&&<button onClick={connect}>Connect Infinite Flight</button>}</div>}</div>
      <div className="dock-foot"><span className="pulse-dot"/>{token?'Refreshes every 30 seconds':'Infinite Flight Public API v3'}<button onClick={refresh} disabled={!token}><RefreshCw size={13}/> Refresh</button></div>
    </section>
    <div className="map-status"><i/>{activeSession?.name||'WORLD VIEW'} <b>·</b> {lastUpdate?lastUpdate.toLocaleTimeString():'NO LIVE DATA'}</div>
    <div className="map-actions"><button onClick={()=>setShowRoutes(v=>!v)}><Layers size={16}/> Route</button><button onClick={()=>selected&&window.dispatchEvent(new CustomEvent('ir-locate'))}><Crosshair size={16}/> Locate</button></div>
    {selected&&<section className="flight-card">
      <div className="flight-card-top"><div><span className="micro-label">SELECTED FLIGHT</span><h2>{selected.callsign}</h2></div><button className="glass-icon" onClick={()=>setSelectedId('')}><X size={15}/></button></div>
      <div className="flight-aircraft"><span className="aircraft-icon"><Plane size={20}/></span><span><b>{selected.aircraft}</b><small>{selected.pilot}</small></span><span className="flight-phase"><i/> EN ROUTE</span></div>
      <div className="flight-route"><div><small>FROM</small><b>{selected.from}</b></div><div className="route-connector"><i/><span>LIVE ROUTE</span><i/></div><div><small>TO</small><b>{selected.to}</b></div></div>
      <div className="flight-metrics"><div><small>ALTITUDE</small><b>{Math.round(selected.altitude).toLocaleString()} <em>FT</em></b></div><div><small>SPEED</small><b>{Math.round(selected.speed)} <em>KTS</em></b></div><div><small>HEADING</small><b>{Math.round(selected.heading).toString().padStart(3,'0')}°</b></div><div><small>VERT. SPEED</small><b>{Math.round(selected.verticalSpeed).toLocaleString()} <em>FPM</em></b></div></div>
      <div className="flight-coords">POSITION <b>{selected.lat.toFixed(4)}°, {selected.lng.toFixed(4)}°</b></div>
    </section>}
    {error&&<div className="radar-error"><AlertCircle size={16}/>{error}<button onClick={()=>setError('')}><X size={14}/></button></div>}
    <div className="radar-attribution">INFINITE RADAR <span>UNOFFICIAL COMMUNITY PROJECT</span></div>
    {showPilot&&<div className="modal-scrim" onClick={()=>setShowPilot(false)}><section className="radar-modal" onClick={e=>e.stopPropagation()}><div className="modal-head"><div><span className="micro-label">PILOT PROFILE</span><h2>My Pilot</h2></div><button className="glass-icon" onClick={()=>setShowPilot(false)}><X size={16}/></button></div><p>Connect Infinite Flight, then enter your linked forum username or 8-character pilot hash.</p>{!token&&<div className="inline-warning">Connect your Infinite Flight account first.</div>}<div className="pilot-form"><input value={pilotUsername} onChange={e=>setPilotUsername(e.target.value)} placeholder="Forum username or pilot hash" onKeyDown={e=>e.key==='Enter'&&lookupPilot()}/><button className="connect-cta" onClick={lookupPilot} disabled={!token||pilotLoading}>{pilotLoading?'Loading…':'Load stats'}</button></div>{pilotError&&<div className="inline-warning">{pilotError}</div>}{pilotStats&&<><div className="pilot-identity"><b>{pilotStats.discourseUsername||pilotUsername}</b><span>Grade {pilotStats.grade??'—'}</span></div><div className="pilot-grid"><div><small>TOTAL XP</small><b>{Number(pilotStats.xp??pilotGrade?.totalXP??0).toLocaleString()}</b></div><div><small>FLIGHT TIME</small><b>{(Number(pilotStats.flightTime||0)/60).toFixed(1)} hrs</b></div><div><small>LANDINGS</small><b>{Number(pilotStats.landingCount||0).toLocaleString()}</b></div><div><small>ONLINE FLIGHTS</small><b>{Number(pilotStats.onlineFlights||0).toLocaleString()}</b></div><div><small>ATC OPERATIONS</small><b>{Number(pilotStats.atcOperations||0).toLocaleString()}</b></div><div><small>VIOLATIONS</small><b>{Number(pilotStats.violations??pilotGrade?.total12MonthsViolations??0).toLocaleString()}</b></div></div><button className="secondary-action" onClick={loadPilotFlights} disabled={pilotLoading}>Load recent flights</button>{pilotFlights.map((f,i)=><div className="log-row" key={f.id||i}><b>{f.callsign||'Flight'}</b><span>{f.server||'Multiplayer'}</span><span>{Number(f.totalTime||0).toFixed(0)} min</span></div>)}</>}<small className="modal-note">Data is retrieved from Infinite Flight API and is not saved by this site.</small></section></div>}
    {showSettings&&<div className="modal-scrim" onClick={()=>setShowSettings(false)}><section className="radar-modal" onClick={e=>e.stopPropagation()}><div className="modal-head"><div><span className="micro-label">CONNECTION</span><h2>Infinite Flight API</h2></div><button className="glass-icon" onClick={()=>setShowSettings(false)}><X size={16}/></button></div><p>Use an Infinite Flight Public PKCE client. No client secret is needed.</p><label className="modal-label">PUBLIC PKCE CLIENT ID</label><input className="modal-input" value={clientId} onChange={e=>setClientId(e.target.value)} placeholder="Paste your Client ID"/><div className="redirect-panel"><small>REGISTER THIS REDIRECT URI</small><code>{redirectUri}</code><button className="secondary-action" onClick={()=>navigator.clipboard?.writeText(redirectUri)}>Copy redirect URI</button></div><ol className="setup-list"><li>Create a Public PKCE client in Infinite Flight API Keys.</li><li>Add this exact redirect URI to the client.</li><li>Paste the Client ID above and save.</li></ol><a className="api-anchor" href="https://infiniteflight.com/account/api-keys" target="_blank" rel="noreferrer"><ExternalLink size={14}/> Open Infinite Flight API Keys</a><button className="connect-cta save-connection" onClick={saveClient}>Save Client ID</button></section></div>}
    {notice&&<button className="radar-toast" onClick={()=>setNotice('')}>{notice}</button>}
  </div>;
}
export default App;
