import { QueryClientProvider } from '@tanstack/react-query';
import { Component, lazy, StrictMode, Suspense, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router';
import { client } from './api';
import './device';
import './style.css';
import { Button, Splash, Toasts } from './ui';

// Each area is its own download: a customer never loads the owner's screens.
const Customer = lazy(() => import('./customer'));
const Owner = lazy(() => import('./owner/shell'));
const Admin = lazy(() => import('./admin'));
const Landing = lazy(() => import('./landing'));
const SetPassword = lazy(() => import('./auth').then((m) => ({ default: m.SetPassword })));

class Guard extends Component<{ children: ReactNode }, { bad: boolean }> {
  state = { bad: false };
  static getDerivedStateFromError() { return { bad: true }; }
  componentDidCatch(e: Error) {
    // A new release removes old files; one reload fetches the current ones.
    if (/import|fetch|module/i.test(e.message) && !sessionStorage.getItem('reloaded')) { sessionStorage.setItem('reloaded', '1'); location.reload(); }
  }
  render() { return this.state.bad ? <div className="grid min-h-dvh place-content-center gap-4 p-6 text-center"><h1 className="text-2xl">This screen stopped working</h1><p className="text-mute">Reload to continue. Your data is safe.</p><Button onClick={() => location.reload()}>Reload</Button></div> : this.props.children; }
}
createRoot(document.getElementById('root')!).render(<StrictMode><Guard><QueryClientProvider client={client}><Toasts><BrowserRouter>
  <Suspense fallback={<Splash />}><Routes>
    <Route path="/s/:slug/*" element={<Customer />} />
    <Route path="/owner/*" element={<Owner />} />
    <Route path="/admin/*" element={<Admin />} />
    <Route path="/set-password" element={<SetPassword />} />
    <Route path="*" element={<Landing />} />
  </Routes></Suspense>
</BrowserRouter></Toasts></QueryClientProvider></Guard></StrictMode>);
setTimeout(() => sessionStorage.removeItem('reloaded'), 10000);
