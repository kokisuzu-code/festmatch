import ResponseForm from "./response-form";
import "../admin/crm/operations/operations.css";
export const metadata = {
  title: "出店可否のご回答 | FestMatch",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};
export default function Page() {
  return <ResponseForm />;
}
