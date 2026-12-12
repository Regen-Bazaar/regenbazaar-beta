import { PartnerApply } from "../../../components/partners/PartnerApply";
import "../../portfolio/my-impact.css";

export const metadata = { title: "Become a partner", alternates: { canonical: "/partners/apply" } };

export const dynamic = "force-dynamic";

// Ask to become a partner: sign in, send the application, read our answer here.
export default function ApplyPage() {
  return (
    <main className="page-wrap pc">
      <PartnerApply />
    </main>
  );
}
