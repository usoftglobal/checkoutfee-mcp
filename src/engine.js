import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATASET = JSON.parse(readFileSync(join(__dirname, "..", "data", "fees.json"), "utf8"));

export const DATASET_VERSION = DATASET.datasetVersion;
export const PROVIDERS = DATASET.providers;

function round2(n) {
  return Math.round(n * 100) / 100;
}

function round4(n) {
  return Math.round(n * 10000) / 10000;
}

export function getProvider(slug) {
  const key = String(slug || "").trim().toLowerCase();
  const aliases = {
    "shopify-payments": "shopify",
    "shopify_payments": "shopify",
    "paypal-checkout": "paypal",
    "square-pos": "square",
  };
  const resolved = aliases[key] || key;
  return PROVIDERS.find((p) => p.slug === resolved) || null;
}

export function listPaymentGateways(category = "all") {
  const cat = String(category || "all").toLowerCase();
  const filtered =
    cat === "all"
      ? PROVIDERS
      : PROVIDERS.filter((p) => p.category.toLowerCase() === cat);

  return {
    datasetVersion: DATASET_VERSION,
    sourceUrl: "https://checkoutfee.com/providers",
    count: filtered.length,
    providers: filtered.map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      defaultTierId: p.defaultTierId,
      officialUrl: p.officialUrl,
      tiers: p.tiers.map((t) => ({
        id: t.id,
        name: t.name,
        monthlyUsd: t.monthlyUsd,
        annualMonthlyUsd: t.annualMonthlyUsd,
        onlineCardPct: round4(t.onlineCardPct * 100),
        onlineCardFixedUsd: t.onlineCardFixedUsd,
        posCardPct: round4(t.posCardPct * 100),
        posCardFixedUsd: t.posCardFixedUsd,
        intlCardSurchargePct: round4(t.intlCardSurchargePct * 100),
        fxConversionPct: round4(t.fxConversionPct * 100),
        thirdPartyFeePct: round4(t.thirdPartyFeePct * 100),
        monthlyMinimumUsd: t.monthlyMinimumUsd,
      })),
    })),
  };
}

/**
 * Single-transaction forward (receive) or reverse (request_to_net) fee calculation.
 */
