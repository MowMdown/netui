// Network boot from a self-hosted netboot.xyz (model/netboot.ts).

import { useMemo } from 'preact/hooks';
import type { UciConfig } from '../../api/types';
import { getSession } from '../../api/ubus';
import { useApply } from '../../api/useApply';
import { netbootOps, readNetboot, validateServer } from '../../model/netboot';
import { useDraft } from '../../lib/useDraft';
import { Card, Field, ToggleRow } from '../../components/ui';
import { SaveRow } from '../../components/SaveRow';

const PLAN = { returnTo: '/settings/networks' };

export function NetbootCard({ dhcp }: { dhcp: UciConfig }) {
  const apply = useApply();
  const nb = useMemo(() => readNetboot(dhcp), [dhcp]);
  const source = useMemo(() => ({ on: nb.on, server: nb.server ?? '' }), [nb.on, nb.server]);
  const { draft, dirty, reset, update } = useDraft(source);
  if (!draft) return null;
  const admin = !getSession()?.readOnly;
  const error = draft.on ? validateServer(draft.server) : undefined;
  return (
    <Card title="Network Boot">
      <ToggleRow
        label="Boot computers from my netboot.xyz server"
        hint="Computers set to boot from the network (PXE) get your netboot.xyz server's menu, with its installers and your own ISOs. Secure Boot must be off."
        checked={draft.on}
        disabled={!admin}
        onChange={(on) => update({ on })}
      />
      {draft.on && (
        <Field label="Server address" stacked error={draft.server ? error : undefined} hint="A netboot.xyz server on your network, such as its Docker image.">
          {(id) => (
            <input
              id={id}
              class="input font-mono"
              placeholder="10.0.0.20"
              value={draft.server}
              disabled={!admin}
              onInput={(e) => update({ server: e.currentTarget.value.trim() })}
            />
          )}
        </Field>
      )}
      <SaveRow dirty={dirty} valid={!error} onReset={reset} onApply={() => void apply.start(netbootOps(dhcp, draft.on, draft.server), PLAN)} />
    </Card>
  );
}
