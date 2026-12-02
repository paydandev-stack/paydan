import { database } from "@/server/db";
import { failure, json } from "@/server/http";
import { geographyCities, geographyStates } from "@/server/delivery-pricing";

export async function GET(request: Request) {
  try {
    const stateCode =
      new URL(request.url).searchParams.get("state") || undefined;
    const db = database();
    return json({
      states: stateCode ? undefined : await geographyStates(db),
      cities: await geographyCities(db, stateCode),
    });
  } catch (error) {
    return failure(error);
  }
}
