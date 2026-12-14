import { useEffect, useRef, useState } from "react";
import lottie, { type AnimationItem } from "lottie-web";

interface Props {
  dataUrl?: string;
  mimeType?: string;
  emoji?: string;
  className?: string;
  size?: number;
}

export function StickerView({ dataUrl, mimeType, emoji, className, size = 140 }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
    if (!dataUrl || mimeType !== "application/x-tgsticker" || !containerRef.current) return;

    let anim: AnimationItem | null = null;
    let cancelled = false;

    (async () => {
      try {
        const idx = dataUrl.indexOf(",");
        const b64 = idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl;
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);

        let json: any;
        if (typeof DecompressionStream !== "undefined") {
          const ds = new DecompressionStream("gzip");
          const stream = new Blob([bytes]).stream().pipeThrough(ds);
          json = await new Response(stream).json();
        } else {
          throw new Error("DecompressionStream not supported");
        }

        if (cancelled || !containerRef.current) return;
        anim = lottie.loadAnimation({
          container: containerRef.current,
          renderer: "svg",
          loop: true,
          autoplay: true,
          animationData: json,
        });
      } catch (e) {
        console.error("TGS render error:", e);
        if (!cancelled) setFailed(true);
      }
    })();

    return () => {
      cancelled = true;
      anim?.destroy();
    };
  }, [dataUrl, mimeType]);

  if (!dataUrl || failed) {
    return (
      <div className="msg-emoji-big" style={{ fontSize: Math.max(24, Math.round(size * 0.35)) }}>
        {emoji || "🎭"}
      </div>
    );
  }

  if (mimeType === "video/webm") {
    return (
      <video
        autoPlay
        loop
        muted
        playsInline
        src={dataUrl}
        className={className}
        style={{ width: size, height: size, objectFit: "contain" }}
      />
    );
  }

  if (mimeType === "application/x-tgsticker") {
    return (
      <div
        ref={containerRef}
        className={className}
        style={{ width: size, height: size, display: "inline-block" }}
      />
    );
  }

  return (
    <img
      src={dataUrl}
      alt={emoji || "sticker"}
      className={className}
      style={{ width: size, height: size, objectFit: "contain" }}
    />
  );
}