export function calculatePaymentFee({
  gateway = "stripe",
  tierId,
  amountUsd,
  mode = "receive",
  channel = "online",
  isInternational = false,
  hasCurrencyConversion = false,
  useShopifyThirdPartyGateway = false,
}) {
  const amt = Number(amountUsd);
  if (!Number.isFinite(amt) || amt <= 0) {
    throw new Error("amountUsd must be a positive number");
  }
  const normalizedMode = mode === "request_to_net" || mode === "reverse" ? "request_to_net" : "receive";
  const provider = getProvider(gateway);
  if (!provider) {
    throw new Error(
      `Unknown gateway "${gateway}". Supported: ${PROVIDERS.map((p) => p.slug).join(", ")}`
    );
  }

  const tier =
    (tierId ? provider.tiers.find((t) => t.id === tierId) : null) ||
    provider.tiers.find((t) => t.id === provider.defaultTierId) ||
    provider.tiers[0];

  // Stripe ACH Direct Debit special 0.8% capped at $5.00
  if (provider.slug === "stripe" && tier.id === "ach-direct-debit") {
    if (normalizedMode === "receive") {
      const fee = Math.min(5, amt * 0.008);
      const net = Math.max(0, amt - fee);
      return {
        gateway: provider.slug,
        gatewayName: provider.name,
        tierId: tier.id,
        tierName: tier.name,
        mode: normalizedMode,
        channel: "ach",
        grossChargeUsd: round2(amt),
        baseFeeUsd: round2(fee),
        intlSurchargeUsd: 0,
        fxConversionUsd: 0,
        thirdPartyPenaltyUsd: 0,
        totalFeeUsd: round2(fee),
        netPayoutUsd: round2(net),
        effectiveFeePct: round4((fee / amt) * 100),
        sourceUrl: "https://checkoutfee.com/calculators",
      };
    }
    const uncappedGross = amt / (1 - 0.008);
    const gross = uncappedGross - amt >= 5 ? amt + 5 : uncappedGross;
    const fee = gross - amt;
    return {
      gateway: provider.slug,
      gatewayName: provider.name,
      tierId: tier.id,
      tierName: tier.name,
      mode: normalizedMode,
      channel: "ach",
      grossChargeUsd: round2(gross),
      baseFeeUsd: round2(fee),
      intlSurchargeUsd: 0,
      fxConversionUsd: 0,
      thirdPartyPenaltyUsd: 0,
      totalFeeUsd: round2(fee),
      netPayoutUsd: round2(amt),
      effectiveFeePct: round4((fee / gross) * 100),
      sourceUrl: "https://checkoutfee.com/calculators",
    };
  }

  const usePos = channel === "pos" || channel === "in_person";
  const basePct = usePos ? tier.posCardPct : tier.onlineCardPct;
  const fixedUsd = usePos ? tier.posCardFixedUsd : tier.onlineCardFixedUsd;
  const intlPct = isInternational ? tier.intlCardSurchargePct : 0;
  const fxPct = hasCurrencyConversion ? tier.fxConversionPct : 0;
  const platformPct =
    tier.platformTxFeePct +
    (provider.slug === "shopify" && useShopifyThirdPartyGateway ? tier.thirdPartyFeePct : 0);
  const totalPct = basePct + intlPct + fxPct + platformPct;

  if (totalPct >= 0.95) {
    throw new Error("Combined fee percentage cannot exceed 95%");
  }

  let gross;
  let net;
  if (normalizedMode === "receive") {
    gross = amt;
    const fee = gross * totalPct + fixedUsd + tier.listingFeeUsd;
    net = Math.max(0, gross - fee);
  } else {
    net = amt;
    gross = (net + fixedUsd + tier.listingFeeUsd) / (1 - totalPct);
  }

  const baseFeeUsd = gross * basePct + fixedUsd + tier.listingFeeUsd;
  const intlSurchargeUsd = gross * intlPct;
  const fxConversionUsd = gross * fxPct;
  const thirdPartyPenaltyUsd = gross * platformPct;
  const totalFeeUsd = baseFeeUsd + intlSurchargeUsd + fxConversionUsd + thirdPartyPenaltyUsd;

  return {
    gateway: provider.slug,
    gatewayName: provider.name,
    tierId: tier.id,
    tierName: tier.name,
    mode: normalizedMode,
    channel: usePos ? "pos" : "online",
    isInternational: Boolean(isInternational),
    hasCurrencyConversion: Boolean(hasCurrencyConversion),
    rateSummary: `${(basePct * 100).toFixed(2)}% + $${fixedUsd.toFixed(2)}`,
    grossChargeUsd: round2(gross),
    baseFeeUsd: round2(baseFeeUsd),
    intlSurchargeUsd: round2(intlSurchargeUsd),
    fxConversionUsd: round2(fxConversionUsd),
    thirdPartyPenaltyUsd: round2(thirdPartyPenaltyUsd),
    totalFeeUsd: round2(totalFeeUsd),
    netPayoutUsd: round2(net),
    effectiveFeePct: round4((totalFeeUsd / gross) * 100),
    sourceUrl: "https://checkoutfee.com/calculators",
  };
}

/**
 * Reverse pricing across one or multiple core payment gateways:
 * "How much should I charge so I net exactly targetNetUsd?"
 */
export function reverseInvoicePrice({
  targetNetUsd,
  gateways = ["stripe", "paypal", "square", "shopify", "adyen"],
  channel = "online",
  isInternational = false,
  hasCurrencyConversion = false,
}) {
  const target = Number(targetNetUsd);
  if (!Number.isFinite(target) || target <= 0) {
    throw new Error("targetNetUsd must be a positive number");
  }
  const slugs = Array.isArray(gateways) && gateways.length > 0
    ? gateways
    : ["stripe", "paypal", "square", "shopify", "adyen"];

  const rows = slugs
    .map((slug) =>
      calculatePaymentFee({
        gateway: slug,
        amountUsd: target,
        mode: "request_to_net",
        channel,
        isInternational,
        hasCurrencyConversion,
      })
    )
    .sort((a, b) => a.grossChargeUsd - b.grossChargeUsd);

  return {
    targetNetUsd: round2(target),
    channel,
    isInternational: Boolean(isInternational),
    hasCurrencyConversion: Boolean(hasCurrencyConversion),
    lowestGrossGateway: rows[0]?.gateway ?? null,
    results: rows,
    sourceUrl: "https://checkoutfee.com/calculators",
  };
}

