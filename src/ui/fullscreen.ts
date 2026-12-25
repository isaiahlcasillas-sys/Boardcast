import { useEffect, useState } from 'react';

/** Safari on the iPad supports this for any page; older versions only with the prefix. The iPhone may not. */
type Doc = Document & { webkitFullscreenElement?: Element | null; webkitFullscreenEnabled?: boolean; webkitExitFullscreen?: () => void };
type Root = HTMLElement & { webkitRequestFullscreen?: () => void };
const doc = () => document as Doc;
const active = () => !!(doc().fullscreenElement ?? doc().webkitFullscreenElement);

export function useFullscreen() {
  const [on, setOn] = useState(active);
  useEffect(() => {
    const update = () => setOn(active());
    const events = ['fullscreenchange', 'webkitfullscreenchange'];
    events.forEach((e) => document.addEventListener(e, update));
    return () => events.forEach((e) => document.removeEventListener(e, update));
  }, []);
  const toggle = async () => {
    const root = document.documentElement as Root;
    try {
      if (active()) await (doc().exitFullscreen ? doc().exitFullscreen() : doc().webkitExitFullscreen?.());
      else await (root.requestFullscreen ? root.requestFullscreen() : root.webkitRequestFullscreen?.());
    } catch { /* refused: the page stays as it is */ }
  };
  return { on, toggle, possible: !!(doc().fullscreenEnabled || doc().webkitFullscreenEnabled) };
}
