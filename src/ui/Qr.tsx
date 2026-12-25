import qrcode from 'qrcode-generator';
import { useMemo } from 'react';

export function Qr({ text, alt }: { text: string; alt: string }) {
  const src = useMemo(() => {
    const code = qrcode(0, 'M');
    code.addData(text);
    code.make();
    return code.createDataURL(6, 12);
  }, [text]);
  return <img className="qr" src={src} alt={alt} />;
}

export const onlyHere = () => ['localhost', '127.0.0.1'].includes(location.hostname);
export const LocalWarning = () => (onlyHere() ? <p className="panel warn">You opened this as “{location.hostname}”, so the link only works on this computer. Open the LAN address the server printed instead.</p> : null);
