"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { api } from "@/lib/api-client";
import { downloadCsv } from "@/lib/csv";
import { money } from "@/lib/format";
import type {
  DeliveryRateCard,
  DeliveryRouteRate,
  GeographyCity,
  GeographyState,
} from "@/lib/types";
import { AdminPageHeader } from "@/components/admin/page-header";

type VendorChoice = {
  id: string;
  name: string;
  locations: Array<{ id: string; label: string; city: string; state: string }>;
};
type Payload = {
  cards: DeliveryRateCard[];
  rates: DeliveryRouteRate[];
  states: GeographyState[];
  cities: GeographyCity[];
  vendors: VendorChoice[];
};
type ImportPreview = {
  validRows: number;
  errors: Array<{ row: number; message: string }>;
};

const emptyRate = {
  originStateCode: "",
  originCityId: "",
  destinationStateCode: "lagos",
  destinationCityId: "",
  customerFee: 0,
  vendorCost: 0,
  transitDaysMin: 1,
  transitDaysMax: 3,
  serviceLevel: "standard",
  shippingClass: "standard",
};

export default function DeliveryRatesPage() {
  const [data, setData] = useState<Payload>({
    cards: [],
    rates: [],
    states: [],
    cities: [],
    vendors: [],
  });
  const [cardId, setCardId] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [cardForm, setCardForm] = useState({
    name: "",
    scope: "global" as "global" | "vendor" | "fulfillment_location",
    vendorId: "",
    fulfillmentLocationId: "",
  });
  const [rateForm, setRateForm] = useState(emptyRate);
  const [importFile, setImportFile] = useState<{ name: string; csv: string }>();
  const [preview, setPreview] = useState<ImportPreview>();
  const [cityForm, setCityForm] = useState({
    stateCode: "lagos",
    name: "",
    aliases: "",
    isRemote: false,
  });
  const [cityImportFile, setCityImportFile] = useState<{
    name: string;
    csv: string;
  }>();
  const [cityPreview, setCityPreview] = useState<ImportPreview>();

  async function load(preferredCardId?: string) {
    const next = await api<Payload>("/api/admin/delivery/rate-cards");
    setData(next);
    setCardId((current) =>
      next.cards.some((card) => card.id === (preferredCardId || current))
        ? preferredCardId || current
        : next.cards[0]?.id || "",
    );
  }
  useEffect(() => {
    void load().catch((error) => setMessage((error as Error).message));
  }, []);

  const activeCard = data.cards.find((card) => card.id === cardId);
  const rates = data.rates.filter((rate) => rate.rateCardId === cardId);
  const selectedVendor = data.vendors.find(
    (vendor) => vendor.id === cardForm.vendorId,
  );
  const originCities = useMemo(
    () =>
      data.cities.filter((city) => city.stateCode === rateForm.originStateCode),
    [data.cities, rateForm.originStateCode],
  );
  const destinationCities = useMemo(
    () =>
      data.cities.filter(
        (city) => city.stateCode === rateForm.destinationStateCode,
      ),
    [data.cities, rateForm.destinationStateCode],
  );
  const cityName = (id?: string) =>
    id ? data.cities.find((city) => city.id === id)?.name : "All cities";
  const stateName = (code?: string) =>
    code ? data.states.find((state) => state.code === code)?.name : "Any state";

  async function mutate(
    value: object,
    success: string,
    preferredCardId?: string,
  ) {
    setBusy(true);
    setMessage("");
    try {
      const result = await api<{ id?: string }>(
        "/api/admin/delivery/rate-cards",
        value,
      );
      await load(preferredCardId || result.id);
      setMessage(success);
      return result;
    } catch (error) {
      setMessage((error as Error).message);
      throw error;
    } finally {
      setBusy(false);
    }
  }

  async function createCard(event: FormEvent) {
    event.preventDefault();
    try {
      await mutate(
        {
          action: "createCard",
          ...cardForm,
          vendorId: cardForm.vendorId || undefined,
          fulfillmentLocationId: cardForm.fulfillmentLocationId || undefined,
        },
        "Draft rate card created.",
      );
      setCardForm({
        name: "",
        scope: "global",
        vendorId: "",
        fulfillmentLocationId: "",
      });
    } catch {}
  }

  async function saveRate(event: FormEvent) {
    event.preventDefault();
    if (!activeCard) return;
    try {
      await mutate(
        {
          action: "saveRate",
          rate: {
            cardId: activeCard.id,
            ...rateForm,
            originStateCode: rateForm.originStateCode || undefined,
            originCityId: rateForm.originCityId || undefined,
            destinationCityId: rateForm.destinationCityId || undefined,
          },
        },
        "Route rate saved.",
        activeCard.id,
      );
      setRateForm(emptyRate);
    } catch {}
  }

  async function previewImport(apply: boolean) {
    if (!activeCard || !importFile) return;
    setBusy(true);
    setMessage("");
    try {
      const result = await api<ImportPreview & { imported?: number }>(
        "/api/admin/delivery/rate-cards",
        {
          action: "importRates",
          cardId: activeCard.id,
          fileName: importFile.name,
          csv: importFile.csv,
          apply,
        },
      );
      if (apply) {
        await load(activeCard.id);
        setPreview(undefined);
        setImportFile(undefined);
        setMessage(`${result.imported || 0} route rates imported.`);
      } else {
        setPreview(result);
        setMessage(
          result.errors.length
            ? "The preview found rows that need correction."
            : `${result.validRows} rows are ready to import.`,
        );
      }
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function previewCityImport(apply: boolean) {
    if (!cityImportFile) return;
    setBusy(true);
    setMessage("");
    try {
      const result = await api<ImportPreview & { imported?: number }>(
        "/api/admin/delivery/rate-cards",
        {
          action: "importCities",
          fileName: cityImportFile.name,
          csv: cityImportFile.csv,
          apply,
        },
      );
      if (apply) {
        await load(cardId);
        setCityPreview(undefined);
        setCityImportFile(undefined);
        setMessage(`${result.imported || 0} cities imported.`);
      } else {
        setCityPreview(result);
        setMessage(
          result.errors.length
            ? "The city preview found rows that need correction."
            : `${result.validRows} cities are ready to import.`,
        );
      }
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <AdminPageHeader
        eyebrow="Settings · Delivery"
        title="State and city delivery rates"
        description="Versioned route pricing by vendor and fulfilment location, with spreadsheet import and controlled publishing."
        action={
          <Link className="admin-btn quiet" href="/admin/settings/shipping">
            Legacy delivery settings
          </Link>
        }
      />
      <section className="admin-card">
        <h2>Serviceable city registry</h2>
        <p>
          Add each city once, then reuse its canonical name in manual routes and
          spreadsheet imports. Aliases prevent common spelling variations from
          producing duplicate destinations.
        </p>
        <form
          className="operations-form"
          onSubmit={(event) => {
            event.preventDefault();
            void mutate(
              {
                action: "saveCity",
                stateCode: cityForm.stateCode,
                name: cityForm.name,
                aliases: cityForm.aliases
                  .split(",")
                  .map((alias) => alias.trim())
                  .filter(Boolean),
                isRemote: cityForm.isRemote,
              },
              "City added to the delivery registry.",
              cardId,
            )
              .then(() =>
                setCityForm({
                  ...cityForm,
                  name: "",
                  aliases: "",
                  isRemote: false,
                }),
              )
              .catch(() => undefined);
          }}
        >
          <label>
            State
            <select
              value={cityForm.stateCode}
              onChange={(event) =>
                setCityForm({ ...cityForm, stateCode: event.target.value })
              }
            >
              {data.states.map((state) => (
                <option key={state.code} value={state.code}>
                  {state.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            City
            <input
              required
              value={cityForm.name}
              onChange={(event) =>
                setCityForm({ ...cityForm, name: event.target.value })
              }
            />
          </label>
          <label>
            Aliases (comma separated)
            <input
              value={cityForm.aliases}
              onChange={(event) =>
                setCityForm({ ...cityForm, aliases: event.target.value })
              }
            />
          </label>
          <label>
            <input
              type="checkbox"
              checked={cityForm.isRemote}
              onChange={(event) =>
                setCityForm({ ...cityForm, isRemote: event.target.checked })
              }
            />{" "}
            Remote-area destination
          </label>
          <button className="admin-btn primary" disabled={busy}>
            Save city
          </button>
        </form>
        <div className="form-actions">
          <button
            className="admin-btn secondary"
            onClick={() =>
              downloadCsv("paydan-city-registry-template.csv", [
                ["state", "city", "aliases", "is_remote"],
                ["Lagos", "Lekki", "Lekki Phase 1|Lekki Peninsula", false],
              ])
            }
          >
            Download city CSV template
          </button>
          <input
            type="file"
            accept=".csv,text/csv"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (!file) return;
              void file.text().then((csv) => {
                setCityImportFile({ name: file.name, csv });
                setCityPreview(undefined);
              });
            }}
          />
          <button
            className="admin-btn secondary"
            disabled={busy || !cityImportFile}
            onClick={() => void previewCityImport(false)}
          >
            Preview cities
          </button>
          <button
            className="admin-btn primary"
            disabled={
              busy ||
              !cityImportFile ||
              !cityPreview ||
              cityPreview.errors.length > 0
            }
            onClick={() => void previewCityImport(true)}
          >
            Import {cityPreview?.validRows || 0} cities
          </button>
        </div>
        {cityPreview?.errors.map((error) => (
          <p className="form-error" key={`city:${error.row}:${error.message}`}>
            Row {error.row}: {error.message}
          </p>
        ))}
      </section>

      <section className="admin-card">
        <h2>Create a rate card</h2>
        <p>
          Draft changes do not affect checkout. Publishing replaces the current
          published card for the same scope while retaining its history.
        </p>
        <form className="operations-form" onSubmit={createCard}>
          <label>
            Card name
            <input
              required
              value={cardForm.name}
              onChange={(event) =>
                setCardForm({ ...cardForm, name: event.target.value })
              }
            />
          </label>
          <label>
            Pricing scope
            <select
              value={cardForm.scope}
              onChange={(event) =>
                setCardForm({
                  ...cardForm,
                  scope: event.target.value as typeof cardForm.scope,
                  vendorId: "",
                  fulfillmentLocationId: "",
                })
              }
            >
              <option value="global">All vendors</option>
              <option value="vendor">One vendor</option>
              <option value="fulfillment_location">
                One dispatch location
              </option>
            </select>
          </label>
          {cardForm.scope !== "global" && (
            <label>
              Vendor
              <select
                required
                value={cardForm.vendorId}
                onChange={(event) =>
                  setCardForm({
                    ...cardForm,
                    vendorId: event.target.value,
                    fulfillmentLocationId: "",
                  })
                }
              >
                <option value="">Choose vendor</option>
                {data.vendors.map((vendor) => (
                  <option key={vendor.id} value={vendor.id}>
                    {vendor.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {cardForm.scope === "fulfillment_location" && (
            <label>
              Dispatch location
              <select
                required
                value={cardForm.fulfillmentLocationId}
                onChange={(event) =>
                  setCardForm({
                    ...cardForm,
                    fulfillmentLocationId: event.target.value,
                  })
                }
              >
                <option value="">Choose location</option>
                {selectedVendor?.locations.map((location) => (
                  <option key={location.id} value={location.id}>
                    {location.label} · {location.city}, {location.state}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button className="admin-btn primary" disabled={busy}>
            Create draft
          </button>
        </form>
      </section>

      <section className="admin-card">
        <div className="admin-section-heading">
          <div>
            <h2>Rate-card workspace</h2>
            <p>{rates.length} configured routes in the selected version.</p>
          </div>
          <select
            value={cardId}
            onChange={(event) => setCardId(event.target.value)}
          >
            <option value="">Choose rate card</option>
            {data.cards.map((card) => (
              <option key={card.id} value={card.id}>
                {card.name} · v{card.version} · {card.status}
              </option>
            ))}
          </select>
        </div>
        {activeCard && (
          <div className="form-actions">
            <span className={`status-chip ${activeCard.status}`}>
              {activeCard.status}
            </span>
            {activeCard.status === "draft" && (
              <button
                className="admin-btn primary"
                disabled={busy || !rates.length}
                onClick={() =>
                  void mutate(
                    { action: "publishCard", cardId: activeCard.id },
                    "Rate card published. Checkout now uses this version.",
                    activeCard.id,
                  ).catch(() => undefined)
                }
              >
                Publish version
              </button>
            )}
            {activeCard.status !== "archived" && (
              <button
                className="admin-btn secondary"
                disabled={busy}
                onClick={() =>
                  void mutate(
                    { action: "archiveCard", cardId: activeCard.id },
                    "Rate card archived.",
                    activeCard.id,
                  ).catch(() => undefined)
                }
              >
                Archive
              </button>
            )}
          </div>
        )}
      </section>

      {activeCard?.status === "draft" && (
        <section className="admin-card">
          <h2>Add a route manually</h2>
          <form className="operations-form" onSubmit={saveRate}>
            <label>
              Origin state (optional)
              <select
                value={rateForm.originStateCode}
                onChange={(event) =>
                  setRateForm({
                    ...rateForm,
                    originStateCode: event.target.value,
                    originCityId: "",
                  })
                }
              >
                <option value="">Any origin state</option>
                {data.states.map((state) => (
                  <option key={state.code} value={state.code}>
                    {state.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Origin city (optional)
              <select
                value={rateForm.originCityId}
                onChange={(event) =>
                  setRateForm({ ...rateForm, originCityId: event.target.value })
                }
              >
                <option value="">All cities</option>
                {originCities.map((city) => (
                  <option key={city.id} value={city.id}>
                    {city.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Destination state
              <select
                required
                value={rateForm.destinationStateCode}
                onChange={(event) =>
                  setRateForm({
                    ...rateForm,
                    destinationStateCode: event.target.value,
                    destinationCityId: "",
                  })
                }
              >
                {data.states.map((state) => (
                  <option key={state.code} value={state.code}>
                    {state.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Destination city (optional)
              <select
                value={rateForm.destinationCityId}
                onChange={(event) =>
                  setRateForm({
                    ...rateForm,
                    destinationCityId: event.target.value,
                  })
                }
              >
                <option value="">All cities in state</option>
                {destinationCities.map((city) => (
                  <option key={city.id} value={city.id}>
                    {city.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Customer fee (NGN)
              <input
                type="number"
                min="0"
                step="0.01"
                required
                value={rateForm.customerFee}
                onChange={(event) =>
                  setRateForm({
                    ...rateForm,
                    customerFee: Number(event.target.value),
                  })
                }
              />
            </label>
            <label>
              Vendor cost (NGN)
              <input
                type="number"
                min="0"
                step="0.01"
                required
                value={rateForm.vendorCost}
                onChange={(event) =>
                  setRateForm({
                    ...rateForm,
                    vendorCost: Number(event.target.value),
                  })
                }
              />
            </label>
            <label>
              Minimum transit days
              <input
                type="number"
                min="0"
                required
                value={rateForm.transitDaysMin}
                onChange={(event) =>
                  setRateForm({
                    ...rateForm,
                    transitDaysMin: Number(event.target.value),
                  })
                }
              />
            </label>
            <label>
              Maximum transit days
              <input
                type="number"
                min="0"
                required
                value={rateForm.transitDaysMax}
                onChange={(event) =>
                  setRateForm({
                    ...rateForm,
                    transitDaysMax: Number(event.target.value),
                  })
                }
              />
            </label>
            <button className="admin-btn primary" disabled={busy}>
              Save route
            </button>
          </form>
        </section>
      )}

      {activeCard?.status === "draft" && (
        <section className="admin-card">
          <h2>Spreadsheet import</h2>
          <p>
            Preview validates every state, city, fee and ETA before any row is
            saved.
          </p>
          <div className="form-actions">
            <button
              className="admin-btn secondary"
              onClick={() =>
                downloadCsv("paydan-delivery-rates-template.csv", [
                  [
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
                  ],
                  [
                    "Lagos",
                    "Ikeja",
                    "Oyo",
                    "Ibadan",
                    6500,
                    5000,
                    1,
                    3,
                    "standard",
                    "standard",
                  ],
                ])
              }
            >
              Download CSV template
            </button>
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (!file) return;
                void file.text().then((csv) => {
                  setImportFile({ name: file.name, csv });
                  setPreview(undefined);
                });
              }}
            />
            <button
              className="admin-btn secondary"
              disabled={busy || !importFile}
              onClick={() => void previewImport(false)}
            >
              Preview import
            </button>
            <button
              className="admin-btn primary"
              disabled={
                busy || !importFile || !preview || preview.errors.length > 0
              }
              onClick={() => void previewImport(true)}
            >
              Apply {preview?.validRows || 0} rows
            </button>
          </div>
          {preview?.errors.map((error) => (
            <p className="form-error" key={`${error.row}:${error.message}`}>
              Row {error.row}: {error.message}
            </p>
          ))}
        </section>
      )}

      <section className="admin-card">
        <h2>Configured routes</h2>
        {!rates.length ? (
          <p>No routes have been added to this card yet.</p>
        ) : (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Origin</th>
                  <th>Destination</th>
                  <th>Customer fee</th>
                  <th>Vendor cost</th>
                  <th>ETA</th>
                  <th>Class</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {rates.map((rate) => (
                  <tr key={rate.id}>
                    <td>
                      {cityName(rate.originCityId)} ·{" "}
                      {stateName(rate.originStateCode)}
                    </td>
                    <td>
                      {cityName(rate.destinationCityId)} ·{" "}
                      {stateName(rate.destinationStateCode)}
                    </td>
                    <td>{money(rate.customerFeeKobo / 100)}</td>
                    <td>{money(rate.vendorCostKobo / 100)}</td>
                    <td>
                      {rate.transitDaysMin}–{rate.transitDaysMax} days
                    </td>
                    <td>{rate.shippingClass}</td>
                    <td>
                      {activeCard?.status === "draft" && (
                        <button
                          className="admin-btn danger"
                          disabled={busy}
                          onClick={() =>
                            void mutate(
                              {
                                action: "deleteRate",
                                cardId: activeCard.id,
                                rateId: rate.id,
                              },
                              "Route removed.",
                              activeCard.id,
                            ).catch(() => undefined)
                          }
                        >
                          Delete
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p role="status">{message}</p>
      </section>
    </>
  );
}
