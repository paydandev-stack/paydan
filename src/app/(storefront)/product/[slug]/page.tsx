import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { JsonLd } from "@/components/seo/json-ld";
import { absoluteSiteUrl } from "@/lib/site-url";
import type { Product } from "@/lib/types";
import { seoCategoryBySlug, seoProductBySlug } from "@/server/seo";
import { ProductPageClient } from "./product-client";

export const revalidate = 300;

type PageProps = { params: Promise<{ slug: string }> };

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const result = await seoProductBySlug(slug);
  if (!result) return {};

  const title = result.seoTitle || result.product.name;
  const description =
    result.seoDescription || result.product.description.slice(0, 160);
  const canonical = absoluteSiteUrl(`/product/${result.product.slug}`);
  const images = result.product.images.map((url) => ({
    url,
    alt: result.product.name,
  }));

  return {
    title,
    description,
    alternates: { canonical },
    openGraph: {
      type: "website",
      title,
      description,
      url: canonical,
      images,
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: result.product.images,
    },
  };
}

export default async function ProductPage({ params }: PageProps) {
  const { slug } = await params;
  const result = await seoProductBySlug(slug);
  if (!result) notFound();

  const categoryResult = await seoCategoryBySlug(result.category.slug);
  const related = (categoryResult?.products ?? [])
    .filter((product) => product.id !== result.product.id)
    .slice(0, 5);
  const canonical = absoluteSiteUrl(`/product/${result.product.slug}`);
  const productSchema: Record<string, unknown> = {
    "@type": "Product",
    "@id": `${canonical}#product`,
    name: result.product.name,
    description: result.seoDescription || result.product.description,
    image: result.product.images,
    sku: result.product.sku,
    category: result.category.name,
    brand: { "@type": "Brand", name: result.product.brand },
    url: canonical,
  };
  if (result.rating.count > 0) {
    productSchema.aggregateRating = {
      "@type": "AggregateRating",
      ratingValue: Number(result.rating.average.toFixed(1)),
      reviewCount: result.rating.count,
    };
  }

  return (
    <>
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@graph": [
            productSchema,
            {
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
                  name: "Shop",
                  item: absoluteSiteUrl("/shop"),
                },
                {
                  "@type": "ListItem",
                  position: 3,
                  name: result.category.name,
                  item: absoluteSiteUrl(`/category/${result.category.slug}`),
                },
                {
                  "@type": "ListItem",
                  position: 4,
                  name: result.product.name,
                  item: canonical,
                },
              ],
            },
          ],
        }}
      />
      <ProductPageClient
        initialProduct={result.product as unknown as Product}
        initialRelated={related as unknown as Product[]}
      />
    </>
  );
}
