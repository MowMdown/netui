// The fork's cards on upstream pages: each page has one <ForkSlot name=... />.
import { lazy, Suspense } from 'preact/compat';
import { Link } from 'wouter-preact';
import type { UciConfig } from '../api/types';
import { Card } from '../components/ui';

const AdGuardCard = lazy(() => import('../features/firewall/AdGuard').then((m) => ({ default: m.AdGuardCard })));
const NetbootCard = lazy(() => import('../features/networks/Netboot').then((m) => ({ default: m.NetbootCard })));

type Slot =
  /** Firewall & Security > Ad Blocking & Filtering, after Ad Blocking. */
  | { name: 'filtering' }
  /** Routing & DNS > DNS. */
  | { name: 'dns' }
  /** Networks, after the guest portal. */
  | { name: 'networks'; dhcp?: UciConfig };

export function ForkSlot(props: Slot) {
  if (props.name === 'filtering')
    return (
      <Suspense fallback={null}>
        <AdGuardCard />
      </Suspense>
    );
  if (props.name === 'dns')
    return (
      <Card
        title="AdGuard Home"
        actions={
          <Link href="/settings/security/filtering" class="text-accent hover:underline">
            Go to AdGuard Home
          </Link>
        }
      >
        <p class="text-xs text-muted">Blocks ads and trackers for every device. Set it up in Firewall &amp; Security.</p>
      </Card>
    );
  if (!props.dhcp) return null;
  return (
    <div class="mt-4">
      <Suspense fallback={null}>
        <NetbootCard dhcp={props.dhcp} />
      </Suspense>
    </div>
  );
}
