import qrcode from "qrcode-generator";
import { useMemo } from "react";

/** Above this many characters a code switches to low error correction: a post-quantum address or a request link to one
 *  (about 1,700 to 1,900 characters) fits a smaller code that way, and a screen-to-camera scan needs little correction. */
const DENSE_ABOVE = 600;
/** The fewest pixels per module a phone camera reads reliably off a screen. */
const MIN_PX_PER_MODULE = 2.5;

/** A QR code as crisp SVG, dark on light whatever the theme so every phone camera reads it. */
export function QR({ text, size = 200, label }: { text: string; size?: number; label?: string }) {
  const svg = useMemo(() => {
    const q = qrcode(0, text.length > DENSE_ABOVE ? "L" : "M");
    q.addData(text, "Byte");
    q.make();
    const n = q.getModuleCount();
    let d = "";
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c},${r}h1v1h-1z`;
    return { n, d };
  }, [text]);
  // a dense code is drawn big enough to scan (the page keeps it inside its column: max-width 100%)
  const px = Math.max(size, Math.ceil((svg.n + 6) * MIN_PX_PER_MODULE));
  return (
    <div className="qr" style={{ width: px, maxWidth: "100%" }}>
      <svg viewBox={`-3 -3 ${svg.n + 6} ${svg.n + 6}`} width="100%" height="auto" style={{ display: "block", aspectRatio: "1" }} role="img" aria-label={label ?? "QR code"} shapeRendering="crispEdges">
        <rect x={-3} y={-3} width={svg.n + 6} height={svg.n + 6} fill="#fff" />
        <path d={svg.d} fill="#111" />
      </svg>
    </div>
  );
}
