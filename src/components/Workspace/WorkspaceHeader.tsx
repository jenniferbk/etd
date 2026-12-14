import { useState } from 'react';
import { Plus } from 'lucide-react';
import type { CloudGroup } from '../../api/types';
import { useAuthStore } from '../../api/authStore';
import type { WorkspaceTab } from '../../store/cloudStore';
import { useCloudStore } from '../../store/cloudStore';
import { theme } from '../../utils/theme';
import { AccountChip } from './AccountChip';
import { NewGroupDialog } from './NewGroupDialog';
import { useRoundStore } from '../../store/roundStore';
import { badgeText } from '../Rounds/roundLabels';

interface WorkspaceHeaderProps {
  groupName: string;
  groups: CloudGroup[];
  selectedGroupId: number | null;
  onSelectGroup: (groupId: number) => void;
}

const NAV_TABS: { tab: WorkspaceTab; label: string }[] = [
  { tab: 'diagrams', label: 'Diagrams' },
  { tab: 'data', label: 'Data' },
  { tab: 'codebook', label: 'Codebook' },
  { tab: 'mycoding', label: 'My coding' },
  { tab: 'rounds', label: 'Rounds' },
  { tab: 'people', label: 'People' },
  { tab: 'archive', label: 'Archive' },
  { tab: 'trash', label: 'Trash' },
];

/** "<group name> Workspace" heading + group switcher (only when the user
 *  belongs to more than one group) + Diagrams/Data/Codebook/My coding/Rounds/People/Trash nav
 *  + the account chip, right-aligned. My coding carries a badge with the number of
 *  diagrams waiting on the user (roundStore.myCodingCount). Site admins additionally
 *  see a "New group" affordance next to the switcher, opening NewGroupDialog. */
export function WorkspaceHeader({ groupName, groups, selectedGroupId, onSelectGroup }: WorkspaceHeaderProps) {
  const workspaceTab = useCloudStore((s) => s.workspaceTab);
  const setWorkspaceTab = useCloudStore((s) => s.setWorkspaceTab);
  const isSiteAdmin = useAuthStore((s) => s.user?.isSiteAdmin ?? false);
  const myCodingCount = useRoundStore((s) => s.myCodingCount);
  const [newGroupOpen, setNewGroupOpen] = useState(false);

  return (
    <header
      className="h-16 px-6 flex items-center justify-between border-b flex-shrink-0"
      style={{
        background: theme.toolbar.bgGradient,
        borderColor: theme.toolbar.border,
        boxShadow: theme.toolbar.shadow,
      }}
    >
      <div className="flex items-center gap-3 min-w-0">
        <h1 className="text-lg font-semibold truncate" style={{ color: theme.sidebar.text }}>
          {groupName ? `${groupName} Workspace` : 'Workspace'}
        </h1>
        {groups.length > 1 && (
          <select
            value={selectedGroupId ?? ''}
            onChange={(e) => onSelectGroup(Number(e.target.value))}
            aria-label="Switch group"
            className="px-2.5 py-1.5 text-sm border rounded-lg cursor-pointer transition-all duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
            style={{
              backgroundColor: theme.input.bg,
              borderColor: theme.input.border,
              color: theme.input.text,
              outlineColor: theme.focus.ring,
            }}
          >
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        )}
        {isSiteAdmin && (
          <button
            onClick={() => setNewGroupOpen(true)}
            aria-label="New group"
            title="New group"
            className="flex items-center gap-1 px-2.5 py-1.5 text-sm font-medium rounded-lg transition-colors duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
            style={{
              backgroundColor: theme.button.secondary.bg,
              color: theme.button.secondary.text,
              border: `1px solid ${theme.button.secondary.border}`,
              outlineColor: theme.focus.ring,
            }}
          >
            <Plus size={14} />
            New group
          </button>
        )}
        <nav className="flex items-center gap-1 ml-2" aria-label="Workspace section">
          {NAV_TABS.map(({ tab, label }) => {
            const active = workspaceTab === tab;
            const badge = tab === 'mycoding' && myCodingCount > 0;
            return (
              <button
                key={tab}
                onClick={() => setWorkspaceTab(tab)}
                aria-current={active ? 'page' : undefined}
                aria-label={badge ? `${label}, ${myCodingCount} to do` : undefined}
                className="px-3 py-1.5 text-sm font-medium rounded-lg transition-colors duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                style={{
                  backgroundColor: active ? theme.sidebar.surfaceActive : 'transparent',
                  color: active ? theme.sidebar.text : theme.sidebar.textSecondary,
                  outlineColor: theme.focus.ring,
                }}
              >
                {label}
                {badge && (
                  // Inline, not a corner badge like Chat's: the nav tabs sit
                  // edge to edge, so a corner badge would cover the next tab.
                  <span
                    className="ml-1! align-middle min-w-[18px] h-[18px] rounded-full text-[10px] font-semibold inline-flex items-center justify-center"
                    style={{ padding: '0 4px', backgroundColor: theme.danger.fg, color: '#FFFFFF' }}
                    aria-hidden
                  >
                    {badgeText(myCodingCount)}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>
      <AccountChip />

      {isSiteAdmin && (
        <NewGroupDialog
          open={newGroupOpen}
          onClose={() => setNewGroupOpen(false)}
          onCreated={onSelectGroup}
        />
      )}
    </header>
  );
}
