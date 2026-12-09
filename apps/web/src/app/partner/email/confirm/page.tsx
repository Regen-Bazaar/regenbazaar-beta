import { EmailConfirm } from "../../../../components/partners/EmailConfirm";
import "../../../portfolio/my-impact.css";

export const metadata = { title: "Confirm your email", robots: { index: false } };
export const dynamic = "force-dynamic";

// The page a mailed link opens. The token is in the address after the #, so it is not sent to any server until the button
// is pressed; opening the page confirms nothing.
export default function Page() {
  return (
    <main className="page-wrap pc">
      <EmailConfirm />
    </main>
  );
}
