import { useId } from "react";
import { emblemMarkup, type EmblemInput } from "../../lib/emblem";

/** The impact's picture on our own pages. Decorative: the title next to it names the impact. */
export function Emblem({ className = "", ...input }: EmblemInput & { className?: string }) {
  const uid = useId();
  return (
    <span className={`emblem ${className}`} aria-hidden="true">
      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="xMidYMid slice"
        // Built from the impact id, an area key and goal numbers only (lib/emblem.ts); no user text.
        dangerouslySetInnerHTML={{ __html: emblemMarkup(input, uid) }}
      />
    </span>
  );
}
