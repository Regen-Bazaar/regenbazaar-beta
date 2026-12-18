import { QfGuide, qfGuideMetadata } from "./QfGuide";

export const metadata = qfGuideMetadata("en");

export default function Page() {
  return <QfGuide lang="en" />;
}
