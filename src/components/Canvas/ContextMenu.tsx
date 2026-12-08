import { useEffect, useRef } from 'react';
import {
  Copy,
  Trash2,
  ArrowUpToLine,
  ArrowDownToLine,
  Users,
  ImagePlus,
  ArrowRightLeft,
  Slash,
  MoveHorizontal,
  Eye,
  EyeOff,
  RotateCcw,
  Group,
  Ungroup,
  Tag,
  Table2,
} from 'lucide-react';
import { theme } from '../../utils/theme';
import type {
  ContributorType,
  SupportContributor,
  ArgumentType,
  SupportType,
  ConnectionType,
} from '../../types';

interface ContextMenuProps {
  x: number;
  y: number;
  elementId: string;
  elementType: 'argument' | 'support' | 'teacherSupport' | 'infoBox' | 'connection';
  onClose: () => void;
  /** Content and layout actions are absent when the open diagram's
   *  permissions don't allow them (a diagram locked for coding). */
  onDuplicate?: () => void;
  onDelete?: () => void;
  onBringToFront?: () => void;
  onSendToBack?: () => void;
  onChangeContributor?: (contributor: ContributorType) => void;
  onChangeSupportContributor?: (contributor: SupportContributor) => void;
  onConvertToArgument?: (argumentType: ArgumentType) => void;
  onConvertToSupport?: (supportType: SupportType) => void;
  /** Opens the Type → Category → Kind picker; present for responsive moves. */
  onCodeMove?: () => void;
  onAddImage?: () => void;
  /** Present only when elementType === 'connection'. */
  connectionType?: ConnectionType;
  onToggleCounterclaim?: () => void;
  onStraighten?: () => void;
  /** Whether the arrowhead currently resolves on; present only for connections. */
  arrowheadVisible?: boolean;
  /** True when the connection has an explicit arrowhead override. */
  hasArrowheadOverride?: boolean;
  onToggleArrowhead?: () => void;
  onResetArrowhead?: () => void;
  /** Whether the argument element is a container; drives the toggle's label. */
  isContainer?: boolean;
  /** Present only for argument elements that can become containers. */
  onToggleContainer?: () => void;
  /** Jumps to the element's row in this diagram's Data view; present for
   *  argument elements and responsive moves of a library diagram. */
  onShowInData?: () => void;
}

