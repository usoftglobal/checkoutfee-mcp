# `checkoutfee-mcp`

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node >= 20](https://img.shields.io/badge/node-%3E%3D20-brightgreen.svg)](https://nodejs.org)

Open-source, zero-dependency **CLI & Model Context Protocol (MCP) Server** for **[CheckoutFee.com](https://checkoutfee.com/)** — calculate exact payment gateway fees, reverse invoice pricing (target net payout -> gross charge), cross-border international card surcharges, FX spreads, and monthly checkout TCO across **Stripe, PayPal, Square, Shopify Payments, Adyen**, and more.

> **Interactive Web Calculators & Live Rate Cards:**
> - Main Fee Comparator: [https://checkoutfee.com/](https://checkoutfee.com/)
> - Single-Transaction & Reverse Fee Calculators: [https://checkoutfee.com/calculators](https://checkoutfee.com/calculators)
> - Full Provider Fee Matrix: [https://checkoutfee.com/providers](https://checkoutfee.com/providers)
> - Head-to-Head Gateway Comparisons: [https://checkoutfee.com/compare](https://checkoutfee.com/compare)

## Features

- **Zero runtime dependencies** — instant `npx` startup (<100ms) on Node.js 20+.
- **Dual-mode CLI + stdio MCP Server** — works directly in Claude Desktop, Cursor, VS Code, Windsurf, Cline, or in terminal scripts with `--json`.
- **Forward & Reverse Pricing Math** — exact `(TargetNet + FixedFee) / (1 - TotalRatePct)` gross-up formulas including Stripe ACH `$5` cap, international card surcharges (`+1.0%–1.5%`), FX conversion spreads (`+1.0%–3.5%`), and Shopify 3rd-party gateway penalties (`+0.6%–2.0%`).
- **13 Verified Checkout Providers** — Stripe, PayPal, Square, Shopify Payments, Adyen (Interchange++ US benchmark), Clover, BigCommerce, Squarespace, Webflow, Framer, Etsy, Wise Business, and ShipStation.

## MCP Server Setup

### Claude Desktop (`claude_desktop_config.json`)

```json
{
  "mcpServers": {
    "checkoutfee": {
      "command": "npx",
      "args": ["-y", "checkoutfee-mcp"]
    }
  }
}
```

### Cursor (`.cursor/mcp.json`) / VS Code (`.vscode/mcp.json`)

```json
{
  "mcpServers": {
    "checkoutfee": {
      "command": "npx",
      "args": ["-y", "checkoutfee-mcp"]
    }
  }
}
```

## MCP Tools

| Tool | Description | Web Reference |
| :--- | :--- | :--- |
| `calculate_payment_fee` | Forward (`receive`) or reverse (`request_to_net`) fee & net payout calculation for any gateway/tier, including online vs. POS, international cards, FX conversion, and Shopify 3rd-party penalties. | [checkoutfee.com/calculators](https://checkoutfee.com/calculators) |
| `reverse_invoice_price` | Given a target net USD payout, compute and rank the exact gross invoice price required across Stripe, PayPal, Square, Shopify Payments, and Adyen. | [checkoutfee.com/calculators](https://checkoutfee.com/calculators) |
| `compare_gateways_monthly` | Compare monthly and annual total payment processing cost, effective take rate %, and net payout across gateways for a given monthly GMV, AOV, and international/FX mix. | [checkoutfee.com/compare](https://checkoutfee.com/compare) |
| `list_payment_gateways` | List all 13 indexed payment gateways, POS systems, and ecommerce platforms with published rate cards and cross-border spreads. | [checkoutfee.com/providers](https://checkoutfee.com/providers) |

## CLI Usage & Real Output

### 1. Reverse Invoice Pricing (How much to charge to net $500)

```bash
npx -y checkoutfee-mcp reverse --amount 500
```

```text
Reverse Invoice Pricing to Net $500.00 (online)
Gateway  Charge Gross  Total Fee  Effective %  Rate
-------  ------------  ---------  -----------  -------------
Adyen    $512.53       $12.53     2.44%        2.40% + $0.23
Stripe   $515.24       $15.24     2.96%        2.90% + $0.30
Shopify  $515.24       $15.24     2.96%        2.90% + $0.30
Square   $517.37       $17.37     3.36%        3.30% + $0.30
PayPal   $518.59       $18.59     3.58%        3.49% + $0.49

Source: https://checkoutfee.com/calculators
```

### 2. Monthly Gateway TCO Comparison ($50,000 GMV, $80 AOV, 20% International)

```bash
npx -y checkoutfee-mcp compare --gmv 50000 --aov 80 --intl-share 20
```

```text
Monthly Payment TCO Comparison — GMV $50,000 (625 orders @ $80 AOV, 20% intl)
#  Gateway  Tier                 Monthly Fee  Eff %  Net Payout  vs Lowest/yr
-  -------  -------------------  -----------  -----  ----------  ------------
1  Adyen    interchange-plus-us  $1493.75     2.99%  $48506.25   Lowest
2  Shopify  grow                 $1791.50     3.58%  $48208.50   +$3573/yr
3  Stripe   standard-online      $1837.50     3.67%  $48162.50   +$4125/yr
4  Square   free                 $1987.50     3.98%  $48012.50   +$5925/yr
5  PayPal   paypal-checkout      $2376.25     4.75%  $47623.75   +$10590/yr

Source: https://checkoutfee.com/compare
```

### 3. Machine-Readable JSON Output

```bash
npx -y checkoutfee-mcp calc --gateway paypal --amount 200 --intl --fx --json
```

## Programmatic JavaScript API

```js
import { calculatePaymentFee, reverseInvoicePrice, compareGatewaysMonthly } from "checkoutfee-mcp";

const net = calculatePaymentFee({ gateway: "stripe", amountUsd: 100 });
const invoice = reverseInvoicePrice({ targetNetUsd: 500, gateways: ["stripe", "paypal", "adyen"] });
```

## Development & Testing

```bash
npm test
```

## License

MIT — see [LICENSE](./LICENSE). Maintained by [CheckoutFee.com](https://checkoutfee.com/).
