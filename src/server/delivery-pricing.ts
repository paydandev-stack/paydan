import "server-only";

import { createHash, randomUUID } from "node:crypto";
import type {
  Address,
  DeliveryRouteRate,
  GeographyCity,
  GeographyState,
  Product,
  VendorFulfillmentLocation,
} from "@/lib/types";
import type { Queryable } from "./db";
import { HttpError, type Viewer } from "./http";
import { kobo, naira } from "./schemas";

export type DeliveryRateMatch = {
  rateId: string;
  rateCardId: string;
  rateCardVersion: number;
  rateCardScope: "global" | "vendor" | "fulfillment_location";
  serviceLevel: string;
  shippingClass: string;
  customerFeeKobo: number;
  vendorCostKobo: number;
  transitDaysMin: number;
  transitDaysMax: number;
  destinationStateCode: string;
  destinationCityId?: string;
};

export type DeliveryAddress = Pick<Address, "street" | "city" | "state"> &
  Partial<Pick<Address, "cityId" | "stateCode">>;

export type DeliveryShipmentSnapshot = {
  vendorId: string;
  fulfillmentLocationId?: string;
  originCity?: string;
  originState?: string;
  rateId?: string;
  rateCardId?: string;
  rateCardVersion?: number;
  serviceLevel?: string;
  shippingClass?: string;
  vendorCost?: number;
  fee: number;
  eta: string;
  items: Array<{
    productId: string;
    variantId?: string;
    quantity: number;
  }>;
};

type RateRow = Record<string, unknown> & {
  id: string;
  rate_card_id: string;
  scope: DeliveryRateMatch["rateCardScope"];
  version: number;
};

export function normalizeGeographyName(value: string) {
  const normalized = value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
  return normalized === "federal capital territory" ? "fct" : normalized;
}

export function deliveryEngineV2Enabled() {
  return process.env.DELIVERY_ENGINE_V2_ENABLED === "true";
}

export function deliveryCityPricingEnabled() {
  return process.env.DELIVERY_CITY_PRICING_ENABLED !== "false";
}

export function deliveryWeightPricingEnabled() {
  return process.env.DELIVERY_WEIGHT_PRICING_ENABLED === "true";
}

export async function geographyStates(
  db: Queryable,
): Promise<GeographyState[]> {
  const result = await db.query(
    `SELECT code,name,active FROM geography_state
     WHERE active=true ORDER BY CASE WHEN code='fct' THEN 0 ELSE 1 END,name`,
  );
  return result.rows.map((row) => ({
    code: String(row.code),
    name: String(row.name),
    active: Boolean(row.active),
  }));
}

export async function geographyCities(
  db: Queryable,
  stateCode?: string,
): Promise<GeographyCity[]> {
  const result = await db.query(
    `SELECT id,state_code,name,aliases,is_remote,active
     FROM geography_city
     WHERE active=true AND ($1::text IS NULL OR state_code=$1)
     ORDER BY state_code,name`,
    [stateCode || null],
  );
  return result.rows.map((row) => ({
    id: String(row.id),
    stateCode: String(row.state_code),
    name: String(row.name),
    aliases: Array.isArray(row.aliases)
      ? row.aliases.map(String)
      : JSON.parse(String(row.aliases || "[]")),
    isRemote: Boolean(row.is_remote),
    active: Boolean(row.active),
  }));
}

async function resolveState(
  db: Queryable,
  address: Pick<DeliveryAddress, "state" | "stateCode">,
) {
  const normalized = normalizeGeographyName(address.stateCode || address.state);
  const result = await db.query(
    `SELECT code,name FROM geography_state
     WHERE active=true AND (code=$1 OR normalized_name=$1) LIMIT 1`,
    [normalized],
  );
  if (!result.rows[0])
    throw new HttpError(
      409,
      `Delivery pricing is not configured for ${address.state}.`,
    );
  return {
    code: String(result.rows[0].code),
    name: String(result.rows[0].name),
  };
}

async function resolveCity(
  db: Queryable,
  stateCode: string,
  value: { city?: string; cityId?: string },
) {
  const cities = await geographyCities(db, stateCode);
  const normalized = normalizeGeographyName(value.city || "");
  return cities.find(
    (city) =>
      city.id === value.cityId ||
      normalizeGeographyName(city.name) === normalized ||
      city.aliases.some(
        (alias) => normalizeGeographyName(alias) === normalized,
      ),
  );
}

