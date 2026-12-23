import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MapContainer, TileLayer, Marker, Popup, Polyline, ZoomControl, useMap } from 'react-leaflet';
import L from 'leaflet';
import { Activity, Plane, Search, Radio, Layers, Menu, X, Crosshair, ChevronRight, Navigation, Gauge, Compass, Clock3, SlidersHorizontal, Wifi, Globe2, ExternalLink, LogIn, LogOut, Settings, RefreshCw, AlertCircle } from 'lucide-react';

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

  return <div className="app-shell">
    <header className="topbar">
      <button className="mobile-menu icon-button" onClick={() => setMenuOpen(!menuOpen)} aria-label="Toggle menu">{menuOpen ? <X/> : <Menu/>}</button>
      <a className="brand" href="#"><span className="brand-mark"><Radio size={19}/></span><span>INFINITE<span className="brand-accent"> RADAR</span><small>INFINITE FLIGHT MULTIPLAYER</small></span></a>
      <div className="top-search"><Search size={17}/><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search callsign, pilot, aircraft or airport..."/></div>
      <div className="top-actions">
        <div className={'connection ' + (token ? 'connected' : '')}><i/> {token ? 'LIVE CONNECTED' : 'NOT CONNECTED'}</div>
        <button className="icon-button" onClick={() => setShowSettings(true)} aria-label="API settings"><Settings size={17}/></button>
        {token ? <button className="connect-button" onClick={signOut}><LogOut size={15}/> <span>Disconnect</span></button> : <button className="connect-button" onClick={connect}><LogIn size={15}/> <span>Connect</span></button>}
      </div>
    </header>
    <main className="workspace">
      <aside className={'sidebar ' + (menuOpen ? 'open' : '')}>
        <div className="sidebar-heading"><div><span className="eyebrow">FLIGHT OPERATIONS</span><h2>Live traffic</h2></div><button className="icon-button subtle" onClick={() => setFiltersOpen(!filtersOpen)}><SlidersHorizontal size={17}/></button></div>
        <div className="session-select"><Globe2 size={16}/><select value={sessionId} onChange={e => setSessionId(e.target.value)} disabled={!token}><option value="">{token ? 'Choose a session' : 'Connect to load sessions'}</option>{visibleSessions.map(s => <option key={s.id} value={s.id}>{s.name} · {s.userCount ?? '—'} pilots</option>)}</select><ChevronRight size={15}/></div>
        <div className="stats-row"><div className="stat-card"><strong>{activeSession?.userCount ?? '—'}</strong><span>LIVE PILOTS</span></div><div className="stat-card"><strong>{flights.length}</strong><span>ACTIVE FLIGHTS</span></div></div>
        {filtersOpen && <div className="filter-panel"><label className="toggle-line">Show route line<input type="checkbox" checked={showRoutes} onChange={e => setShowRoutes(e.target.checked)}/></label><label className="toggle-line">Server filter<select value={server} onChange={e => setServer(e.target.value)}>{SERVER_TYPES.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}</select></label><label className="toggle-line">Map style<select value={mapStyle} onChange={e => setMapStyle(e.target.value)}><option value="colorful">Colorful</option><option value="dark">Dark</option></select></label></div>}
        <div className="list-title"><span>FLIGHTS IN SESSION</span><span className="count">{visibleFlights.length}</span></div>
        <div className="flight-list">{visibleFlights.map(f => <button key={f.id} className={'flight-item ' + (selected?.id === f.id ? 'active' : '')} onClick={() => { setSelectedId(f.id); setMenuOpen(false); }}><span className="flight-symbol" style={{'--flight-color':f.color}}><Plane size={17}/></span><span className="flight-main"><strong>{f.callsign}</strong><small>{f.pilot} · {f.aircraft}</small><span className="route-label">{f.from}<b>→</b>{f.to}</span></span><ChevronRight className="flight-chevron" size={16}/></button>)}
          {!visibleFlights.length && <div className="empty-list">{token ? 'No active flights found in this session.' : 'Connect your Infinite Flight account to load live multiplayer traffic.'}</div>}
        </div>
        <div className="sidebar-foot"><span className="pulse-dot"/> {token ? 'Polling every 30 seconds' : 'Waiting for Infinite Flight connection'}</div>
      </aside>
      <section className="map-area">
        <div className="map-toolbar"><div className="map-title"><span className="live-pill"><i/> {token ? 'LIVE MULTIPLAYER' : 'AWAITING CONNECTION'}</span><span className="map-subtitle">{activeSession?.name || 'World overview'} <b>·</b> Infinite Flight</span></div><div className="map-tools"><button className="tool-button" onClick={() => setShowPilot(true)}><Activity size={16}/><span>My Pilot</span></button><button className="tool-button" onClick={() => setShowRoutes(!showRoutes)}><Layers size={16}/><span>Route</span></button><button className="tool-button" onClick={refresh} disabled={!token}><RefreshCw size={15}/><span>Refresh</span></button><button className="tool-button" onClick={() => selected && window.dispatchEvent(new CustomEvent('ir-locate'))}><Crosshair size={16}/><span>Locate</span></button></div></div>
        <MapContainer center={[22,112]} zoom={3} minZoom={2} maxZoom={12} zoomControl={false} scrollWheelZoom={true} touchZoom={true} doubleClickZoom={true} zoomAnimation={false} fadeAnimation={false} markerZoomAnimation={false} zoomSnap={1} zoomDelta={1} worldCopyJump className="radar-map">
          <TileLayer attribution={mapStyle === 'dark' ? '&copy; OpenStreetMap contributors &copy; CARTO' : 'Tiles &copy; Esri &mdash; Sources: Esri, HERE, Garmin, FAO, NOAA, USGS, OpenStreetMap contributors'} url={mapStyle === 'dark' ? 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png' : 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}'} updateWhenZooming={false} updateWhenIdle={true} keepBuffer={3}/>
          <ZoomControl position="bottomright"/>
          <FitMap flight={selected}/>
          {showRoutes && route.length > 1 && <Polyline positions={route} pathOptions={{color:selected?.color || '#77d7ff',weight:2,opacity:.8,dashArray:'7 8'}}/>}
          {visibleFlights.map(f => <Marker key={f.id} position={[f.lat,f.lng]} icon={planeIcon(f.color, selected?.id === f.id, f.heading)} eventHandlers={{click:() => setSelectedId(f.id)}}><Popup><strong>{f.callsign}</strong><br/>{f.pilot}<br/>{f.from} → {f.to}</Popup></Marker>)}
        </MapContainer>
        <div className="map-legend"><span><i className="legend-plane"/> Live aircraft</span><span><i className="legend-route"/> Selected route</span></div>
        <div className="map-watermark">INFINITE RADAR <span>·</span> SIMULATOR DATA</div>
      </section>
      <aside className="details-panel">
        <div className="detail-head"><div><span className="eyebrow">FLIGHT DETAILS</span><h2>{selected?.callsign || 'No selection'}</h2></div><span className="status-chip"><i/> {selected ? 'En route' : 'Standby'}</span></div>
        {selected ? <>
          <div className="aircraft-hero"><div className="aircraft-orbit"><div className="orbit-ring"/><Plane size={48} strokeWidth={1.15}/></div><span className="aircraft-type">{selected.aircraft}</span><span className="pilot-name">PILOT <b>{selected.pilot}</b></span></div>
          <div className="route-card"><div className="airport"><span>ORIGIN</span><strong>{selected.from}</strong><small>Departure</small></div><div className="route-line"><i/><span>FLIGHT ROUTE</span><i/></div><div className="airport right"><span>DESTINATION</span><strong>{selected.to}</strong><small>Arrival</small></div></div>
          <div className="detail-section-title">LIVE TELEMETRY <span>SIMULATOR</span></div>
          <div className="telemetry-grid"><div className="telemetry"><Gauge/><span>ALTITUDE</span><strong>{Math.round(selected.altitude).toLocaleString()} ft</strong></div><div className="telemetry"><Activity/><span>GROUND SPEED</span><strong>{Math.round(selected.speed)} kts</strong></div><div className="telemetry"><Compass/><span>HEADING</span><strong>{Math.round(selected.heading).toString().padStart(3,'0')}°</strong></div><div className="telemetry"><Navigation/><span>VERTICAL SPEED</span><strong>{Math.round(selected.verticalSpeed).toLocaleString()} fpm</strong></div></div>
          <div className="coordinates">POSITION <b>{selected.lat.toFixed(4)}, {selected.lng.toFixed(4)}</b></div>
        </> : <div className="empty-details"><Plane size={34}/><p>Connect to Infinite Flight and choose a multiplayer session to see aircraft details.</p></div>}
        {error && <div className="api-notice"><div className="notice-icon"><AlertCircle size={17}/></div><div><strong>Connection notice</strong><p>{error}</p></div></div>}
        {!token && <button className="primary-button" onClick={connect}><LogIn size={16}/> Connect Infinite Flight</button>}
        {token && <div className="last-update"><span className="pulse-dot"/> Last update: {lastUpdate ? lastUpdate.toLocaleTimeString() : 'Loading…'}</div>}
      </aside>
    </main>
    {showPilot && <div className="modal-backdrop pilot-backdrop" onClick={() => setShowPilot(false)}><section className="pilot-modal" onClick={e => e.stopPropagation()}>
      <div className="modal-title"><div><span className="eyebrow">PERSONAL FLIGHT PROFILE</span><h2>My Pilot</h2></div><button className="icon-button" onClick={() => setShowPilot(false)}><X size={17}/></button></div>
      <p className="pilot-intro">Connect your Infinite Flight account, then look up the forum username linked to your pilot profile. Your stats come directly from Infinite Flight.</p>
      {!token && <div className="pilot-connect-note">Connect Infinite Flight first using the Connect button in the top bar.</div>}
      <div className="pilot-lookup"><input value={pilotUsername} onChange={e => setPilotUsername(e.target.value)} placeholder="Linked forum username or 8-character pilot hash" onKeyDown={e => e.key === 'Enter' && lookupPilot()}/><button className="primary-button" onClick={lookupPilot} disabled={!token || pilotLoading}>{pilotLoading ? 'Loading…' : 'Load my stats'}</button></div>
      {pilotError && <div className="api-notice"><div className="notice-icon"><AlertCircle size={17}/></div><div><strong>Profile lookup</strong><p>{pilotError}</p></div></div>}
      {pilotStats && <><div className="pilot-profile-heading"><div className="pilot-avatar"><Plane size={23}/></div><div><strong>{pilotStats.discourseUsername || pilotUsername}</strong><span>{pilotStats.virtualOrganization || 'Infinite Flight pilot'}</span></div><span className="pilot-grade">GRADE {pilotStats.grade ?? '—'}</span></div>
        <div className="pilot-stat-grid">
          <div><span>TOTAL XP</span><strong>{Number(pilotStats.xp ?? pilotGrade?.totalXP ?? 0).toLocaleString()}</strong></div>
          <div><span>GRADE</span><strong>{pilotStats.grade ?? '—'}</strong></div>
          <div><span>FLIGHT TIME</span><strong>{(Number(pilotStats.flightTime || 0) / 60).toFixed(1)} hrs</strong></div>
          <div><span>LANDINGS</span><strong>{Number(pilotStats.landingCount || 0).toLocaleString()}</strong></div>
          <div><span>ONLINE FLIGHTS</span><strong>{Number(pilotStats.onlineFlights || 0).toLocaleString()}</strong></div>
          <div><span>ATC OPERATIONS</span><strong>{Number(pilotStats.atcOperations || 0).toLocaleString()}</strong></div>
          <div><span>VIOLATIONS</span><strong>{Number(pilotStats.violations ?? pilotGrade?.total12MonthsViolations ?? 0).toLocaleString()}</strong></div>
          <div><span>ATC RANK</span><strong>{pilotStats.atcRank == null ? '—' : pilotStats.atcRank}</strong></div>
        </div>
        <div className="pilot-log-title">RECENT FLIGHTS <span>PAGE 1</span></div>
        {pilotFlights.length ? <div className="pilot-flight-log">{pilotFlights.slice(0,8).map((flight,i)=><div key={flight.id || i}><strong>{flight.callsign || 'Flight'}</strong><span>{flight.server || 'Multiplayer'}</span><b>{Number(flight.totalTime || 0).toFixed(0)} min</b></div>)}</div> : pilotFlightsLoaded ? <div className="pilot-empty">No flight log entries were returned.</div> : <button className="pilot-log-button" onClick={loadPilotFlights} disabled={pilotLoading}>{pilotLoading ? 'Loading logbook…' : 'Load recent flights'}</button>}
      </>}
      <small className="privacy-note">Profile lookup uses the official Infinite Flight Public API v3. Stats and flight records are displayed in this session only; Infinite Radar does not save them.</small>
    </section></div>}
    <footer className="statusbar"><div><span className="pulse-dot"/> {token ? 'CONNECTED' : 'DISCONNECTED'} <b>·</b> {loading ? 'UPDATING' : 'SYSTEM READY'}</div><div><span>MAP: {mapStyle === 'dark' ? 'CARTO DARK' : 'ESRI STREET'}</span><b>·</b><span>DATA: INFINITE FLIGHT API V3</span><b>·</b><Clock3 size={13}/><span>{lastUpdate ? lastUpdate.toLocaleTimeString() : 'AWAITING DATA'}</span></div><div>INDEPENDENT COMMUNITY PROJECT</div></footer>
    {showSettings && <div className="modal-backdrop" onClick={() => setShowSettings(false)}><section className="settings-modal" onClick={e => e.stopPropagation()}><div className="modal-title"><div><span className="eyebrow">CONNECTION SETUP</span><h2>Infinite Flight API</h2></div><button className="icon-button" onClick={() => setShowSettings(false)}><X size={17}/></button></div><p>Infinite Radar uses Infinite Flight's official Public API v3 with OAuth sign-in. Create a <b>Public PKCE</b> client; no client secret or backend is needed.</p><label className="field-label">PUBLIC PKCE CLIENT ID</label><input className="client-input" value={clientId} onChange={e => setClientId(e.target.value)} placeholder="Paste your Infinite Flight Client ID"/><div className="redirect-box"><span>REGISTER THIS REDIRECT URI IN YOUR IF CLIENT</span><code>{redirectUri}</code><button onClick={() => navigator.clipboard?.writeText(redirectUri)}>Copy redirect URI</button></div><ol className="setup-steps"><li>Open Infinite Flight API Keys and create a Public PKCE client.</li><li>Add the redirect URI shown above to that client.</li><li>Paste the Client ID here and save.</li><li>Tap Connect and approve Infinite Radar.</li></ol><a className="api-link" href="https://infiniteflight.com/account/api-keys" target="_blank" rel="noreferrer"><ExternalLink size={14}/> Open Infinite Flight API Keys</a><button className="primary-button save-client" onClick={saveClient}>Save Client ID</button><small className="privacy-note">Your Client ID is saved on this device. Access tokens stay in this browser session. Live data is used only in memory and is not stored by Infinite Radar.</small></section></div>}
    {notice && <div className="toast" onClick={() => setNotice('')}>{notice}</div>}
  </div>;
}
export default App;
