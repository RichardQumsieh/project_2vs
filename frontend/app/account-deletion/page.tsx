import { LegalPageShell } from "@/components/legal-page-shell";
import AccountDeletionForm from "@/components/account-deletion-form";
import { legalPageLocale, type LegalSearchProps } from "@/lib/legal/page-locale";

export default async function Page(props: LegalSearchProps) {
  return (
    <LegalPageShell slug="account-deletion" {...await legalPageLocale(props)}>
      <AccountDeletionForm />
    </LegalPageShell>
  );
}