function pickOptimalTier(provider, input) {
  const annualGmv = input.monthlyGmvUsd * 12;
  if (provider.slug === "shopify") {
    const tiers = provider.tiers.filter((t) => t.id !== "plus" || input.monthlyGmvUsd >= 150000);
    let best = tiers[0] ?? provider.tiers[0];
    let bestCost = Number.POSITIVE_INFINITY;
    for (const t of tiers) {
      const sub = input.annualBilling ? t.annualMonthlyUsd : t.monthlyUsd;
      const pen = input.useShopifyThirdPartyGateway ? t.thirdPartyFeePct : 0;
      const est = sub + input.monthlyGmvUsd * (t.onlineCardPct + pen);
      if (est < bestCost) {
        bestCost = est;
        best = t;
      }
    }
    return best;
  }
  if (provider.slug === "bigcommerce" || provider.slug === "webflow" || provider.slug === "squarespace") {
    const eligible = provider.tiers.filter(
      (t) => t.gmvCapAnnualUsd === null || annualGmv <= t.gmvCapAnnualUsd
    );
    const pool = eligible.length > 0 ? eligible : [provider.tiers[provider.tiers.length - 1]];
    let best = pool[0];
    let bestCost = Number.POSITIVE_INFINITY;
    for (const t of pool) {
      const sub = input.annualBilling ? t.annualMonthlyUsd : t.monthlyUsd;
      const est = sub + input.monthlyGmvUsd * (t.onlineCardPct + t.platformTxFeePct);
      if (est < bestCost) {
        bestCost = est;
        best = t;
      }
    }
    return best;
  }
  return provider.tiers.find((t) => t.id === provider.defaultTierId) || provider.tiers[0];
}

/**
 * Compare monthly checkout & payment gateway TCO for a given GMV profile.
 */
