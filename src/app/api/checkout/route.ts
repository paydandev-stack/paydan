import { z } from "zod";
import {
  body,
  failure,
  json,
  limit,
  requireUser,
  sameOrigin,
  viewer,
} from "@/server/http";
import { checkout } from "@/server/schemas";
import {
  initialize,
  quoteCart,
  resumePayment,
  verifyPayment,
} from "@/server/payments";
import { database } from "@/server/db";
import {
  deliveryEngineV2Enabled,
  persistDeliveryQuote,
} from "@/server/delivery-pricing";
export async function POST(request: Request) {
  try {
    sameOrigin(request);
    const user = await viewer(request.headers);
    requireUser(user);
    await limit(`checkout:${user.id}`, 20);
    const value = await body(request);
    if (value.action === "verify")
      return json(
        await verifyPayment(z.string().max(150).parse(value.reference), user),
      );
    if (value.action === "resume")
      return json(
        await resumePayment(user, z.string().max(150).parse(value.orderId)),
      );
    const input = checkout.parse(value.input);
    if (value.action === "quote") {
      const db = database();
      const q = await quoteCart(db, user, input);
      const shipments = "shipments" in q ? q.shipments : [];
      const savedQuote =
        deliveryEngineV2Enabled() && !input.orderId
          ? await persistDeliveryQuote(db, user, {
              address: input.address,
              subtotal: q.subtotal,
              deliveryFee: q.deliveryFee,
              discount: q.discount,
              total: q.total,
              items: q.items.map((item) => ({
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
      return json({
        subtotal: q.subtotal,
        deliveryFee: q.deliveryFee,
        discount: q.discount,
        total: q.total,
        eta: q.eta,
        quoteId: savedQuote?.id,
        expiresAt: savedQuote?.expiresAt,
        shipments: shipments.map((shipment) => ({
          vendorId: shipment.vendorId,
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
    return json(
      await initialize(user, input, z.string().uuid().parse(value.key)),
    );
  } catch (error) {
    return failure(error);
  }
}
