import '@fontsource-variable/figtree';
import './app.css';
import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { Route, Switch } from 'wouter';
import { Loading, Toasts } from './ui.tsx';
import { Join, Place } from './pages/Guest.tsx';

// Guests load only their own two pages. Staff pages come separately.
const Staff = lazy(() => import('./pages/Staff.tsx'));
const welcome = () => import('./pages/Welcome.tsx');
const Welcome = lazy(() => welcome().then(m => ({ default: m.Welcome })));
const Login = lazy(() => welcome().then(m => ({ default: m.Login })));
const Pair = lazy(() => welcome().then(m => ({ default: m.Pair })));
const Demo = lazy(() => welcome().then(m => ({ default: m.Demo })));
const Start = lazy(() => welcome().then(m => ({ default: m.Start })));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Toasts>
      <Suspense fallback={<Loading />}>
        <Switch>
          <Route path="/q/:slug">{p => <Join slug={p.slug} />}</Route>
          <Route path="/q/:slug/:token">{p => <Place slug={p.slug} token={p.token} />}</Route>
          <Route path="/" component={Welcome} />
          <Route path="/login" component={Login} />
          <Route path="/pair" component={Pair} />
          <Route path="/start" component={Start} />
          <Route path="/demo" component={Demo} />
          <Route component={Staff} />
        </Switch>
      </Suspense>
    </Toasts>
  </StrictMode>,
);
