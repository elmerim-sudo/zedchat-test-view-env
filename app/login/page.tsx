import { getDictionary } from "@/lib/i18n/get-dictionary";
import { resolveAuthLocale } from "@/lib/i18n/resolve-auth-locale";
import LoginClient from "./login-client";

type SearchParams = Record<string, string | string[] | undefined>;

export default async function LoginPage({
  searchParams,
}: {
  searchParams?: Promise<SearchParams> | SearchParams;
}) {
  const resolvedSearchParams = await Promise.resolve(searchParams);

  const locale = await resolveAuthLocale({ searchParams: resolvedSearchParams });
  const dictionary = getDictionary(locale);

  return <LoginClient locale={locale} dictionary={dictionary} />;
}