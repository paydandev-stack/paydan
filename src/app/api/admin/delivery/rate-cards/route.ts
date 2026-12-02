import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { Vendor } from "@/lib/types";
import { parseCsv } from "@/lib/csv";
import { vendorLocations } from "@/lib/fulfillment";
import { writeAudit } from "@/server/audit";
import { database, records, transaction } from "@/server/db";
import {
  geographyCities,
  geographyStates,
  normalizeGeographyName,
  routeRateFromRow,
} from "@/server/delivery-pricing";
import {
  failure,
  HttpError,
  json,
  requireCapability,
  sameOrigin,
  viewer,
} from "@/server/http";

const scope = z.enum(["global", "vendor", "fulfillment_location"]);
const createCard = z.object({
  action: z.literal("createCard"),
  name: z.string().trim().min(2).max(120),
  scope,
  vendorId: z.string().max(150).optional(),
  fulfillmentLocationId: z.string().max(150).optional(),
});
const rateInput = z
  .object({
    id: z.string().uuid().optional(),
    cardId: z.string().uuid(),
    originStateCode: z.string().max(40).optional(),
    originCityId: z.string().max(150).optional(),
    destinationStateCode: z.string().min(1).max(40),
    destinationCityId: z.string().max(150).optional(),
    serviceLevel: z.string().trim().min(1).max(60).default("standard"),
    shippingClass: z.string().trim().min(1).max(60).default("standard"),
    vendorCost: z.number().finite().min(0).max(100000000).default(0),
    customerFee: z.number().finite().min(0).max(100000000),
    transitDaysMin: z.number().int().min(0).max(365),
    transitDaysMax: z.number().int().min(0).max(365),
  })
  .refine((value) => value.transitDaysMax >= value.transitDaysMin, {
    message: "Maximum transit days cannot be below the minimum.",
  });
const input = z.discriminatedUnion("action", [
  createCard,
  z.object({ action: z.literal("saveRate"), rate: rateInput }),
  z.object({
    action: z.literal("deleteRate"),
    cardId: z.string().uuid(),
    rateId: z.string().uuid(),
  }),
  z.object({ action: z.literal("publishCard"), cardId: z.string().uuid() }),
  z.object({ action: z.literal("archiveCard"), cardId: z.string().uuid() }),
  z.object({
    action: z.literal("saveCity"),
    stateCode: z.string().min(1).max(40),
    name: z.string().trim().min(2).max(120),
    aliases: z.array(z.string().trim().min(1).max(120)).max(30).default([]),
    isRemote: z.boolean().default(false),
  }),
  z.object({
    action: z.literal("importCities"),
    fileName: z.string().trim().min(1).max(240),
    csv: z.string().min(1).max(2_000_000),
    apply: z.boolean().default(false),
  }),
  z.object({
    action: z.literal("importRates"),
    cardId: z.string().uuid(),
    fileName: z.string().trim().min(1).max(240),
    csv: z.string().min(1).max(2_000_000),
    apply: z.boolean().default(false),
  }),
]);

function amountKobo(value: number) {
  return Math.round(value * 100);
}

async function requestValue(request: Request) {
  const raw = await request.text();
  if (raw.length > 2_100_000) throw new HttpError(413, "Import is too large.");
  try {
    return input.parse(JSON.parse(raw));
  } catch (error) {
    if (error instanceof SyntaxError) throw new HttpError(400, "Invalid JSON.");
    throw error;
  }
}

async function cardRow(cardId: string) {
  const result = await database().query(
    "SELECT * FROM delivery_rate_card WHERE id=$1",
    [cardId],
  );
  if (!result.rows[0]) throw new HttpError(404, "Rate card not found.");
  return result.rows[0];
}

function publicCard(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    code: String(row.code),
    name: String(row.name),
    scope: String(row.scope),
    vendorId: row.vendor_id ? String(row.vendor_id) : undefined,
    fulfillmentLocationId: row.fulfillment_location_id
      ? String(row.fulfillment_location_id)
      : undefined,
    status: String(row.status),
    version: Number(row.version),
    source: String(row.source),
    publishedAt: row.published_at
      ? new Date(String(row.published_at)).toISOString()
      : undefined,
    updatedAt: new Date(String(row.updated_at)).toISOString(),
  };
}

