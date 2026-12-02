// Icon of a badge, usable from server pages (the same rule as on "My impact").
import type { Badge } from "@rb/impact-engine";
import type { IconName } from "../ui/Icon";
import { unitIcon } from "../my-impact/data";

export function badgeIconName(b: Pick<Badge, "icon" | "family" | "id">): IconName {
  if (b.family === "impact") {
    const actionType = b.id.replace(/^impact_/, "").replace(/_\d+$/, "");
    return unitIcon({ actionType, domain: b.icon as never });
  }
  return b.icon as IconName;
}
