"use client";

import { useEffect, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { RELEASES_URL, appContactLink, formatContactCode } from "@/lib/contact-link";

/** Landing for a personal contact QR link: open the app, or download it. Never reveals who the code belongs to. */
export function AddContactLanding({ code }: { code: string | null }) {
  const [tried, setTried] = useState(false);
  const appLink = code ? appContactLink(code) : null;

  useEffect(() => {
    if (!appLink) return;
    // Try to hand off to the app on phones; the buttons stay available if nothing happens.
    const timer = setTimeout(() => {
      if (/android|iphone|ipad/i.test(navigator.userAgent)) {
        setTried(true);
        window.location.href = appLink;
      }
    }, 600);
    return () => clearTimeout(timer);
  }, [appLink]);

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#F7F6F2] px-5 py-10 text-[#272433]">
      <section className="w-full max-w-sm rounded-[28px] bg-white p-7 text-center shadow-[0_18px_60px_rgba(39,36,51,0.10)]">
        <p className="text-[11px] font-extrabold tracking-[0.18em] text-[#898592]">SOPHIA CONTACT</p>
        {code && appLink ? (
          <>
            <h1 className="mt-2 font-serif text-2xl">Someone wants to connect</h1>
            <p className="mt-2 text-sm leading-6 text-[#898592]">Open this link in the Sophia app to see who it is and add them.</p>
            <div className="mx-auto mt-5 w-fit rounded-2xl border border-[#ECE9EF] p-3">
              <QRCodeSVG value={appLink} size={168} fgColor="#272433" />
            </div>
            <p className="mt-3 text-xs font-bold tracking-[0.2em] text-[#6D55A5]">{formatContactCode(code)}</p>
            <a href={appLink} onClick={() => setTried(true)} className="mt-6 block rounded-full bg-[#6D55A5] px-5 py-3 text-sm font-extrabold text-white">Open in app</a>
            <a href={RELEASES_URL} className="mt-3 block rounded-full border border-[#E6DFF0] px-5 py-3 text-sm font-bold text-[#6D55A5]">Download Sophia</a>
            {tried ? <p className="mt-4 text-xs leading-5 text-[#898592]">Nothing happened? Install Sophia, then scan this code from the app: tap the QR icon in your inbox, then Scan.</p> : null}
          </>
        ) : (
          <>
            <h1 className="mt-2 font-serif text-2xl">This link isn&apos;t valid</h1>
            <p className="mt-2 text-sm leading-6 text-[#898592]">Ask your friend to share their QR code again.</p>
            <a href={RELEASES_URL} className="mt-6 block rounded-full border border-[#E6DFF0] px-5 py-3 text-sm font-bold text-[#6D55A5]">Download Sophia</a>
          </>
        )}
      </section>
    </main>
  );
}
