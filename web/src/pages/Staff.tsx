import { Redirect, Route, Switch } from 'wouter';
import { StaffProvider } from '../staff.tsx';
import { Host } from './Host.tsx';
import { Setup } from './Setup.tsx';
import { Today } from './Today.tsx';

export default function Staff() {
  return (
    <StaffProvider>
      <Switch>
        <Route path="/host"><Host tab="queue" /></Route>
        <Route path="/tables"><Host tab="tables" /></Route>
        <Route path="/today"><Today /></Route>
        <Route path="/setup/:section?">{p => <Setup section={p.section} />}</Route>
        <Route><Redirect to="/host" replace /></Route>
      </Switch>
    </StaffProvider>
  );
}
