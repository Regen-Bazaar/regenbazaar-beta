import { permanentRedirect } from "next/navigation";

// The public Dashboard is replaced by the creator's own screen (redesign phase 3).
export default function DashboardPage() {
  permanentRedirect("/my-impacts");
}
