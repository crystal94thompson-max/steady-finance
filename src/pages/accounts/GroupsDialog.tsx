import { useState } from 'react';
import { Button } from '../../components/Button';
import { Notice } from '../../components/display';
import { TextInput } from '../../components/fields';
import { Modal } from '../../components/Modal';
import type { Account, AccountGroup } from '../../db/types';
import { createGroup, deleteGroup, moveGroup, renameGroup } from '../../finance/accounts';
import { repo } from '../../db/repository';
import { useToast } from '../../state/ToastContext';

/**
 * Custom groups, such as "Household" or "Travel fund". Accounts in a group are shown together
 * at the top of the Accounts page. Removing a group never removes its accounts.
 */
export function GroupsDialog({ open, onClose, groups, accounts }: { open: boolean; onClose: () => void; groups: AccountGroup[]; accounts: Account[] }) {
  const { notify } = useToast();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const live = groups.filter((g) => !g.archived).sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  const ids = live.map((g) => g.id);
  const activeAccounts = accounts.filter((a) => !a.archived).sort((a, b) => a.name.localeCompare(b.name));

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const group = await createGroup(name);
      setName('');
      setError(null);
      notify(`Added the group ${group.name}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add the group.');
    }
  };

  const saveRename = async () => {
    if (!renaming) return;
    try {
      await renameGroup(renaming.id, renaming.name);
      setRenaming(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not rename the group.');
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Account groups" description="Optional. Put accounts together in your own way. Accounts not in a group are sorted by type." size="md">
      <div className="stack">
        <form className="row align-end" onSubmit={add} noValidate>
          <div className="grow">
            <TextInput label="New group name" value={name} placeholder="e.g. Household" onChange={(v) => { setName(v); setError(null); }} showOptional={false} />
          </div>
          <Button type="submit" variant="primary" icon="plus">Add group</Button>
        </form>
        {error && <Notice tone="warning">{error}</Notice>}

        {live.length === 0 ? (
          <p className="muted small">No groups yet.</p>
        ) : (
          <ul className="group-list">
            {live.map((g, i) => {
              const members = activeAccounts.filter((a) => a.groupId === g.id);
              return (
                <li key={g.id} className="group-item">
                  <div className="row-between">
                    {renaming?.id === g.id ? (
                      <div className="row align-end grow">
                        <div className="grow">
                          <TextInput label={`Rename ${g.name}`} value={renaming.name} onChange={(v) => setRenaming({ id: g.id, name: v })} showOptional={false} />
                        </div>
                        <Button size="sm" variant="primary" onClick={saveRename}>Save</Button>
                        <Button size="sm" onClick={() => setRenaming(null)}>Cancel</Button>
                      </div>
                    ) : (
                      <strong>{g.name} <span className="muted small">· {members.length} {members.length === 1 ? 'account' : 'accounts'}</span></strong>
                    )}
                    {renaming?.id !== g.id && (
                      <div className="row-actions">
                        <Button size="sm" variant="ghost" icon="chevronUp" label={`Move ${g.name} up`} disabled={i === 0} onClick={() => void moveGroup(ids, g.id, -1)} />
                        <Button size="sm" variant="ghost" icon="chevronDown" label={`Move ${g.name} down`} disabled={i === live.length - 1} onClick={() => void moveGroup(ids, g.id, 1)} />
                        <Button size="sm" variant="ghost" icon="edit" label={`Rename ${g.name}`} onClick={() => setRenaming({ id: g.id, name: g.name })} />
                        <Button size="sm" variant="ghost" icon="trash" label={`Remove ${g.name}`} onClick={async () => { await deleteGroup(g.id); notify(`Removed ${g.name}. Its accounts are kept.`); }} />
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {live.length > 0 && activeAccounts.length > 0 && (
          <fieldset className="stack-sm group-assign">
            <legend className="small muted">Which group is each account in?</legend>
            {activeAccounts.map((a) => (
              <label key={a.id} className="row-between group-assign-row">
                <span>{a.name}</span>
                <select className="input select compact" value={a.groupId ?? ''} onChange={(e) => void repo('accounts').update(a.id, { groupId: e.target.value || null } as never)} aria-label={`Group for ${a.name}`}>
                  <option value="">No group</option>
                  {live.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                </select>
              </label>
            ))}
          </fieldset>
        )}
        <div className="form-actions">
          <Button variant="primary" onClick={onClose}>Done</Button>
        </div>
      </div>
    </Modal>
  );
}
