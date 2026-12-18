import {
  calculatePaymentFee,
  compareGatewaysMonthly,
  listPaymentGateways,
  reverseInvoicePrice,
} from "./engine.js";

export const MCP_TOOLS = [
  {
    name: "calculate_payment_fee",
    description:
      "Calculate exact payment gateway fee and net payout (forward) or gross amount to charge for a target net payout (reverse) for Stripe, PayPal, Square, Shopify Payments, Adyen, and other ecommerce checkout stacks.",
    inputSchema: {
      type: "object",
      properties: {
        gateway: {
          type: "string",
          description: "Gateway slug: stripe, paypal, square, shopify, adyen, clover, etsy, bigcommerce, squarespace, webflow, framer.",
          default: "stripe",
        },
        tierId: {
          type: "string",
          description: "Optional tier ID (e.g. 'standard-online', 'ach-direct-debit', 'paypal-checkout', 'advanced-cards', 'basic', 'grow', 'advanced', 'interchange-plus-us').",
        },
        amountUsd: {
          type: "number",
          description: "Gross charge in USD (mode='receive') or target net payout in USD (mode='request_to_net').",
        },
        mode: {
          type: "string",
          enum: ["receive", "request_to_net"],
          default: "receive",
          description: "'receive' computes net payout from gross charge; 'request_to_net' reverse-calculates gross invoice amount to net amountUsd.",
        },
        channel: {
          type: "string",
          enum: ["online", "pos"],
          default: "online",
          description: "Card-not-present online checkout or in-person POS terminal.",
        },
        isInternational: {
          type: "boolean",
          default: false,
          description: "Whether the buyer pays with an international card.",
        },
        hasCurrencyConversion: {
          type: "boolean",
          default: false,
          description: "Whether currency conversion (FX spread) applies.",
        },
        useShopifyThirdPartyGateway: {
          type: "boolean",
          default: false,
          description: "For Shopify, add the third-party payment gateway penalty (2% Basic / 1% Grow / 0.6% Advanced).",
        },
      },
      required: ["amountUsd"],
    },
  },
  {
    name: "reverse_invoice_price",
    description:
      "Reverse-calculate the exact gross invoice price needed to receive a target net USD payout after gateway percentage, fixed fee, international surcharge, and FX spread across multiple gateways.",
    inputSchema: {
      type: "object",
      properties: {
        targetNetUsd: {
          type: "number",
          description: "Desired net payout in USD after all payment processing fees.",
        },
        gateways: {
          type: "array",
          items: { type: "string" },
          description: "List of gateway slugs to compare (default: stripe, paypal, square, shopify, adyen).",
        },
        channel: {
          type: "string",
          enum: ["online", "pos"],
          default: "online",
        },
        isInternational: { type: "boolean", default: false },
        hasCurrencyConversion: { type: "boolean", default: false },
      },
      required: ["targetNetUsd"],
    },
  },
  {
    name: "compare_gateways_monthly",
    description:
      "Compare monthly and annual payment processing TCO, net payout, effective fee %, and hidden cross-border/FX/penalty costs across Stripe, PayPal, Square, Shopify Payments, Adyen, or all indexed checkout platforms.",
    inputSchema: {
      type: "object",
      properties: {
        monthlyGmvUsd: {
          type: "number",
          default: 25000,
          description: "Monthly gross merchandise value (GMV) in USD.",
        },
        avgOrderValueUsd: {
          type: "number",
          default: 75,
          description: "Average order value (AOV) in USD.",
        },
        intlSharePct: {
          type: "number",
          default: 15,
          description: "Percentage (0-100) of GMV paid with international cards.",
        },
        fxConversionSharePct: {
          type: "number",
          default: 50,
          description: "Percentage (0-100) of international GMV requiring currency conversion.",
        },
        channel: {
          type: "string",
          enum: ["online", "pos"],
          default: "online",
          description: "Compare online card-not-present rates ('online') or in-person terminal rates ('pos').",
        },
        annualBilling: {
          type: "boolean",
          default: true,
          description: "Use annual-billed SaaS subscription rates where applicable.",
        },
        useShopifyThirdPartyGateway: {
          type: "boolean",
          default: false,
          description: "Include Shopify third-party payment gateway penalty.",
        },
        gateways: {
          type: "array",
          items: { type: "string" },
          description: "Gateways to compare (default: stripe, paypal, square, shopify, adyen; pass ['all'] for all checkout platforms).",
        },
      },
    },
  },
  {
    name: "list_payment_gateways",
    description:
      "List all supported payment gateways, POS systems, and ecommerce platforms with their verified tiers, card rates, international surcharges, and FX spreads from CheckoutFee.com.",
    inputSchema: {
      type: "object",
      properties: {
        category: {
          type: "string",
          enum: ["all", "payment_processor", "pos_system", "ecommerce_platform", "marketplace"],
          default: "all",
        },
      },
    },
  },
];

export function dispatchToolCall(name, args = {}) {
  switch (name) {
    case "calculate_payment_fee":
      return calculatePaymentFee(args);
    case "reverse_invoice_price":
      return reverseInvoicePrice(args);
    case "compare_gateways_monthly":
      return compareGatewaysMonthly(args);
    case "list_payment_gateways":
      return listPaymentGateways(args.category);
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}
