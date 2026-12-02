import { checkoutInitSchema } from "@/mobile-contract/schemas";
import { checkout } from "@/server/schemas";
import { initialize, quoteCart } from "@/server/payments";
import { database } from "@/server/db";
import { isMobileReturnUrl } from "@/server/origins";
import {
  deliveryEngineV2Enabled,
  persistDeliveryQuote,
} from "@/server/delivery-pricing";
import {
  mobileBody,
  mobileFailure,
  mobileJson,
  mobileLimit,
  mobileViewer,
  requireMobileUser,
} from "@/server/mobile-http";

export const runtime = "nodejs";

/**
 * POST /api/mobile/v1/checkout/initialize
 * Body: MobileCheckoutInit. Server recalculates totals, reserves stock,
 * initializes Paystack with the server secret, and returns the
 * authorization URL. The client never supplies the authoritative total —
 * `expectedTotal` is an anti-tamper check, and mismatches are rejected.
 * Idempotent on `key`.
 */
export async function POST(request: Request) {
  try {
    const user = await mobileViewer(request);
    requireMobileUser(user);
    await mobileLimit(`mobile-checkout:${user.id}`, 20);
    const raw = await mobileBody(request);
    const parsed = checkoutInitSchema.parse(raw);
    if (parsed.returnUrl && !isMobileReturnUrl(parsed.returnUrl))
      return mobileJson(
        {
          code: "validation",
          message: "This return URL is not approved for payments.",
        },
        400,
      );
    const input = checkout.parse({
      customerName: parsed.customerName,
      email: parsed.email,
      phone: parsed.phone,
      address: {
        label: parsed.address.label,
        recipient: parsed.address.recipient,
        phone: parsed.address.phone,
        street: parsed.address.street,
        landmark: parsed.address.landmark,
        city: parsed.address.city,
        state: parsed.address.state,
        cityId: parsed.address.cityId,
        stateCode: parsed.address.stateCode,
        isDefault: parsed.address.isDefault,
      },
      notes: parsed.notes,
      saveAddress: parsed.saveAddress,
      voucherCode: parsed.voucherCode,
      expectedTotal: parsed.expectedTotal,
      deliveryQuoteId: parsed.deliveryQuoteId,
    });
    if (raw.action === "quote") {
      const db = database();
      const quote = await quoteCart(db, user, input);
      const shipments = "shipments" in quote ? quote.shipments : [];
      const savedQuote = deliveryEngineV2Enabled()
        ? await persistDeliveryQuote(db, user, {
            address: input.address,
            subtotal: quote.subtotal,
            deliveryFee: quote.deliveryFee,
            discount: quote.discount,
            total: quote.total,
            items: quote.items.map((item) => ({
              productId: item.productId,
              variantId: item.variantId,
              quantity: item.quantity,
            })),
            shipments: shipments.map((shipment) => ({
              ...shipment,
              items: shipment.items.map((item) => ({
                productId: item.productId,
                variantId: item.variantId,
                quantity: item.quantity,
              })),
            })),
          })
        : undefined;
      return mobileJson({
        subtotal: quote.subtotal,
        deliveryFee: quote.deliveryFee,
        discount: quote.discount,
        total: quote.total,
        eta: quote.eta,
        quoteId: savedQuote?.id,
        expiresAt: savedQuote?.expiresAt,
        shipments: shipments.map((shipment) => ({
          originCity: shipment.originCity,
          originState: shipment.originState,
          fee: shipment.fee,
          eta: shipment.eta,
          itemCount: shipment.items.reduce(
            (sum, item) => sum + item.quantity,
            0,
          ),
        })),
      });
    }
    const order = await initialize(user, input, parsed.key, parsed.returnUrl);
    return mobileJson(order);
  } catch (error) {
    return mobileFailure(error);
  }
}
