import type { Message, Party } from '../../shared/types.ts';
import { useStaff } from './staff.tsx';
import { api } from './lib.ts';

/** Opens WhatsApp with the message already written. The host presses send there. */
export function useSendMessage() {
  return (party: Party, message: Message) => {
    window.open(`https://wa.me/${party.phone}?text=${encodeURIComponent(message.body)}`, 'whatsapp');
    api('POST', `/messages/${message.id}/sent`).catch(() => {});
  };
}

/** A "Send WhatsApp" action for the message that follows an update. It looks the message up when it is tapped. */
export function useWhatsAppAction() {
  const { state, latest } = useStaff();
  const send = useSendMessage();
  return (party: Pick<Party, 'phone' | 'sample'>, id: string) =>
    state.outlet.whatsapp === 'manual' && party.phone && !party.sample
      ? [{
          label: 'Send WhatsApp',
          run: () => {
            const now = latest();
            const [p, m] = [now.parties.find(x => x.id === id), now.messages[id]];
            if (p && m?.status === 'todo') send(p, m);
          },
        }]
      : [];
}

export function useNotify() {
  const { state, act } = useStaff();
  const whatsapp = useWhatsAppAction();
  return (party: Party, tableIds: string[]) => {
    const label = tableIds.map(id => state.tables.find(t => t.id === id)?.label).join(' + ');
    const auto = state.outlet.whatsapp === 'cloud' && party.phone;
    return act(`/parties/${party.id}/notify`, { tableIds }, `Table ${label} is on hold for ${party.name}.${auto ? ' WhatsApp sent.' : ''}`, () => whatsapp(party, party.id));
  };
}
