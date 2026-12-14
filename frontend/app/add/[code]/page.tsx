import type { Metadata } from "next";
import { AddContactLanding } from "@/components/add-contact-landing";
import { normalizeContactCode } from "@/lib/contact-link";

export const metadata: Metadata = {
  title: "Add a contact | Sophia",
  robots: { index: false, follow: false },
};

export default async function Page({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return <AddContactLanding code={normalizeContactCode(code)} />;
}
