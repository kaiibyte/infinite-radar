import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles.css';

class AppErrorBoundary extends React.Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error) { console.error('Infinite Radar render error:', error); }
  render() {
    if (this.state.error) return <main style={{minHeight:'100dvh',display:'grid',placeItems:'center',padding:24,background:'#e9eee7',color:'#26382f',fontFamily:'system-ui,sans-serif'}}><section style={{maxWidth:560,padding:24,border:'1px solid #d6c6a8',borderRadius:14,background:'#fbf8ef'}}><h1 style={{marginTop:0}}>Infinite Radar couldn't start</h1><p style={{color:'#718174',lineHeight:1.6}}>The page loaded, but the app encountered a startup error. This diagnostic helps us identify the exact issue.</p><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',padding:12,borderRadius:8,background:'#f2eee3',color:'#8c5147',fontSize:12}}>{String(this.state.error?.message || this.state.error)}</pre><button onClick={() => location.reload()} style={{padding:'10px 14px',border:0,borderRadius:8,background:'#477d68',color:'white',fontWeight:700}}>Reload app</button></section></main>;
    return this.props.children;
  }
}

createRoot(document.getElementById('root')).render(<React.StrictMode><AppErrorBoundary><App /></AppErrorBoundary></React.StrictMode>);
