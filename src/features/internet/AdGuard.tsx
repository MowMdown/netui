// AdGuard Home on the router, and forcing every device's DNS
// through it (model/forceDns.ts).

import { useMemo, useState } from 'preact/hooks';
import { adguardRevert, adguardSetup, adguardSwitch, useAdGuard, type AdGuardStatus } from '../../api/adguard';
import type { UciConfig } from '../../api/types';
import { getSession } from '../../api/ubus';
import { useApply } from '../../api/useApply';
import { forceDnsOps, readForceDns } from '../../model/forceDns';
import { useDraft } from '../../lib/useDraft';
import { IconExternal } from '../../components/icons';
import { Banner, Button, Card, Detail, Dot, ToggleRow } from '../../components/ui';
import { SaveRow } from './Services';
import { AdGuardStats } from './AdGuardStats';
import { PLAN } from './Wan';

interface Draft {
  on: boolean;
  blockEncrypted: boolean;
}

export function AdGuardCard({ firewall }: { firewall: UciConfig }) {
  const status = useAdGuard();
  const apply = useApply();
  const f = useMemo(() => readForceDns(firewall), [firewall]);
  const source = useMemo<Draft>(() => ({ on: f.on, blockEncrypted: f.blockEncrypted }), [f]);
  const { draft, dirty, reset, update } = useDraft<Draft | undefined>(source);
  const [switching, setSwitching] = useState(false);
  const [switchError, setSwitchError] = useState<string | null>(null);
  const s = status.data;
  if (!s?.installed || !draft) return null;
  if (s.setup && !s.setup.configured) return <AdGuardSetup setup={s.setup} refresh={() => void status.refetch()} />;

  const admin = !getSession()?.readOnly;
  // Off stops it and gives DNS back to the router.
  const enabled = s.setup?.enabled ?? true;
  const flip = async (on: boolean) => {
    setSwitching(true);
    setSwitchError(null);
    try {
      await adguardSwitch(on);
    } catch (e) {
      setSwitchError(e instanceof Error ? e.message : String(e));
    } finally {
      setSwitching(false);
      void status.refetch();
    }
  };
  const port53 = s.dns_port === 53;
  // Forcing needs AdGuard answering on the router's port 53; turning it off is always allowed.
  const canForce = port53 || f.on || f.partial;
  const web = s.web_port ? `http://${location.hostname}:${s.web_port}/` : undefined;

  return (
    <Card
      title="AdGuard Home"
      flush
      actions={
        web && (
          <a class="inline-flex items-center gap-1 text-sm text-accent hover:underline" href={web} target="_blank" rel="noreferrer">
            Open AdGuard Home <IconExternal size={12} />
          </a>
        )
      }
    >
      <div class="px-4 pt-3">
        <Detail
          rows={[
            [
              'Status',
              <span class="inline-flex items-center gap-1.5">
                <Dot tone={s.running ? 'ok' : 'bad'} />
                {s.running ? 'Running' : 'Stopped'}
              </span>,
            ],
            ['DNS port', s.dns_port ?? 'Not set up yet'],
          ]}
        />
      </div>
      <div class="px-4 pb-1">
        {s.setup && (
          <ToggleRow
            label="AdGuard Home"
            hint={
              enabled
                ? 'Blocking ads and trackers for the network. Off: the router answers DNS itself, without blocking; settings are kept.'
                : 'Off: the router answers DNS itself, without blocking. Its settings are kept for when it is back on.'
            }
            checked={enabled}
            disabled={!admin || switching}
            onChange={(on) => void flip(on)}
          />
        )}
        {switchError && (
          <Banner tone="bad" role="alert">
            {switchError}
          </Banner>
        )}
        <ToggleRow
          label="Force all DNS through AdGuard Home"
          hint="Every device’s DNS goes to AdGuard Home, even one set to use its own servers (like 8.8.8.8). It still gets answers, so nothing breaks; they are just filtered."
          checked={draft.on}
          disabled={!admin || (!canForce && !draft.on)}
          onChange={(on) => update({ on, blockEncrypted: on && draft.blockEncrypted })}
        />
        {draft.on && (
          <ToggleRow
            label="Block encrypted DNS"
            hint="Blocks DNS over TLS and the well-known DNS-over-HTTPS servers (Google, Cloudflare, Quad9, OpenDNS, AdGuard), so browsers and phones fall back to AdGuard Home. A phone with Private DNS set to a specific server has no internet until that is turned off."
            checked={draft.blockEncrypted}
            disabled={!admin}
            onChange={(blockEncrypted) => update({ blockEncrypted })}
          />
        )}
        <div class="space-y-2 pb-3">
          {!port53 && (
            <Banner tone="warn" role="status">
              AdGuard Home is not answering DNS on port 53{s.dns_port ? ` (it uses ${s.dns_port})` : ''}, so DNS cannot be forced to
              it yet. Set its DNS port to 53 in AdGuard Home.
            </Banner>
          )}
          {draft.on && enabled && !s.running && (
            <Banner tone="bad" role="status">
              AdGuard Home is stopped: with DNS forced to it, devices cannot look up any names.
            </Banner>
          )}
          {f.partial && !dirty && (
            <Banner tone="warn" role="status">
              A network was added since DNS was forced. Apply again to cover it too.
            </Banner>
          )}
          {draft.on && f.filtered.length > 0 && (
            <Banner tone="warn" role="status">
              Content Filtering on {f.filtered.join(', ')} hands out Cloudflare’s filtering DNS; forcing DNS sends those devices
              to AdGuard Home instead.
            </Banner>
          )}
        </div>
        <SaveRow
          dirty={dirty || (f.partial && draft.on)}
          valid={!draft.on || canForce}
          onReset={reset}
          onApply={() => void apply.start(forceDnsOps(firewall, draft.on, draft.blockEncrypted), PLAN)}
        />
        {enabled && s.running && <AdGuardStats />}
      </div>
    </Card>
  );
}