function rowNumber(row: Record<string, unknown>, key: string) {
  const value = Number(row[key] ?? 0);
  return Number.isFinite(value) ? value : 0;
}

function calculatedCustomerFee(
  row: Record<string, unknown>,
  weightGrams: number,
) {
  if (String(row.pricing_mode) === "flat")
    return rowNumber(row, "customer_fee_kobo");
  const included = rowNumber(row, "included_weight_grams");
  const excessGrams = Math.max(0, weightGrams - included);
  const extraKilograms = Math.ceil(excessGrams / 1000);
  let fee =
    rowNumber(row, "base_fee_kobo") +
    extraKilograms * rowNumber(row, "additional_kg_fee_kobo") +
    rowNumber(row, "remote_surcharge_kobo");
  const minimum = row.minimum_fee_kobo;
  const maximum = row.maximum_fee_kobo;
  if (minimum !== null && minimum !== undefined)
    fee = Math.max(fee, Number(minimum));
  if (maximum !== null && maximum !== undefined)
    fee = Math.min(fee, Number(maximum));
  return fee;
}

function productWeightGrams(product: Product, quantity: number) {
  const profile = product.shippingProfile;
  if (!profile) return 0;
  const actual = Math.max(0, Number(profile.actualWeightKg || 0) * 1000);
  const dimensional =
    profile.lengthCm && profile.widthCm && profile.heightCm
      ? (profile.lengthCm * profile.widthCm * profile.heightCm * 1000) / 5000
      : 0;
  return Math.round(Math.max(actual, dimensional) * quantity);
}

function shipmentClass(products: Product[]) {
  const classes = new Set(
    products.map(
      (product) => product.shippingProfile?.shippingClass || "standard",
    ),
  );
  return classes.size === 1 ? [...classes][0] : "standard";
}

export async function resolveDeliveryRate(
  db: Queryable,
  input: {
    vendorId: string;
    location: VendorFulfillmentLocation;
    destination: DeliveryAddress;
    products: Array<{ product: Product; quantity: number }>;
    serviceLevel?: string;
  },
): Promise<DeliveryRateMatch | null> {
  const destinationState = await resolveState(db, input.destination);
  const destinationCity = deliveryCityPricingEnabled()
    ? await resolveCity(db, destinationState.code, input.destination)
    : undefined;
  const originState = await resolveState(db, {
    state: input.location.state,
    stateCode: input.location.stateCode,
  });
  const originCity = await resolveCity(db, originState.code, {
    city: input.location.city,
    cityId: input.location.cityId,
  });
  const serviceLevel = input.serviceLevel || "standard";
  const requestedClass = shipmentClass(
    input.products.map((entry) => entry.product),
  );
  const weightGrams = input.products.reduce(
    (sum, entry) => sum + productWeightGrams(entry.product, entry.quantity),
    0,
  );
  const result = await db.query(
    `SELECT route.*,card.scope,card.vendor_id,card.fulfillment_location_id,
            card.version
     FROM delivery_route_rate route
     JOIN delivery_rate_card card ON card.id=route.rate_card_id
     WHERE route.active=true AND card.status='published'
       AND (card.effective_from IS NULL OR card.effective_from<=now())
       AND (card.effective_until IS NULL OR card.effective_until>now())
       AND (route.effective_from IS NULL OR route.effective_from<=now())
       AND (route.effective_until IS NULL OR route.effective_until>now())
       AND route.destination_state_code=$1
       AND (route.destination_city_id IS NULL OR route.destination_city_id=$2)
       AND (route.origin_state_code IS NULL OR route.origin_state_code=$3)
       AND (route.origin_city_id IS NULL OR route.origin_city_id=$4)
       AND route.service_level=$5
       AND route.shipping_class=ANY($6::text[])
       AND (route.pricing_mode='flat' OR $9::boolean)
       AND (
         card.scope='global' OR
         (card.scope='vendor' AND card.vendor_id=$7) OR
         (card.scope='fulfillment_location' AND card.vendor_id=$7
           AND card.fulfillment_location_id=$8)
       )`,
    [
      destinationState.code,
      destinationCity?.id || null,
      originState.code,
      originCity?.id || null,
      serviceLevel,
      requestedClass === "standard"
        ? ["standard"]
        : [requestedClass, "standard"],
      input.vendorId,
      input.location.id,
      deliveryWeightPricingEnabled(),
    ],
  );
  const ranked = result.rows
    .map((row) => {
      const scope = String(row.scope);
      const score =
        (scope === "fulfillment_location"
          ? 600
          : scope === "vendor"
            ? 400
            : 200) +
        (row.destination_city_id ? 80 : 0) +
        (row.origin_city_id ? 40 : 0) +
        (String(row.shipping_class) === requestedClass ? 20 : 0);
      return { row: row as RateRow, score };
    })
    .sort(
      (left, right) =>
        right.score - left.score ||
        calculatedCustomerFee(left.row, weightGrams) -
          calculatedCustomerFee(right.row, weightGrams),
    );
  const selected = ranked[0]?.row;
  if (!selected) return null;
  return {
    rateId: String(selected.id),
    rateCardId: String(selected.rate_card_id),
    rateCardVersion: Number(selected.version),
    rateCardScope: selected.scope,
    serviceLevel: String(selected.service_level),
    shippingClass: String(selected.shipping_class),
    customerFeeKobo: calculatedCustomerFee(selected, weightGrams),
    vendorCostKobo: rowNumber(selected, "vendor_cost_kobo"),
    transitDaysMin: rowNumber(selected, "transit_days_min"),
    transitDaysMax: rowNumber(selected, "transit_days_max"),
    destinationStateCode: destinationState.code,
    destinationCityId: destinationCity?.id,
  };
}

