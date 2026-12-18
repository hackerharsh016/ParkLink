import { useEffect, useState } from 'react';
import { LayoutGrid, X } from 'lucide-react';
import { persistenceAdapter, widgetAdapter } from '@/platform';

const DISMISSED_KEY = 'parklink_widget_tip_dismissed_v1';

/**
 * Small, dismissible one-time tip shown only on the Android native app
 * reminding the user they can add the ParkLink home-screen widget.
 */
export function WidgetInstallTip() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!widgetAdapter.isSupported()) return;

    let cancelled = false;
    void persistenceAdapter.getItem(DISMISSED_KEY).then((val) => {
      if (!cancelled && val !== 'true') {
        setVisible(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!visible) return null;

  const dismiss = () => {
    setVisible(false);
    void persistenceAdapter.setItem(DISMISSED_KEY, 'true');
  };

  return (
    <div
      role="status"
      className="bg-[#E6F4F2] border border-[#B9DDD9] text-[#142B2A] rounded-[12px] p-3 flex items-start gap-2.5"
    >
      <LayoutGrid className="h-4 w-4 text-[#087F76] shrink-0 mt-0.5" aria-hidden="true" />
      <div className="flex-1 min-w-0">
        <p className="text-xs font-bold text-[#065F59]">
          Tip: Add the ParkLink Home-Screen Widget
        </p>
        <p className="text-xs text-[#142B2A] mt-0.5">
          Long-press your home screen → <strong>Widgets</strong> → <strong>ParkLink</strong> for
          quick <strong>Mark Parked</strong> and <strong>Leaving</strong> access.
        </p>
      </div>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dismiss widget tip"
        className="p-1 rounded-md text-[#526662] hover:bg-white/70 hover:text-[#142B2A] cursor-pointer shrink-0"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
