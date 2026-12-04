import DocumentDownload from "./document-download";
import "../admin/crm/operations/operations.css";
export const metadata = {
  title: "共有書類 | FestMatch",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};
export default function Page() {
  return <DocumentDownload />;
}