/** AdGuard Home not set up yet: run its own wizard with the router's DNS moved aside. */
function AdGuardSetup({ setup, refresh }: { setup: NonNullable<AdGuardStatus['setup']>; refresh: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const admin = !getSession()?.readOnly;
  // AdGuard Home's first-run wizard listens on 3000.
  const wizard = `http://${location.hostname}:3000/`;
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      refresh();
    }
  };
  return (
    <Card title="AdGuard Home">
      {setup.setting_up ? (
        <div class="space-y-3">
          <Banner tone="accent" role="status">
            The router’s DNS has moved to port 3053, and name lookups pause until AdGuard Home’s setup is done.
          </Banner>
          <ol class="list-decimal space-y-1 pl-5 text-sm">
            <li>
              Admin Web Interface: port <strong>3000</strong> (80 is netui’s).
            </li>
            <li>
              DNS server: <strong>All interfaces</strong>, port <strong>53</strong>.
            </li>
            <li>Create the admin account and finish.</li>
          </ol>
          <p class="text-xs text-muted">
            The router then adds local names (*.lan) to AdGuard Home. Not finished within 15 minutes: the router’s DNS goes
            back to port 53.
          </p>
          <div class="flex flex-wrap gap-2">
            <a
              class="inline-flex h-8 items-center gap-1 rounded-md bg-accent px-3 text-[13px] font-medium text-white hover:bg-accent-hover"
              href={wizard}
              target="_blank"
              rel="noreferrer"
            >
              Open AdGuard Home’s Setup <IconExternal size={12} />
            </a>
            {admin && (
              <Button disabled={busy} onClick={() => void run(adguardRevert)}>
                Cancel
              </Button>
            )}
          </div>
        </div>
      ) : (
        <div class="space-y-3">
          <p class="text-muted">
            AdGuard Home blocks ads and trackers for the whole network and shows what each device looks up. Its own setup
            creates the admin account; the router makes room for it and connects it.
          </p>
          {admin && (
            <Button variant="primary" disabled={busy} onClick={() => void run(adguardSetup)}>
              Set Up AdGuard Home
            </Button>
          )}
        </div>
      )}
      {error && (
        <div class="mt-3">
          <Banner tone="bad" role="alert">
            {error}
          </Banner>
        </div>
      )}
    </Card>
  );
}