export function ContextMenu({
  x,
  y,
  elementType,
  onClose,
  onDuplicate,
  onDelete,
  onBringToFront,
  onSendToBack,
  onChangeContributor,
  onChangeSupportContributor,
  onConvertToArgument,
  onConvertToSupport,
  onCodeMove,
  onAddImage,
  connectionType,
  onToggleCounterclaim,
  onStraighten,
  arrowheadVisible,
  hasArrowheadOverride,
  onToggleArrowhead,
  onResetArrowhead,
  isContainer,
  onToggleContainer,
  onShowInData,
}: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose]);

  const menuItemClass = `
    w-full px-3 py-2 text-sm text-left flex items-center gap-2
    hover:bg-[#45475a] transition-colors rounded
  `;

  const contributors: { type: ContributorType; label: string }[] = [
    { type: 'given', label: 'Given' },
    { type: 'teacher', label: 'Teacher' },
    { type: 'student', label: 'Student' },
    { type: 'joint', label: 'Joint' },
    { type: 'implicit', label: 'Implicit' },
  ];

  const supportContributors: { type: SupportContributor; label: string }[] = [
    { type: 'teacher', label: 'Teacher' },
    { type: 'student', label: 'Student' },
  ];

  const ARGUMENT_TYPES_FOR_CONVERT: { type: ArgumentType; label: string }[] = [
    { type: 'claim', label: 'Claim' },
    { type: 'data', label: 'Data' },
    { type: 'warrant', label: 'Warrant' },
    { type: 'backing', label: 'Backing' },
    { type: 'qualifier', label: 'Qualifier' },
    { type: 'rebuttal', label: 'Rebuttal' },
  ];

  const SUPPORT_TYPES_FOR_CONVERT: { type: SupportType; label: string }[] = [
    { type: 'action', label: 'Action' },
    { type: 'question', label: 'Question' },
    { type: 'other', label: 'Other' },
  ];

  return (
    <div
      ref={menuRef}
      className="fixed z-50 py-1 rounded-lg shadow-xl min-w-[180px] border"
      style={{
        left: x,
        top: y,
        backgroundColor: theme.sidebar.bg,
        borderColor: theme.sidebar.border,
        color: theme.sidebar.text,
      }}
    >
      {/* Show in Data view (elements that have a row in the grid) */}
      {(elementType === 'argument' || elementType === 'support' || elementType === 'teacherSupport') && onShowInData && (
        <>
          <button
            onClick={() => {
              onShowInData();
              onClose();
            }}
            className={menuItemClass}
          >
            <Table2 size={16} />
            Show in Data view
          </button>
          <div
            className="my-1 border-t"
            style={{ borderColor: theme.sidebar.border }}
          />
        </>
      )}

      {/* Duplicate */}
      {elementType !== 'connection' && onDuplicate && (
        <button
          onClick={() => {
            onDuplicate();
            onClose();
          }}
          className={menuItemClass}
        >
          <Copy size={16} />
          Duplicate
        </button>
      )}

      {/* Counterclaim toggle (connections only) */}
      {elementType === 'connection' && onToggleCounterclaim && (
        <button
          onClick={() => {
            onToggleCounterclaim();
            onClose();
          }}
          className={menuItemClass}
        >
          <Slash size={16} />
          {connectionType === 'counterclaim' ? 'Mark as support' : 'Mark as counterclaim'}
        </button>
      )}

      {/* Arrowhead (connections only) */}
      {elementType === 'connection' && onToggleArrowhead && (
        <button
          onClick={() => {
            onToggleArrowhead();
            onClose();
          }}
          className={menuItemClass}
        >
          {arrowheadVisible ? <EyeOff size={16} /> : <Eye size={16} />}
          {arrowheadVisible ? 'Hide arrowhead' : 'Show arrowhead'}
        </button>
      )}
      {elementType === 'connection' && hasArrowheadOverride && onResetArrowhead && (
        <button
          onClick={() => {
            onResetArrowhead();
            onClose();
          }}
          className={menuItemClass}
        >
          <RotateCcw size={16} />
          Reset arrowhead
        </button>
      )}

      {/* Straighten (connections only) */}
      {elementType === 'connection' && onStraighten && (
        <button
          onClick={() => {
            onStraighten();
            onClose();
          }}
          className={menuItemClass}
        >
          <MoveHorizontal size={16} />
          Straighten
        </button>
      )}

      {/* Delete */}
      {onDelete && (
        <button
          onClick={() => {
            onDelete();
            onClose();
          }}
          className={`${menuItemClass} text-red-400 hover:bg-red-500/20`}
        >
          <Trash2 size={16} />
          Delete
        </button>
      )}

      {elementType !== 'connection' && onBringToFront && onSendToBack && (
        <>
          {onDelete && (
            <div
              className="my-1 border-t"
              style={{ borderColor: theme.sidebar.border }}
            />
          )}

          {/* Layer ordering */}
          <button
            onClick={() => {
              onBringToFront();
              onClose();
            }}
            className={menuItemClass}
          >
            <ArrowUpToLine size={16} />
            Bring to Front
          </button>

          <button
            onClick={() => {
              onSendToBack();
              onClose();
            }}
            className={menuItemClass}
          >
            <ArrowDownToLine size={16} />
            Send to Back
          </button>
        </>
      )}

      {/* Container toggle (argument elements other than qualifiers) */}
      {elementType === 'argument' && onToggleContainer && (
        <>
          <div
            className="my-1 border-t"
            style={{ borderColor: theme.sidebar.border }}
          />
          <button
            onClick={() => {
              onToggleContainer();
              onClose();
            }}
            className={menuItemClass}
          >
            {isContainer ? <Ungroup size={16} /> : <Group size={16} />}
            {isContainer ? 'Remove container' : 'Make container'}
          </button>
        </>
      )}

      {/* Change contributor (only for argument elements) */}
      {elementType === 'argument' && onChangeContributor && (
        <>
          <div
            className="my-1 border-t"
            style={{ borderColor: theme.sidebar.border }}
          />
          <div className="px-3 py-1 text-xs font-medium" style={{ color: theme.sidebar.muted }}>
            <div className="flex items-center gap-1">
              <Users size={12} />
              Contributor
            </div>
          </div>
          {contributors.map(({ type, label }) => (
            <button
              key={type}
              onClick={() => {
                onChangeContributor(type);
                onClose();
              }}
              className={`${menuItemClass} pl-6`}
            >
              {label}
            </button>
          ))}
        </>
      )}

      {/* Change contributor (only for support elements) */}
      {elementType === 'support' && onChangeSupportContributor && (
        <>
          <div
            className="my-1 border-t"
            style={{ borderColor: theme.sidebar.border }}
          />
          <div className="px-3 py-1 text-xs font-medium" style={{ color: theme.sidebar.muted }}>
            <div className="flex items-center gap-1">
              <Users size={12} />
              Contributor
            </div>
          </div>
          {supportContributors.map(({ type, label }) => (
            <button
              key={type}
              onClick={() => {
                onChangeSupportContributor(type);
                onClose();
              }}
              className={`${menuItemClass} pl-6`}
            >
              {label}
            </button>
          ))}
        </>
      )}

      {/* Add image (for argument and infoBox elements) */}
      {(elementType === 'argument' || elementType === 'infoBox') && onAddImage && (
        <>
          <div
            className="my-1 border-t"
            style={{ borderColor: theme.sidebar.border }}
          />
          <button
            onClick={() => {
              onAddImage();
              onClose();
            }}
            className={menuItemClass}
          >
            <ImagePlus size={16} />
            Add Image
          </button>
        </>
      )}

      {/* Change Type (unified section for argument, support, and teacherSupport) */}
      {(elementType === 'argument' || elementType === 'support' || elementType === 'teacherSupport') &&
       (onConvertToArgument || onConvertToSupport || onCodeMove) && (
        <>
          <div
            className="my-1 border-t"
            style={{ borderColor: theme.sidebar.border }}
          />
          <div className="px-3 py-1 text-xs font-medium" style={{ color: theme.sidebar.muted }}>
            <div className="flex items-center gap-1">
              <ArrowRightLeft size={12} />
              Change Type
            </div>
          </div>
          {elementType === 'argument' ? (
            <>
              {/* Within-group: argument types */}
              {onConvertToArgument && ARGUMENT_TYPES_FOR_CONVERT.map(({ type, label }) => (
                <button
                  key={`arg-${type}`}
                  onClick={() => { onConvertToArgument(type); onClose(); }}
                  className={`${menuItemClass} pl-6`}
                >
                  {label}
                </button>
              ))}
              <div
                className="mx-3 my-0.5 border-t opacity-50"
                style={{ borderColor: theme.sidebar.border }}
              />
              {/* Cross-group: support types */}
              {onConvertToSupport && SUPPORT_TYPES_FOR_CONVERT.map(({ type, label }) => (
                <button
                  key={`sup-${type}`}
                  onClick={() => { onConvertToSupport(type); onClose(); }}
                  className={`${menuItemClass} pl-6`}
                >
                  {label}
                </button>
              ))}
            </>
          ) : (
            <>
              {/* Within-group: the move's code, in the picker popover */}
              {onCodeMove && (
                <button
                  onClick={() => { onCodeMove(); onClose(); }}
                  className={`${menuItemClass} pl-6`}
                >
                  <Tag size={14} />
                  Code move…
                </button>
              )}
              {onCodeMove && onConvertToArgument && (
                <div
                  className="mx-3 my-0.5 border-t opacity-50"
                  style={{ borderColor: theme.sidebar.border }}
                />
              )}
              {/* Cross-group: argument types */}
              {onConvertToArgument && ARGUMENT_TYPES_FOR_CONVERT.map(({ type, label }) => (
                <button
                  key={`arg-${type}`}
                  onClick={() => { onConvertToArgument(type); onClose(); }}
                  className={`${menuItemClass} pl-6`}
                >
                  {label}
                </button>
              ))}
            </>
          )}
        </>
      )}
    </div>
  );
}
