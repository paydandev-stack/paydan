import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { JsonLd } from "@/components/seo/json-ld";
import { absoluteSiteUrl } from "@/lib/site-url";
import type { Product } from "@/lib/types";
import { seoCategoryBySlug } from "@/server/seo";
import { CategoryPageClient } from "./category-client";

export const revalidate = 300;

type PageProps = { params: Promise<{ slug: string }> };

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const result = await seoCategoryBySlug(slug);
  if (!result) return {};

  const title = `${result.category.name} department`;
  const description = result.category.description;
  const canonical = absoluteSiteUrl(`/category/${result.category.slug}`);
  return {
    title,
    description,
    alternates: { canonical },
    openGraph: { type: "website", title, description, url: canonical },
    twitter: { card: "summary", title, description },
  };
}

export default async function CategoryPage({ params }: PageProps) {
  const { slug } = await params;
  const result = await seoCategoryBySlug(slug);
  if (!result) notFound();

  const canonical = absoluteSiteUrl(`/category/${result.category.slug}`);
  return (
    <>
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "BreadcrumbList",
          itemListElement: [
            {
              "@type": "ListItem",
              position: 1,
              name: "Home",
              item: absoluteSiteUrl("/"),
            },
            {
              "@type": "ListItem",
              position: 2,
              name: "Departments",
              item: absoluteSiteUrl("/categories"),
            },
            {
              "@type": "ListItem",
              position: 3,
              name: result.category.name,
              item: canonical,
            },
          ],
        }}
      />
      <CategoryPageClient
        initialCategory={result.category}
        initialProducts={result.products as unknown as Product[]}
      />
    </>
  );
}
