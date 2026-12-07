import { useLocation } from 'react-router';
import InboundsPage from './InboundsPage';
import OpenVPNPage from '@/pages/openvpn/OpenVPNPage';

// The Inbounds menu holds the inbound list and the OpenVPN server page.
export default function InboundsEntry() {
  const { hash } = useLocation();
  return hash === '#openvpn' ? <OpenVPNPage /> : <InboundsPage />;
}
