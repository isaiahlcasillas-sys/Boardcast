/** Keeps the screen on while the page is visible. Safari only allows it over HTTPS. */
export function keepAwake(): () => void {
  let lock: WakeLockSentinel | null = null;
  let stopped = false;
  const ask = () => {
    if (stopped || document.visibilityState !== 'visible' || (lock && !lock.released)) return;
    navigator.wakeLock?.request('screen').then((l) => { if (stopped) void l.release(); else lock = l; }).catch(() => {});
  };
  ask();
  document.addEventListener('visibilitychange', ask);
  document.addEventListener('click', ask);
  return () => {
    stopped = true;
    document.removeEventListener('visibilitychange', ask);
    document.removeEventListener('click', ask);
    void lock?.release();
  };
}
