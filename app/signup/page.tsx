import { getDictionary } from "@/lib/i18n/get-dictionary";
import { resolveAuthLocale } from "@/lib/i18n/resolve-auth-locale";
import SignupClient from "./signup-client";

type SearchParams = Record<string, string | string[] | undefined>;

export default async function SignupPage({
  searchParams,
}: {
  searchParams?: Promise<SearchParams> | SearchParams;
}) {
  const resolvedSearchParams = await Promise.resolve(searchParams);

  const locale = await resolveAuthLocale({ searchParams: resolvedSearchParams });
  const dictionary = getDictionary(locale);

  return <SignupClient locale={locale} dictionary={dictionary} />;
}