export async function GET(request: Request) {
  try {
    requireCapability(await viewer(request.headers), "shipping.write");
    const db = database();
    const [cards, rates, states, cities, vendors] = await Promise.all([
      db.query("SELECT * FROM delivery_rate_card ORDER BY updated_at DESC"),
      db.query(
        "SELECT * FROM delivery_route_rate ORDER BY destination_state_code,destination_city_id NULLS FIRST",
      ),
      geographyStates(db),
      geographyCities(db),
      records<Vendor>(db, "vendors"),
    ]);
    return json({
      cards: cards.rows.map(publicCard),
      rates: rates.rows.map(routeRateFromRow),
      states,
      cities,
      vendors: vendors.map((vendor) => ({
        id: vendor.id,
        name: vendor.name,
        locations: vendorLocations(vendor).map((location) => ({
          id: location.id,
          label: location.label,
          city: location.city,
          state: location.state,
        })),
      })),
    });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: Request) {
  try {
    sameOrigin(request);
    const user = await viewer(request.headers);
    requireCapability(user, "shipping.write");
    const value = await requestValue(request);
    if (value.action === "createCard") {
      if (value.scope !== "global" && !value.vendorId)
        throw new HttpError(400, "Choose a vendor for this rate card.");
      if (
        value.scope === "fulfillment_location" &&
        !value.fulfillmentLocationId
      )
        throw new HttpError(400, "Choose a fulfilment location.");
      const id = randomUUID();
      const version = await database().query(
        `SELECT coalesce(max(version),0)+1 AS version FROM delivery_rate_card
         WHERE scope=$1 AND vendor_id IS NOT DISTINCT FROM $2
           AND fulfillment_location_id IS NOT DISTINCT FROM $3`,
        [
          value.scope,
          value.vendorId || null,
          value.fulfillmentLocationId || null,
        ],
      );
      await database().query(
        `INSERT INTO delivery_rate_card(
          id,code,name,scope,vendor_id,fulfillment_location_id,version,created_by
        ) VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
        [
          id,
          `RATE-${id.slice(0, 8).toUpperCase()}`,
          value.name,
          value.scope,
          value.vendorId || null,
          value.fulfillmentLocationId || null,
          Number(version.rows[0].version),
          user!.email,
        ],
      );
      await writeAudit(database(), {
        actor: user!.email,
        action: "deliveryRateCard.create",
        record: id,
        capability: "shipping.write",
        after: value,
      });
      return json({ id, saved: true });
    }
    if (value.action === "saveRate") {
      const rate = value.rate;
      const card = await cardRow(rate.cardId);
      if (card.status !== "draft")
        throw new HttpError(409, "Only draft rate cards can be edited.");
      if (rate.id) {
        const existing = await database().query(
          "SELECT rate_card_id FROM delivery_route_rate WHERE id=$1",
          [rate.id],
        );
        if (
          existing.rows[0] &&
          String(existing.rows[0].rate_card_id) !== rate.cardId
        )
          throw new HttpError(409, "This route belongs to another rate card.");
      }
      const id = rate.id || randomUUID();
      await database().query(
        `INSERT INTO delivery_route_rate(
          id,rate_card_id,origin_state_code,origin_city_id,
          destination_state_code,destination_city_id,service_level,
          shipping_class,pricing_mode,vendor_cost_kobo,customer_fee_kobo,
          transit_days_min,transit_days_max
        ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'flat',$9,$10,$11,$12)
        ON CONFLICT(id) DO UPDATE SET
          origin_state_code=excluded.origin_state_code,
          origin_city_id=excluded.origin_city_id,
          destination_state_code=excluded.destination_state_code,
          destination_city_id=excluded.destination_city_id,
          service_level=excluded.service_level,
          shipping_class=excluded.shipping_class,
          vendor_cost_kobo=excluded.vendor_cost_kobo,
          customer_fee_kobo=excluded.customer_fee_kobo,
          transit_days_min=excluded.transit_days_min,
          transit_days_max=excluded.transit_days_max,updated_at=now()`,
        [
          id,
          rate.cardId,
          rate.originStateCode || null,
          rate.originCityId || null,
          rate.destinationStateCode,
          rate.destinationCityId || null,
          rate.serviceLevel,
          rate.shippingClass,
          amountKobo(rate.vendorCost),
          amountKobo(rate.customerFee),
          rate.transitDaysMin,
          rate.transitDaysMax,
        ],
      );
      await writeAudit(database(), {
        actor: user!.email,
        action: "deliveryRouteRate.save",
        record: id,
        capability: "shipping.write",
        after: rate,
      });
      return json({ id, saved: true });
    }
    if (value.action === "deleteRate") {
      const card = await cardRow(value.cardId);
      if (card.status !== "draft")
        throw new HttpError(409, "Published rates cannot be deleted.");
      await database().query(
        "DELETE FROM delivery_route_rate WHERE id=$1 AND rate_card_id=$2",
        [value.rateId, value.cardId],
      );
      await writeAudit(database(), {
        actor: user!.email,
        action: "deliveryRouteRate.delete",
        record: value.rateId,
        capability: "shipping.write",
      });
      return json({ deleted: true });
    }
    if (value.action === "publishCard") {
      const card = await cardRow(value.cardId);
      if (card.status !== "draft")
        throw new HttpError(409, "Only a draft rate card can be published.");
      const count = await database().query(
        "SELECT count(*)::int AS count FROM delivery_route_rate WHERE rate_card_id=$1 AND active=true",
        [value.cardId],
      );
      if (!Number(count.rows[0].count))
        throw new HttpError(409, "Add at least one route before publishing.");
      await transaction(async (db) => {
        await db.query(
          `UPDATE delivery_rate_card SET status='archived',updated_at=now()
           WHERE status='published' AND scope=$1
             AND vendor_id IS NOT DISTINCT FROM $2
             AND fulfillment_location_id IS NOT DISTINCT FROM $3`,
          [card.scope, card.vendor_id, card.fulfillment_location_id],
        );
        await db.query(
          `UPDATE delivery_rate_card SET status='published',published_at=now(),
             approved_by=$2,updated_at=now() WHERE id=$1`,
          [value.cardId, user!.email],
        );
      });
      await writeAudit(database(), {
        actor: user!.email,
        action: "deliveryRateCard.publish",
        record: value.cardId,
        capability: "shipping.write",
      });
      return json({ published: true });
    }
    if (value.action === "archiveCard") {
      await database().query(
        "UPDATE delivery_rate_card SET status='archived',updated_at=now() WHERE id=$1",
        [value.cardId],
      );
      await writeAudit(database(), {
        actor: user!.email,
        action: "deliveryRateCard.archive",
        record: value.cardId,
        capability: "shipping.write",
      });
      return json({ archived: true });
    }
    if (value.action === "saveCity") {
      const normalized = normalizeGeographyName(value.name);
      const id = `${value.stateCode}-${normalized.replaceAll(" ", "-")}`;
      await database().query(
        `INSERT INTO geography_city(
          id,state_code,name,normalized_name,aliases,is_remote,active
        ) VALUES($1,$2,$3,$4,$5,$6,true)
        ON CONFLICT(state_code,normalized_name) DO UPDATE SET
          name=excluded.name,aliases=excluded.aliases,
          is_remote=excluded.is_remote,active=true,updated_at=now()`,
        [
          id,
          value.stateCode,
          value.name,
          normalized,
          JSON.stringify(value.aliases),
          value.isRemote,
        ],
      );
      await writeAudit(database(), {
        actor: user!.email,
        action: "deliveryGeography.city.save",
        record: id,
        capability: "shipping.write",
        after: value,
      });
      return json({ id, saved: true });
    }
    if (value.action === "importCities") {
      const rows = parseCsv(value.csv);
      const header = rows[0]?.map((cell) => normalizeGeographyName(cell));
      const expected = ["state", "city", "aliases", "is remote"];
      if (!header || expected.some((name, index) => header[index] !== name))
        throw new HttpError(
          400,
          "Use the required columns: state, city, aliases, is_remote.",
        );
      const states = await geographyStates(database());
      const stateFor = (name: string) =>
        states.find(
          (state) =>
            normalizeGeographyName(state.name) ===
              normalizeGeographyName(name) ||
            normalizeGeographyName(state.code) === normalizeGeographyName(name),
        );
      const seen = new Set<string>();
      const errors: Array<{ row: number; message: string }> = [];
      const parsed = rows.slice(1).flatMap((row, index) => {
        const rowNumber = index + 2;
        const state = stateFor(row[0] || "");
        const name = row[1]?.trim();
        const normalized = normalizeGeographyName(name || "");
        const key = `${state?.code}:${normalized}`;
        if (!state) errors.push({ row: rowNumber, message: "Unknown state." });
        if (!name || normalized.length < 2)
          errors.push({ row: rowNumber, message: "City name is required." });
        if (seen.has(key))
          errors.push({
            row: rowNumber,
            message: "Duplicate city in this file.",
          });
        seen.add(key);
        return state && name && errors.every((error) => error.row !== rowNumber)
          ? [
              {
                id: `${state.code}-${normalized.replaceAll(" ", "-")}`,
                stateCode: state.code,
                name,
                normalized,
                aliases: (row[2] || "")
                  .split("|")
                  .map((alias) => alias.trim())
                  .filter(Boolean),
                isRemote: ["true", "yes", "1"].includes(
                  String(row[3] || "")
                    .trim()
                    .toLowerCase(),
                ),
              },
            ]
          : [];
      });
      if (!value.apply)
        return json({
          validRows: parsed.length,
          errors,
          preview: parsed.slice(0, 20),
        });
      if (errors.length)
        throw new HttpError(
          400,
          `Fix ${errors.length} city import error${errors.length === 1 ? "" : "s"} before applying.`,
        );
      await transaction(async (db) => {
        for (const city of parsed)
          await db.query(
            `INSERT INTO geography_city(
              id,state_code,name,normalized_name,aliases,is_remote,active
            ) VALUES($1,$2,$3,$4,$5,$6,true)
            ON CONFLICT(state_code,normalized_name) DO UPDATE SET
              name=excluded.name,aliases=excluded.aliases,
              is_remote=excluded.is_remote,active=true,updated_at=now()`,
            [
              city.id,
              city.stateCode,
              city.name,
              city.normalized,
              JSON.stringify(city.aliases),
              city.isRemote,
            ],
          );
      });
      await writeAudit(database(), {
        actor: user!.email,
        action: "deliveryGeography.cityImport.apply",
        record: value.fileName,
        capability: "shipping.write",
        after: { rows: parsed.length },
      });
      return json({ imported: parsed.length });
    }

    const card = await cardRow(value.cardId);
    if (card.status !== "draft")
      throw new HttpError(409, "Import into a draft rate card.");
    const rows = parseCsv(value.csv);
    const expected = [
      "origin_state",
      "origin_city",
      "destination_state",
      "destination_city",
      "customer_fee_ngn",
      "vendor_cost_ngn",
      "transit_days_min",
      "transit_days_max",
      "service_level",
      "shipping_class",
    ];
    const header = rows[0]?.map((cell) => normalizeGeographyName(cell));
    if (
      !header ||
      expected.some(
        (name, index) => header[index] !== name.replaceAll("_", " "),
      )
    )
      throw new HttpError(
        400,
        `Use the required columns: ${expected.join(", ")}.`,
      );
    const db = database();
    const [states, cities] = await Promise.all([
      geographyStates(db),
      geographyCities(db),
    ]);
    const stateFor = (name: string) =>
      states.find(
        (state) =>
          normalizeGeographyName(state.name) === normalizeGeographyName(name) ||
          normalizeGeographyName(state.code) === normalizeGeographyName(name),
      );
    const cityFor = (stateCode: string, name: string) =>
      !name
        ? undefined
        : cities.find(
            (city) =>
              city.stateCode === stateCode &&
              normalizeGeographyName(city.name) ===
                normalizeGeographyName(name),
          );
    const errors: Array<{ row: number; message: string }> = [];
    const parsed = rows.slice(1).flatMap((row, index) => {
      const rowNumber = index + 2;
      const originState = row[0] ? stateFor(row[0]) : undefined;
      const destinationState = stateFor(row[2] || "");
      const originCity = originState
        ? cityFor(originState.code, row[1] || "")
        : undefined;
      const destinationCity = destinationState
        ? cityFor(destinationState.code, row[3] || "")
        : undefined;
      const customerFee = Number(row[4]);
      const vendorCost = Number(row[5] || 0);
      const transitDaysMin = Number(row[6]);
      const transitDaysMax = Number(row[7]);
      if (!destinationState)
        errors.push({ row: rowNumber, message: "Unknown destination state." });
      if (row[1] && !originCity)
        errors.push({ row: rowNumber, message: "Unknown origin city." });
      if (row[3] && !destinationCity)
        errors.push({ row: rowNumber, message: "Unknown destination city." });
      if (
        !Number.isFinite(customerFee) ||
        customerFee < 0 ||
        !Number.isFinite(vendorCost) ||
        vendorCost < 0
      )
        errors.push({
          row: rowNumber,
          message: "Fees must be valid non-negative numbers.",
        });
      if (
        !Number.isInteger(transitDaysMin) ||
        !Number.isInteger(transitDaysMax) ||
        transitDaysMin < 0 ||
        transitDaysMax < transitDaysMin
      )
        errors.push({
          row: rowNumber,
          message: "Transit day range is invalid.",
        });
      return destinationState &&
        errors.every((error) => error.row !== rowNumber)
        ? [
            {
              originStateCode: originState?.code,
              originCityId: originCity?.id,
              destinationStateCode: destinationState.code,
              destinationCityId: destinationCity?.id,
              customerFee,
              vendorCost,
              transitDaysMin,
              transitDaysMax,
              serviceLevel: row[8]?.trim() || "standard",
              shippingClass: row[9]?.trim() || "standard",
            },
          ]
        : [];
    });
    if (!value.apply)
      return json({
        validRows: parsed.length,
        errors,
        preview: parsed.slice(0, 20),
      });
    if (errors.length)
      throw new HttpError(
        400,
        `Fix ${errors.length} import error${errors.length === 1 ? "" : "s"} before applying.`,
      );
    const importId = randomUUID();
    await transaction(async (client) => {
      for (const rate of parsed)
        await client.query(
          `INSERT INTO delivery_route_rate(
            id,rate_card_id,origin_state_code,origin_city_id,
            destination_state_code,destination_city_id,service_level,
            shipping_class,pricing_mode,vendor_cost_kobo,customer_fee_kobo,
            transit_days_min,transit_days_max
          ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'flat',$9,$10,$11,$12)`,
          [
            randomUUID(),
            value.cardId,
            rate.originStateCode || null,
            rate.originCityId || null,
            rate.destinationStateCode,
            rate.destinationCityId || null,
            rate.serviceLevel,
            rate.shippingClass,
            amountKobo(rate.vendorCost),
            amountKobo(rate.customerFee),
            rate.transitDaysMin,
            rate.transitDaysMax,
          ],
        );
      await client.query(
        `INSERT INTO delivery_rate_import(
          id,rate_card_id,file_name,file_hash,uploaded_by,mode,status,
          rows_received,rows_accepted,rows_rejected,applied_at
        ) VALUES($1,$2,$3,$4,$5,'merge','applied',$6,$6,0,now())`,
        [
          importId,
          value.cardId,
          value.fileName,
          createHash("sha256").update(value.csv).digest("hex"),
          user!.email,
          parsed.length,
        ],
      );
      await client.query(
        "UPDATE delivery_rate_card SET source='spreadsheet',updated_at=now() WHERE id=$1",
        [value.cardId],
      );
    });
    await writeAudit(database(), {
      actor: user!.email,
      action: "deliveryRateImport.apply",
      record: importId,
      capability: "shipping.write",
      after: { fileName: value.fileName, rows: parsed.length },
    });
    return json({ imported: parsed.length, importId });
  } catch (error) {
    return failure(error);
  }
}
