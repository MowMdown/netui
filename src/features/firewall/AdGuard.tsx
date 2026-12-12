import { useMemo, useState } from 'preact/hooks';
import { useQueryClient } from '@tanstack/react-query';
import { keys, useUci } from '../../api/queries';
import { useApply } from '../../api/useApply';
import { useAdguard, type AdguardStatus } from '../../api/adguard';
import { adguardDnsOps, readAdguardDns } from '../../model/adguard';
import { useDraft } from '../../lib/useDraft';
import { AddonCard } from '../../components/InstallAddon';
import { Banner, Button, Dot, Field, Pill, Spinner, ToggleRow, Card } from '../../components/ui';
import { PLAN } from './shared';

interface Draft {
  enabled: boolean;
  dns: boolean;
  force: boolean;
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Its admin page, on the address netui was opened with. */
const adminUrl = (port: number) => `${location.protocol === 'https:' ? 'http:' : location.protocol}//${location.hostname}:${port}/`;

/**
 * AdGuard Home in front of the router's DNS (model/adguard): set up from here
 * with a login of the user's choosing, then on/off and devices' DNS through it,
 * falling back to the router's DNS while it does not answer. Lists, statistics
 * and the rest are on its own admin page.
 */
export function AdGuardCard() {
  // Installed or not from its own status, which refreshes when the install
  // dialog closes (the dialog lives in the install card). No status: an older
  // netui on the router, without the plugin.
  const agh = useAdguard();
  const s = agh.status.data;
  if (!s) return null;
  if (!s.installed) {
    return (
      <AddonCard addon="adguard" title="AdGuard Home">
        Block ads and trackers for every device with AdGuard Home, its filter lists and its own settings page.
      </AddonCard>
    );
  }
  if (!s.configured) return <Setup setup={agh.setup} />;
  return <Settings s={s} agh={agh} />;
}

function Title({ s }: { s?: AdguardStatus }) {
  return (
    <span class="inline-flex items-center gap-2">
      AdGuard Home
      {s && (
        <Pill tone={s.running ? 'ok' : 'neutral'}>
          <Dot tone={s.running ? 'ok' : 'neutral'} /> {s.running ? 'Running' : 'Off'}
        </Pill>
      )}
    </span>
  );
}

function Setup({ setup }: { setup: (username: string, password: string) => Promise<string | undefined> }) {
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const bad = !/^[a-z][a-z0-9_]{0,31}$/.test(username) ? 'Use lowercase letters, digits and _, starting with a letter.' : undefined;
  const short = password.length > 0 && password.length < 8 ? 'At least 8 characters.' : undefined;

  return (
    <Card
      title={<Title />}
      actions={
        <Button
          variant="primary"
          disabled={busy || !!bad || password.length < 8}
          onClick={async () => {
            setBusy(true);
            setError(undefined);
            try {
              const warning = await setup(username, password);
              if (warning) setError(`Set up, but not added to netui: ${warning}`);
            } catch (e) {
              setError(errorText(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? 'Setting up…' : 'Set Up'}
        </Button>
      }
    >
      <p class="pb-2 text-xs text-muted">
        Choose AdGuard Home’s login. netui sets it up to answer DNS for the router only, and adds the login to netui as a
        read-only user. Filter lists and the rest are on AdGuard Home’s own page afterwards.
      </p>
      {busy && (
        <p class="inline-flex items-center gap-2 pb-2 text-xs text-muted" role="status">
          <Spinner class="size-3" /> Starting AdGuard Home… this takes up to half a minute.
        </p>
      )}
      {error && (
        <p class="pb-2 text-xs text-bad" role="alert">
          {error}
        </p>
      )}
      <Field label="Username" error={username ? bad : undefined}>
        {(id) => <input id={id} class="input" autoComplete="off" value={username} onInput={(e) => setUsername(e.currentTarget.value.trim())} />}
      </Field>
      <Field label="Password" error={short} hint="8 to 128 characters.">
        {(id) => (
          <input id={id} class="input" type="password" autoComplete="new-password" value={password} onInput={(e) => setPassword(e.currentTarget.value)} />
        )}
      </Field>
    </Card>
  );
}

function Settings({ s, agh }: { s: AdguardStatus; agh: ReturnType<typeof useAdguard> }) {
  const apply = useApply();
  const qc = useQueryClient();
  const cfg = useUci('adguardhome');
  const source = useMemo<Draft | undefined>(() => (cfg.data ? { enabled: s.enabled, ...readAdguardDns(cfg.data) } : undefined), [s.enabled, cfg.data]);
  const { draft, dirty, reset, update } = useDraft<Draft | undefined>(source);
  const [working, setWorking] = useState<string | null>(null);
  const [error, setError] = useState<string>();
  if (!draft || !cfg.data) return null;

  const ops = adguardDnsOps(cfg.data, draft);
  const flip = draft.enabled !== s.enabled ? draft.enabled : undefined;
  const busy = apply.busy || working !== null;

  const run = async (label: string, fn: () => Promise<unknown>) => {
    setWorking(label);
    setError(undefined);
    try {
      await fn();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setWorking(null);
    }
  };
  // Starting or stopping is not config: it follows a confirmed apply, or runs alone.
  const switchService = (on: boolean) =>
    run(on ? 'Starting' : 'Stopping', async () => {
      await agh.service(on);
      await qc.invalidateQueries({ queryKey: keys.uci('adguardhome') });
    });
  const submit = () => {
    if (ops.length) void apply.start(ops, { ...PLAN, onConfirmed: flip === undefined ? undefined : () => void switchService(flip) });
    else if (flip !== undefined) void switchService(flip);
  };
  const missing = s.users.filter((u) => !u.netui);

  return (
    <Card
      title={<Title s={s} />}
      actions={
        <>
          {dirty && (
            <Button onClick={reset} disabled={busy}>
              Reset
            </Button>
          )}
          <Button variant="primary" disabled={busy || (ops.length === 0 && flip === undefined)} onClick={submit}>
            Apply Changes
          </Button>
        </>
      }
    >
      {working && (
        <p class="inline-flex items-center gap-2 pb-2 text-xs text-muted" role="status">
          <Spinner class="size-3" /> {working}… this takes a few seconds.
        </p>
      )}
      {error && (
        <p class="pb-2 text-xs text-bad" role="alert">
          {error}
        </p>
      )}
      {!s.ready && (
        <div class="pb-2">
          <Banner
            tone="warn"
            role="status"
            actions={
              <Button disabled={busy} onClick={() => void run('Setting up', agh.adopt)}>
                Set Up for netui
              </Button>
            }
          >
            AdGuard Home was set up elsewhere (DNS on {s.dns ?? 'an unknown address'}). netui needs it on port 3053, asking
            the router’s DNS, so local names keep working.
          </Banner>
        </div>
      )}
      {s.state === 'fallback' && (
        <div class="pb-2">
          <Banner tone="warn" role="status">
            AdGuard Home is not answering: devices use the router’s DNS directly until it does.
          </Banner>
        </div>
      )}
      <ToggleRow
        label="AdGuard Home"
        hint="Runs AdGuard Home on the router, and starts it at boot."
        checked={draft.enabled}
        onChange={(enabled) => update({ enabled })}
      />
      <ToggleRow
        label="Send devices’ DNS through AdGuard Home"
        hint="DNS that devices send to the router goes to AdGuard Home, which sees each device and asks the router’s DNS in turn, so local names and the VPN’s chosen sites keep working. While AdGuard does not answer, devices use the router’s DNS directly (within about 20 seconds), and go back once it does."
        checked={draft.dns}
        disabled={!s.ready}
        onChange={(dns) => update({ dns })}
      />
      {draft.dns && (
        <ToggleRow
          label="Also catch devices with their own DNS"
          hint="DNS sent to any other server goes to AdGuard Home too. Not caught: encrypted DNS (DoT, DoH) and VPNs. Networks with Content Filtering keep Cloudflare’s filtering servers. Always on while Force DNS is."
          checked={draft.force}
          onChange={(force) => update({ force })}
        />
      )}
      {missing.map((u) => (
        <div key={u.name} class="flex items-center justify-between gap-3 py-2.5">
          <span class="text-muted">
            <span class="font-medium text-fg">{u.name}</span> is an AdGuard Home login, not a netui one.
          </span>
          <Button disabled={busy} onClick={() => void run('Adding', () => agh.importUser(u.name))}>
            Add to netui
          </Button>
        </div>
      ))}
      <p class="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-xs text-muted">
        <span>Filter lists, blocked services and statistics are on AdGuard Home’s own page.</span>
        <a class="text-accent hover:underline" href={adminUrl(s.web_port)} target="_blank" rel="noopener noreferrer">
          Open AdGuard Home
        </a>
      </p>
    </Card>
  );
}
