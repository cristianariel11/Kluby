"use client";

import QRCode from "qrcode";
import { useEffect, useState } from "react";

export function QrCode({ value }: { value: string }) {
  const [src, setSrc] = useState("");

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(value, {
      margin: 1,
      width: 280,
      color: { dark: "#1a1208", light: "#f6edd9" },
    }).then((url) => {
      if (active) setSrc(url);
    });
    return () => {
      active = false;
    };
  }, [value]);

  if (!src) return <p className="muted">Armando el QR…</p>;
  return <img className="qr" src={src} alt="Código QR de entrada" width={280} height={280} />;
}
