import React, { useState } from 'react';
import { Download, Smartphone, WifiOff } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall.ts';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-emerald-700/70 bg-emerald-950/30 text-emerald-300 hover:bg-emerald-900/40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Download className="w-3.5 h-3.5" />
        <span>Install Mobile App</span>
      </button>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setShowGuide(true)}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-700 text-slate-300 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Smartphone className="w-3.5 h-3.5 text-emerald-400" />
        <span>Mobile App</span>
      </button>

      {showGuide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-md rounded-lg border border-slate-800 bg-[#111827] p-5 space-y-4">
            <h3 className="text-base font-semibold text-slate-100">
              Install Meridian Spot on Mobile
            </h3>
            {isIOS ? (
              <p className="text-xs text-slate-300 leading-relaxed">
                1. Tap the <strong>Share</strong> icon in Safari.<br />
                2. Scroll down and select <strong>Add to Home Screen</strong>.
              </p>
            ) : (
              <div className="text-xs text-slate-300 leading-relaxed space-y-2">
                <p>
                  <strong>Instant Android Install (PWA):</strong> Open this app in Chrome on Android and tap the browser menu → <strong>Install app</strong> (or <strong>Add to Home screen</strong>) to run it full-screen.
                </p>
                <p className="text-slate-400">
                  <strong>Native Android APK Project:</strong> A Capacitor Android Gradle project is also included in the <code className="font-mono text-slate-200">android/</code> directory to compile a signed <code className="font-mono text-slate-200">.apk</code> locally in Android Studio.
                </p>
              </div>
            )}
            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full py-2 text-xs font-medium rounded bg-slate-800 hover:bg-slate-700 text-slate-100 transition-colors cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </>
  );
};

export const OfflineBanner: React.FC = () => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div className="bg-amber-950/90 border-b border-amber-800 px-4 py-2 text-xs text-amber-200 flex items-center justify-center gap-2">
      <WifiOff className="w-3.5 h-3.5 text-amber-400 shrink-0" />
      <span>Offline — Displaying cached terminal state until network reconnects.</span>
    </div>
  );
};