export function compareGatewaysMonthly({
  monthlyGmvUsd = 25000,
  avgOrderValueUsd = 75,
  intlSharePct = 15,
  fxConversionSharePct = 50,
  channel = "online",
  annualBilling = true,
  useShopifyThirdPartyGateway = false,
  gateways = ["stripe", "paypal", "square", "shopify", "adyen"],
}) {
  const gmv = Number(monthlyGmvUsd);
  const aov = Number(avgOrderValueUsd);
  if (!Number.isFinite(gmv) || gmv < 100) {
    throw new Error("monthlyGmvUsd must be at least 100");
  }
  if (!Number.isFinite(aov) || aov < 1) {
    throw new Error("avgOrderValueUsd must be at least 1");
  }

  const orderCount = Math.max(1, Math.round(gmv / aov));
  const intlFraction = Math.max(0, Math.min(1, Number(intlSharePct || 0) / 100));
  const fxFraction = intlFraction * Math.max(0, Math.min(1, Number(fxConversionSharePct || 0) / 100));

  const targetProviders =
    gateways === "all" || (Array.isArray(gateways) && gateways.includes("all"))
      ? PROVIDERS.filter((p) => p.category !== "fx_rail" && p.category !== "fulfillment")
      : (Array.isArray(gateways) ? gateways : ["stripe", "paypal", "square", "shopify", "adyen"]).map((slug) => {
          const p = getProvider(slug);
          if (!p) throw new Error(`Unknown gateway "${slug}"`);
          return p;
        });

  const input = {
    monthlyGmvUsd: gmv,
    avgOrderValueUsd: aov,
    annualBilling: Boolean(annualBilling),
    useShopifyThirdPartyGateway: Boolean(useShopifyThirdPartyGateway),
  };

  const rows = targetProviders
    .map((provider) => {
      const tier = pickOptimalTier(provider, input);
      const subscriptionUsd = input.annualBilling ? tier.annualMonthlyUsd : tier.monthlyUsd;
      const isPos = channel === "pos" || channel === "in_person";
      const cardPct = isPos ? tier.posCardPct : tier.onlineCardPct;
      const cardFixed = isPos ? tier.posCardFixedUsd : tier.onlineCardFixedUsd;

      const domesticProcessingUsd = gmv * cardPct + orderCount * cardFixed;
      const intlCardSurchargeUsd = gmv * intlFraction * tier.intlCardSurchargePct;
      const fxConversionUsd = gmv * fxFraction * tier.fxConversionPct;
      let platformOrPenaltyFeeUsd = gmv * tier.platformTxFeePct;
      if (provider.slug === "shopify" && input.useShopifyThirdPartyGateway) {
        platformOrPenaltyFeeUsd += gmv * tier.thirdPartyFeePct;
      }
      const listingFeeUsd = orderCount * tier.listingFeeUsd;

      const rawTotal =
        subscriptionUsd +
        domesticProcessingUsd +
        intlCardSurchargeUsd +
        fxConversionUsd +
        platformOrPenaltyFeeUsd +
        listingFeeUsd;
      const totalMonthlyFeeUsd = Math.max(tier.monthlyMinimumUsd || 0, rawTotal);
      const netPayoutUsd = gmv - totalMonthlyFeeUsd;
      const effectiveFeePct = (totalMonthlyFeeUsd / gmv) * 100;

      const notes = [];
      if (tier.monthlyMinimumUsd > 0 && rawTotal < tier.monthlyMinimumUsd) {
        notes.push(`Minimum monthly invoice $${tier.monthlyMinimumUsd} applied`);
      }
      if (provider.slug === "shopify" && input.useShopifyThirdPartyGateway && tier.thirdPartyFeePct > 0) {
        notes.push(`Includes +${(tier.thirdPartyFeePct * 100).toFixed(1)}% 3rd-party gateway penalty`);
      }
      if (provider.slug === "paypal" && fxFraction > 0) {
        notes.push("Includes 3.5% PayPal FX spread on converted cross-border volume");
      }

      return {
        gateway: provider.slug,
        gatewayName: provider.name,
        category: provider.category,
        tierId: tier.id,
        tierName: tier.name,
        subscriptionUsd: round2(subscriptionUsd),
        domesticProcessingUsd: round2(domesticProcessingUsd),
        intlCardSurchargeUsd: round2(intlCardSurchargeUsd),
        fxConversionUsd: round2(fxConversionUsd),
        platformOrPenaltyFeeUsd: round2(platformOrPenaltyFeeUsd),
        totalMonthlyFeeUsd: round2(totalMonthlyFeeUsd),
        annualFeeUsd: round2(totalMonthlyFeeUsd * 12),
        netPayoutUsd: round2(netPayoutUsd),
        effectiveFeePct: round4(effectiveFeePct),
        notes,
      };
    })
    .sort((a, b) => a.totalMonthlyFeeUsd - b.totalMonthlyFeeUsd);

  const cheapest = rows[0]?.totalMonthlyFeeUsd ?? 0;
  return {
    datasetVersion: DATASET_VERSION,
    input: {
      monthlyGmvUsd: round2(gmv),
      avgOrderValueUsd: round2(aov),
      estimatedMonthlyOrders: orderCount,
      intlSharePct: Number(intlSharePct || 0),
      fxConversionSharePct: Number(fxConversionSharePct || 0),
      annualBilling: Boolean(annualBilling),
      useShopifyThirdPartyGateway: Boolean(useShopifyThirdPartyGateway),
    },
    rankings: rows.map((r, i) => ({
      rank: i + 1,
      ...r,
      monthlyDeltaVsLowestUsd: round2(r.totalMonthlyFeeUsd - cheapest),
      annualDeltaVsLowestUsd: round2((r.totalMonthlyFeeUsd - cheapest) * 12),
    })),
    sourceUrl: "https://checkoutfee.com/compare",
  };
}
