import { ApiError } from "../middlewares/error.js";

const isLive = String(process.env.SSLZ_IS_LIVE).toLowerCase() === "true";

const BASE_URL = isLive ? "https://securepay.sslcommerz.com" : "https://sandbox.sslcommerz.com";

const credentials = () => {
  const storeId = process.env.SSLZ_STORE_ID;
  const storePass = process.env.SSLZ_STORE_PASS;
  if (!storeId || !storePass) {
    throw new ApiError(500, "Payment gateway is not configured on the server");
  }
  return { store_id: storeId, store_passwd: storePass };
};

// opens a gateway session and returns the url the patient is sent to
export const initPayment = async (payload) => {
  const body = new URLSearchParams({
    ...credentials(),
    ...payload,
    currency: "BDT",
    shipping_method: "NO",
    product_profile: "general",
    product_category: "Medical consultation",
  });

  const res = await fetch(`${BASE_URL}/gwprocess/v4/api.php`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });

  if (!res.ok) throw new ApiError(502, "Could not reach the payment gateway");

  const data = await res.json();
  if (data.status !== "SUCCESS" || !data.GatewayPageURL) {
    throw new ApiError(502, data.failedreason || "The payment gateway rejected this request");
  }
  return { url: data.GatewayPageURL, sessionKey: data.sessionkey };
};

// the redirect from the gateway proves nothing on its own, this call does
export const validatePayment = async (valId) => {
  const query = new URLSearchParams({ ...credentials(), val_id: valId, format: "json" });

  const res = await fetch(`${BASE_URL}/validator/api/validationserverAPI.php?${query}`);
  if (!res.ok) throw new ApiError(502, "Could not verify the payment");

  return res.json();
};

export const isValidStatus = (status) => status === "VALID" || status === "VALIDATED";
