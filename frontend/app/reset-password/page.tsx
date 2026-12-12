import { ResetPasswordScreen } from "@/components/reset-password-screen";

type Param = string | string[] | undefined;
const first = (value: Param) => (Array.isArray(value) ? value[0] ?? "" : value ?? "");

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: Param; identifier?: Param; mode?: Param }>;
}) {
  const params = await searchParams;
  return (
    <ResetPasswordScreen
      token={first(params.token)}
      identifier={first(params.identifier)}
      mode={first(params.mode) === "recovery" ? "recovery" : "code"}
    />
  );
}
