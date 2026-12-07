import { X } from 'lucide-react';
import { useDemoStore } from './demoStore';
import { exitDemo } from './demoEngine';
import { useMeetingStore } from '../stores/meetingStore';
import { Tooltip } from '../ui';
import { ActionTip } from '../overlay/ActionTip';
import { useT } from '../i18n';

/**
 * "Demo · Leave the demo". Its words come from liveNotes, a catalog every window loads (the badge
 * has no catalog of its own).
 */
export function DemoExitChip({ className = '' }: { className?: string }) {
  const t = useT('liveNotes');
  return (
    <div className={`flex items-center gap-2 border-destructive/40 bg-background ${className}`}>
      <span className="text-xs text-muted-foreground select-none">{t('demoBadge.label')}</span>
      <Tooltip content={<ActionTip name={t('demoBadge.exit')} shortcut="Ctrl+Shift+D" help={t('demoBadge.help')} />}>
        <button
          type="button"
          onClick={exitDemo}
          className="flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-semibold text-foreground transition-colors duration-150 hover:bg-destructive/20 cursor-pointer ui-focus"
          style={{ backgroundImage: 'linear-gradient(hsl(var(--destructive) / 0.14), hsl(var(--destructive) / 0.14))' }}
        >
          <X className="h-3 w-3" aria-hidden="true" />
          {t('demoBadge.exit')}
        </button>
      </Tooltip>
    </div>
  );
}

/**
 * Shown while a demo runs: a small tab hanging from the top edge, in the middle, so it covers
 * nothing at the bottom (status bar, version). The meeting view has its own chip in its header
 * (OverlayView), so the tab stays away from there.
 */
export function DemoBadge() {
  const isDemoActive = useDemoStore((s) => s.isDemoActive);
  const inMeetingView = useMeetingStore((s) => s.currentView === 'overlay');

  if (!isDemoActive || inMeetingView) return null;

  return (
    <div className="pointer-events-none fixed inset-x-0 top-0 z-[100] flex justify-center">
      <DemoExitChip className="pointer-events-auto rounded-b-lg border border-t-0 px-3 py-1 shadow-lg shadow-black/40" />
    </div>
  );
}
