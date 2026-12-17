// Plan list prices BEFORE GST, the same basis as Payment.amount (what MRR sums).
// The distributor licence prices (₹2,477 / ₹3,539) are these plus 18% GST.
export const PLAN_LIST_PRICE = Object.freeze({ CORE: 2099, SMART: 2999 });

export const planListPrice = (planType) => PLAN_LIST_PRICE[planType] || 0;
