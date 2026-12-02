"use client";

// The whole frame failed (the layout itself): no stylesheet can be counted on, so the styles are inline.
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, minHeight: "100vh", display: "grid", placeItems: "center", background: "#f5efdc", color: "#25150d", fontFamily: "Georgia, serif" }}>
        <div style={{ maxWidth: 520, margin: 16, padding: "28px 20px", border: "1px solid rgba(37,21,13,0.14)", borderRadius: 16, background: "#fffbef", textAlign: "center" }}>
          <h1 style={{ margin: 0, fontSize: 26, fontWeight: 400 }}>Something broke on our side</h1>
          <p style={{ color: "#4f3d2c", fontSize: 18, lineHeight: 1.5 }}>The page could not be shown. Your wallet and your editions are not affected.</p>
          <button type="button" onClick={reset} style={{ minHeight: 48, padding: "0 24px", border: 0, borderRadius: 999, background: "#3f6c3b", color: "#f7f3e4", font: "inherit", fontSize: 18, cursor: "pointer" }}>
            Load the page again
          </button>
          <p style={{ color: "#6b5842", fontSize: 14, overflowWrap: "anywhere" }}>{error.digest ? `Reference ${error.digest}` : "No reference for this error."}</p>
        </div>
      </body>
    </html>
  );
}
