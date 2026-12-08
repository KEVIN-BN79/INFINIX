import { useLocation } from 'react-router';
import InboundsPage from './InboundsPage';
import TunnelPage from '@/pages/openvpn/TunnelPage';

// The Inbounds menu holds the inbound list and the OpenVPN and L2TP server pages.
export default function InboundsEntry() {
  const { hash } = useLocation();
  if (hash === '#openvpn' || hash === '#l2tp') {
    const kind = hash === '#l2tp' ? 'l2tp' : 'openvpn';
    return <TunnelPage key={kind} kind={kind} />;
  }
  return <InboundsPage />;
}
