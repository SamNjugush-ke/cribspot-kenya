// T-050 (R-M10): the default share image (1200×630) for pages without their own.
import { ImageResponse } from "next/og";

export const alt = "CribSpot Kenya: homes for rent across Kenya";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
// Edge runtime: the Node prerender of ImageResponse fails on Windows builds ("Invalid URL").
export const runtime = "edge";

export default function OpengraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          padding: "80px",
          background: "#004AAD",
          color: "#FFFFFF",
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ fontSize: 88, fontWeight: 800, letterSpacing: -2 }}>CribSpot Kenya</div>
        <div style={{ marginTop: 24, fontSize: 40, opacity: 0.92 }}>Houses, bedsitters and apartments for rent across Kenya</div>
        <div style={{ marginTop: 48, height: 8, width: 160, background: "#D62828", borderRadius: 4 }} />
      </div>
    ),
    size
  );
}
