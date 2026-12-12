import { useLayoutEffect, useState } from 'preact/hooks';
import { useQueryClient } from '@tanstack/react-query';
import { addonJob, packagesKey, usePackages } from '../api/packages';
import { useUci } from '../api/queries';
import type { AddonKey } from '../api/types';
import { useApply } from '../api/useApply';
import { ADDONS, addonCleanupOps, fits, hasCleanup, jobError, jobStep } from '../model/addons';
import { Modal } from './overlay';
import { Banner, Button, Spinner } from './ui';

const mb = (kib: number) => (kib < 10 * 1024 ? `${(kib / 1024).toFixed(1)} MB` : `${Math.round(kib / 1024)} MB`);

/**
 * Install or remove one add-on: what it is and what it needs, then the
 * router's progress, then the result. A finished install re-reads everything
 * so the feature appears where the user clicked. Removing an add-on from the
 * gateway first deletes the config netui added for it (reviewed and applied
 * like any change), then removes the package once that is confirmed.
 */
export function AddonDialog({
  addon,
  action = 'install',
  mac,
  where,
  onClose,
}: {
  addon: AddonKey;
  action?: 'install' | 'remove';
  /** An adopted access point; the gateway without. */
  mac?: string;
  /** Shown in the title for an access point. */
  where?: string;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const status = usePackages(mac);
  const info = ADDONS[addon];
  // The router's previous job until this one shows up: an earlier run of the
  // same add-on and action (a retry after a failure) would read as this one.
  const [started, setStarted] = useState<{ after: number | undefined } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const job = status.data?.job;
  const mine = started && job?.addon === addon && job.action === action && job.started !== started.after ? job : undefined;
  const done = !!mine && !mine.running && mine.exit === 0;
  const failed = !!mine && !mine.running && mine.exit !== null && mine.exit !== 0;
  const busy = !!started && !done && !failed && !error;
  const apply = useApply();
  const cleans = action === 'remove' && !mac && hasCleanup(addon);
  const network = useUci('network', cleans);
  const firewall = useUci('firewall', cleans);
  const dhcp = useUci('dhcp', cleans);
  const loadingCleanup = cleans && (network.isPending || firewall.isPending || dhcp.isPending);
  const cleanup =
    cleans && network.data && firewall.data && dhcp.data
      ? addonCleanupOps(addon, { network: network.data, firewall: firewall.data, dhcp: dhcp.data })
      : [];

  // Layout effect: Preact runs plain effects a frame later, and a quick Close
  // would unmount the dialog before the refresh starts.
  useLayoutEffect(() => {
    if (done) void qc.invalidateQueries();
  }, [done]);

  const runJob = async () => {
    setError(null);
    try {
      const after = status.data?.job?.started;
      await addonJob(action, addon, mac);
      setStarted({ after });
      await qc.invalidateQueries({ queryKey: packagesKey(mac) });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const start = () => {
    if (cleanup.length) void apply.start(cleanup, { disruptive: true, onConfirmed: () => void runJob() });
    else void runJob();
  };

  const free = status.data?.free;
  const verb = action === 'install' ? 'Install' : 'Remove';
  // The router checks again before it installs anything; this says so up front.
  const noRoom = action === 'install' && !started && !fits(info, free);
  return (
    <Modal
      title={`${verb} ${info.label}${where ? ` on ${where}` : ''}?`}
      locked={busy}
      onClose={onClose}
      footer={
        started && !error ? (
          <Button variant="primary" disabled={busy} onClick={onClose}>
            {busy ? 'Working…' : 'Close'}
          </Button>
        ) : (
          <>
            <Button onClick={onClose}>Cancel</Button>
            <Button variant={action === 'install' ? 'primary' : 'danger'} disabled={noRoom || loadingCleanup || apply.busy} onClick={start}>
              {verb}
            </Button>
          </>
        )
      }
    >
      <div class="space-y-3">
        {!started || error ? (
          <>
            <p class="text-muted">{info.description}</p>
            {action === 'install' ? (
              <p class="text-muted">
                Needs {info.mb < 1 ? 'less than 1 MB' : `about ${info.mb} MB`} of storage
                {free != null && `; ${mb(free)} free`}. The router downloads it from the OpenWrt package servers, so it
                needs to be online.
              </p>
            ) : (
              <>
                <p class="text-muted">Its settings stay on the router, so installing it again brings them back.</p>
                {cleanup.length > 0 && (
                  <p class="text-muted">
                    The network interface and firewall zone netui added for {info.label} are removed first; you review
                    that change before anything happens.
                  </p>
                )}
              </>
            )}
            {noRoom ? (
              <Banner tone="bad" role="alert">
                Not enough storage: {info.label} needs about {info.minMb ?? info.mb} MB and a little room to spare,
                and {where ?? 'this router'} has {mb(free!)} free. Removing an add-on you do not use makes room.
              </Banner>
            ) : (
              action === 'install' &&
              info.note && (
                <Banner tone="warn" role="status">
                  {info.note}
                </Banner>
              )
            )}
          </>
        ) : busy ? (
          <p role="status" class="flex items-center gap-2">
            <Spinner /> {mine ? jobStep(mine) : 'Starting'}…
          </p>
        ) : done ? (
          <Banner tone="ok" role="status">
            {action === 'install' ? `${info.label} is installed.` : `${info.label} is removed.`}
            {action === 'install' && info.note && addon === 'wireguard' && ` ${info.note}`}
          </Banner>
        ) : (
          <Banner tone="bad" role="alert">
            {jobError(mine!)}
          </Banner>
        )}
        {error && (
          <Banner tone="bad" role="alert">
            {error}
          </Banner>
        )}
      </div>
    </Modal>
  );
}