export function deliveryQuoteHash(
  address: DeliveryAddress,
  items: Array<{
    productId: string;
    variantId?: string;
    quantity: number;
  }>,
) {
  return createHash("sha256")
    .update(
      JSON.stringify({
        address: {
          state: normalizeGeographyName(address.stateCode || address.state),
          city: normalizeGeographyName(address.cityId || address.city),
          street: address.street.trim().toLowerCase(),
        },
        items: [...items]
          .sort((a, b) =>
            `${a.productId}:${a.variantId}`.localeCompare(
              `${b.productId}:${b.variantId}`,
            ),
          )
          .map((item) => ({
            productId: item.productId,
            variantId: item.variantId,
            quantity: item.quantity,
          })),
      }),
    )
    .digest("hex");
}

function shipmentSignature(shipments: DeliveryShipmentSnapshot[]) {
  return JSON.stringify(
    shipments
      .map((shipment) => ({
        fulfillmentLocationId: shipment.fulfillmentLocationId,
        rateId: shipment.rateId,
        rateCardId: shipment.rateCardId,
        rateCardVersion: shipment.rateCardVersion,
        serviceLevel: shipment.serviceLevel,
        fee: shipment.fee,
      }))
      .sort((left, right) =>
        String(left.fulfillmentLocationId).localeCompare(
          String(right.fulfillmentLocationId),
        ),
      ),
  );
}

