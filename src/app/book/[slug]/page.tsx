import BookingForm from "@/components/crm/booking-form";
import "../../admin/crm/operations/operations.css";
export const metadata = {
  title: "商談予約 | FestMatch",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};
export default async function Page({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  return <BookingForm slug={slug} />;
}
