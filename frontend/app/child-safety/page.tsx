import { LegalPageShell } from "@/components/legal-page-shell";
import { legalPageLocale, type LegalSearchProps } from "@/lib/legal/page-locale";

export default async function Page(props: LegalSearchProps) {
  return <LegalPageShell slug="child-safety" {...await legalPageLocale(props)} />;
}
