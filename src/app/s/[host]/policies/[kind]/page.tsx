import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { storeForHost } from "@/app/_lib/storefront";
import { POLICY_KINDS, POLICY_TITLES, policyText } from "@/modules/legal";
import type { PolicyKind } from "@/db/schema";

type Props = { params: Promise<{ host: string; kind: string }> };

const isKind = (k: string): k is PolicyKind => (POLICY_KINDS as string[]).includes(k);

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { host, kind } = await params;
  if (!isKind(kind)) return {};
  const { store } = await storeForHost(host);
  return { title: `${POLICY_TITLES[kind]} | ${store.name.ar}` };
}

export default async function PolicyPage({ params }: Props) {
  const { host, kind } = await params;
  if (!isKind(kind)) notFound();
  const { store } = await storeForHost(host);
  const { text } = policyText(kind, { storeName: store.name.ar, legal: store.legal, policies: store.policies });
  return (
    <article className="mx-auto grid w-full max-w-2xl gap-4">
      <h1 className="page-title">{POLICY_TITLES[kind]}</h1>
      <div className="card whitespace-pre-line leading-8 text-stone-800">{text}</div>
    </article>
  );
}
