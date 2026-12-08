// The full partner terms, set as headings and lists. The words are exactly termsText(): what the partner signs.
import { termsText } from "../../lib/partner-terms";

export function TermsText({ feeBps, text = termsText(feeBps) }: { feeBps: number; text?: string }) {
  const blocks = text.split("\n\n").map((b) => b.split("\n").filter(Boolean));
  return (
    <div className="flex flex-col gap-4">
      {blocks
        // The first block is the document's own title; the sheet already carries one.
        .filter((lines) => lines.length > 1)
        .map(([head, ...lines]) => (
          <section key={head}>
            <h3 className="font-semibold">{head}</h3>
            {lines[0]?.startsWith("- ") ? (
              <ul className="list-disc pl-5">
                {lines.map((l) => (
                  <li key={l}>{l.replace(/^- /, "")}</li>
                ))}
              </ul>
            ) : (
              lines.map((l) => <p key={l}>{l}</p>)
            )}
          </section>
        ))}
    </div>
  );
}
