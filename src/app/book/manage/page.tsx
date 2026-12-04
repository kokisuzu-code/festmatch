import BookingForm from "@/components/crm/booking-form";
import "../../admin/crm/operations/operations.css";
export const metadata = {
  title: "予約変更 | FestMatch",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};
export default function Page() {
  return <BookingForm manage />;
}
