import { redirect } from 'next/navigation';

/** The Brief is part of Home (spec 0038); an old link or notification still arrives somewhere. */
export default async function BriefPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  redirect((await searchParams).settings ? '/settings#morning' : '/');
}