export async function persistDeliveryQuote(
  db: Queryable,
  user: Viewer,
  input: {
    address: DeliveryAddress;
    subtotal: number;
    deliveryFee: number;
    discount: number;
    total: number;
    items: Array<{ productId: string; variantId?: string; quantity: number }>;
    shipments?: DeliveryShipmentSnapshot[];
  },
) {
  const id = randomUUID();
  const expiresAt = new Date(
    Date.now() +
      Math.max(
        5,
        Math.min(120, Number(process.env.DELIVERY_QUOTE_TTL_MINUTES || 30)),
      ) *
        60 *
        1000,
  ).toISOString();
  const shipments = input.shipments || [];
  const versions = [
    ...new Map(
      shipments
        .filter((shipment) => shipment.rateCardId)
        .map((shipment) => [
          shipment.rateCardId,
          {
            id: shipment.rateCardId,
            version: shipment.rateCardVersion,
          },
        ]),
    ).values(),
  ];
  await db.query(
    `INSERT INTO delivery_quote(
      id,owner_id,address_snapshot,cart_hash,subtotal_kobo,
      delivery_total_kobo,discount_kobo,grand_total_kobo,
      rate_card_versions,shipments,expires_at
    ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [
      id,
      user.id,
      JSON.stringify(input.address),
      deliveryQuoteHash(input.address, input.items),
      kobo(input.subtotal),
      kobo(input.deliveryFee),
      kobo(input.discount),
      kobo(input.total),
      JSON.stringify(versions),
      JSON.stringify(shipments),
      expiresAt,
    ],
  );
  return { id, expiresAt };
}

export async function assertDeliveryQuote(
  db: Queryable,
  user: Viewer,
  quoteId: string,
  input: {
    address: DeliveryAddress;
    total: number;
    items: Array<{ productId: string; variantId?: string; quantity: number }>;
    shipments?: DeliveryShipmentSnapshot[];
  },
) {
  const result = await db.query(
    `SELECT * FROM delivery_quote
     WHERE id=$1 AND owner_id=$2 AND status='active' FOR UPDATE`,
    [quoteId, user.id],
  );
  const quote = result.rows[0];
  if (!quote) throw new HttpError(409, "This delivery quote is unavailable.");
  if (Date.parse(String(quote.expires_at)) <= Date.now()) {
    await db.query("UPDATE delivery_quote SET status='expired' WHERE id=$1", [
      quoteId,
    ]);
    throw new HttpError(
      409,
      "This delivery quote expired. Review the order again.",
    );
  }
  if (
    String(quote.cart_hash) !== deliveryQuoteHash(input.address, input.items) ||
    Number(quote.grand_total_kobo) !== kobo(input.total) ||
    (input.shipments &&
      shipmentSignature(
        Array.isArray(quote.shipments)
          ? (quote.shipments as DeliveryShipmentSnapshot[])
          : JSON.parse(String(quote.shipments || "[]")),
      ) !== shipmentSignature(input.shipments))
  )
    throw new HttpError(
      409,
      "The cart or delivery address changed. Review the updated delivery quote.",
    );
  return quote;
}

export async function consumeDeliveryQuote(db: Queryable, quoteId: string) {
  await db.query(
    `UPDATE delivery_quote SET status='consumed',consumed_at=now()
     WHERE id=$1 AND status='active'`,
    [quoteId],
  );
}

export function deliveryMatchToShipment(
  match: DeliveryRateMatch,
  dispatchDays: number,
) {
  return {
    fee: naira(match.customerFeeKobo),
    vendorCost: naira(match.vendorCostKobo),
    eta: `${dispatchDays + match.transitDaysMin}–${dispatchDays + match.transitDaysMax} days`,
    rateId: match.rateId,
    rateCardId: match.rateCardId,
    rateCardVersion: match.rateCardVersion,
    serviceLevel: match.serviceLevel,
    shippingClass: match.shippingClass,
  };
}

export function routeRateFromRow(
  row: Record<string, unknown>,
): DeliveryRouteRate {
  return {
    id: String(row.id),
    rateCardId: String(row.rate_card_id),
    originStateCode: row.origin_state_code
      ? String(row.origin_state_code)
      : undefined,
    originCityId: row.origin_city_id ? String(row.origin_city_id) : undefined,
    destinationStateCode: String(row.destination_state_code),
    destinationCityId: row.destination_city_id
      ? String(row.destination_city_id)
      : undefined,
    serviceLevel: String(row.service_level),
    shippingClass: String(row.shipping_class),
    pricingMode: String(row.pricing_mode) as "flat" | "formula",
    vendorCostKobo: Number(row.vendor_cost_kobo),
    customerFeeKobo: Number(row.customer_fee_kobo),
    baseFeeKobo: Number(row.base_fee_kobo),
    includedWeightGrams: Number(row.included_weight_grams),
    additionalKgFeeKobo: Number(row.additional_kg_fee_kobo),
    minimumFeeKobo:
      row.minimum_fee_kobo === null ? undefined : Number(row.minimum_fee_kobo),
    maximumFeeKobo:
      row.maximum_fee_kobo === null ? undefined : Number(row.maximum_fee_kobo),
    remoteSurchargeKobo: Number(row.remote_surcharge_kobo),
    transitDaysMin: Number(row.transit_days_min),
    transitDaysMax: Number(row.transit_days_max),
    active: Boolean(row.active),
    effectiveFrom: row.effective_from
      ? new Date(String(row.effective_from)).toISOString()
      : undefined,
    effectiveUntil: row.effective_until
      ? new Date(String(row.effective_until)).toISOString()
      : undefined,
  };
}
