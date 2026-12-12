// Network boot into netboot.xyz (model/netboot.ts). The router downloads the
// loaders once (netui.netboot), then dnsmasq serves them over TFTP.

import { useMemo, useState } from 'preact/hooks';
import type { UciConfig } from '../../api/types';
import { netbootDownload, netbootRemove, useNetboot } from '../../api/netboot';
import { getSession } from '../../api/ubus';
import { useApply } from '../../api/useApply';
import { LOADERS, netbootOps, readNetboot } from '../../model/netboot';
import { useDraft } from '../../lib/useDraft';
import { Banner, Button, Card, Spinner, ToggleRow } from '../../components/ui';
import { SaveRow } from '../internet/Services';

const PLAN = { returnTo: '/settings/networks' };

const HINT =
  "Computers set to boot from the network (PXE) get netboot.xyz's menu: installers for Linux, Windows tools, rescue disks and more, loaded from the internet.";

export function NetbootCard({ dhcp }: { dhcp: UciConfig }) {
  const apply = useApply();
  const status = useNetboot();
  const files = status.data?.files ?? [];
  const dir = status.data?.dir ?? '';
  const nb = useMemo(() => readNetboot(dhcp, dir), [dhcp, dir]);
  const source = useMemo(() => ({ on: nb.on }), [nb.on]);
  const { draft, dirty, reset, update } = useDraft(source);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!status.data || !draft) return null;
  const admin = !getSession()?.readOnly;
  const s = status.data;

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      void status.refetch();
    }
  };

  if (!files.length)
    return (
      <Card title="Network Boot">
        <p class="pb-3 text-sm text-muted">{HINT}</p>
        {(error || s.error) && (
          <div class="pb-3">
            <Banner tone="bad" role="alert">
              The download failed: {error ?? s.error}
            </Banner>
          </div>
        )}
        {s.downloading ? (
          <p class="flex items-center gap-2 pb-2 text-sm">
            <Spinner /> Downloading netboot.xyz…
          </p>
        ) : (
          admin && (
            <Button variant="primary" disabled={busy} onClick={() => void run(netbootDownload)}>
              Download netboot.xyz (about 2.5 MB)
            </Button>
          )
        )}
      </Card>
    );

  return (
    <Card title="Network Boot">
      <ToggleRow label="Boot computers into netboot.xyz" hint={HINT} checked={draft.on} disabled={!admin} onChange={(on) => update({ on })} />
      <p class="pb-2 text-xs text-muted">
        For {LOADERS.filter((l) => files.includes(l.file)).map((l) => l.label).join(', ')}. Secure Boot must be off.
      </p>
      {nb.otherTftp && (
        <div class="pb-2">
          <Banner tone="warn">The router already serves files from {nb.otherTftp} over TFTP. Turning this on replaces that.</Banner>
        </div>
      )}
      {error && (
        <div class="pb-2">
          <Banner tone="bad" role="alert">
            {error}
          </Banner>
        </div>
      )}
      {admin && !nb.on && !dirty && (
        <div class="pb-2">
          <Button disabled={busy} onClick={() => void run(netbootRemove)}>
            Remove netboot.xyz
          </Button>
        </div>
      )}
      <SaveRow dirty={dirty} valid onReset={reset} onApply={() => void apply.start(netbootOps(dhcp, draft.on, dir, files), PLAN)} />
    </Card>
  );
}
