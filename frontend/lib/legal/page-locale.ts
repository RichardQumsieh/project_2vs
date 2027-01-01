import type { LegalLocale } from "./policies";

export type LegalSearchProps = {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
};

export async function legalPageLocale(props: LegalSearchProps): Promise<{
  initialLocale: LegalLocale;
  explicitLocale: boolean;
}> {
  const { lang } = await props.searchParams;
  return {
    initialLocale: lang === "ar" ? "ar" : "en",
    explicitLocale: lang === "ar" || lang === "en",
  };
}
