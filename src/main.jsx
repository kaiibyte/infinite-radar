import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles.css';

class AppErrorBoundary extends React.Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error) { console.error('Infinite Radar render error:', error); }
  render() {
    if (this.state.error) return <main style={{minHeight:'100dvh',display:'grid',placeItems:'center',padding:24,background:'#080d14',color:'#e7edf3',fontFamily:'system-ui,sans-serif'}}><section style={{maxWidth:560,padding:24,border:'1px solid #744f48',borderRadius:14,background:'#151b25'}}><h1 style={{marginTop:0}}>Infinite Radar couldn't start</h1><p style={{color:'#b8c3d1',lineHeight:1.6}}>The page loaded, but the app encountered a startup error. This diagnostic helps us identify the exact issue.</p><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',padding:12,borderRadius:8,background:'#090e16',color:'#ffb7a8',fontSize:12}}>{String(this.state.error?.message || this.state.error)}</pre><button onClick={() => location.reload()} style={{padding:'10px 14px',border:0,borderRadius:8,background:'#7462d9',color:'white',fontWeight:700}}>Reload app</button></section></main>;
    return this.props.children;
  }
}

createRoot(document.getElementById('root')).render(<React.StrictMode><AppErrorBoundary><App /></AppErrorBoundary></React.StrictMode>);
