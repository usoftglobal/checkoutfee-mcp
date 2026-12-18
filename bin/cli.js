#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  calculatePaymentFee,
  compareGatewaysMonthly,
  listPaymentGateways,
  reverseInvoicePrice,
} from "../src/engine.js";
import { startStdioMcpServer } from "../src/mcp-server.js";
import { MCP_TOOLS, dispatchToolCall } from "../src/tools.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(join(__dirname, "..", "package.json"), "utf8"));

function parseFlags(argv) {
  const flags = {};
  const positionals = [];
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith("--")) {
      const eq = token.indexOf("=");
      if (eq !== -1) {
        flags[token.slice(2, eq)] = token.slice(eq + 1);
      } else {
        const key = token.slice(2);
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith("--")) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else {
      positionals.push(token);
    }
  }
  return { flags, positionals };
}

function asBool(v) {
  if (v === true) return true;
  if (typeof v === "string") return ["1", "true", "yes"].includes(v.toLowerCase());
  return false;
}

function formatTable(headers, rows) {
  const widths = headers.map((h, i) =>
    Math.max(h.length, ...rows.map((r) => String(r[i] ?? "").length))
  );
  const line = (cols) => cols.map((c, i) => String(c ?? "").padEnd(widths[i])).join("  ");
  return [line(headers), widths.map((w) => "-".repeat(w)).join("  "), ...rows.map(line)].join("\n");
}

function printHelp() {
  console.log(`${pkg.name} v${pkg.version} — Payment Gateway Fee Calculator CLI & MCP Server
Backed by https://checkoutfee.com/

Usage:
  checkoutfee-mcp                         Start stdio MCP server (default)
  checkoutfee-mcp mcp                     Start stdio MCP server
  checkoutfee-mcp calc [options]          Calculate single-transaction fee & net payout
  checkoutfee-mcp reverse [options]       Reverse-calculate gross invoice to net target USD
  checkoutfee-mcp compare [options]       Compare monthly checkout TCO across gateways
  checkoutfee-mcp providers [options]     List supported gateways and published rate cards

Options:
  --gateway <slug>       Gateway slug (stripe, paypal, square, shopify, adyen, ...)
  --gateways <csv>       Comma-separated gateways or "all"
  --tier <id>            Optional tier id (e.g. ach-direct-debit, advanced-cards, grow)
  --amount <usd>         Transaction amount (for calc) or target net USD (for reverse)
  --reverse              Reverse-calculate gross charge for target net amount (in calc)
  --channel <type>       online (default) | pos
  --intl                 Apply international card surcharge
  --fx                   Apply currency conversion spread
  --gmv <usd>            Monthly GMV in USD (default: 25000, for compare)
  --aov <usd>            Average order value in USD (default: 75, for compare)
  --intl-share <pct>     International GMV share 0-100 (default: 15)
  --fx-share <pct>       Share of intl GMV requiring FX 0-100 (default: 50)
  --third-party-penalty  Include Shopify 3rd-party gateway penalty
  --json                 Output machine-readable JSON
  --help, -h             Show this help message
  --version, -v          Show version
`);
}

function main() {
  const args = process.argv.slice(2);
  if (args.length === 0 || args[0] === "mcp" || args[0] === "serve" || args[0] === "--mcp") {
    startStdioMcpServer({
      name: pkg.name,
      version: pkg.version,
      tools: MCP_TOOLS,
      callTool: dispatchToolCall,
    });
    return;
  }

  if (args.includes("--help") || args.includes("-h") || args[0] === "help") {
    printHelp();
    return;
  }

  if (args.includes("--version") || args.includes("-v")) {
    console.log(pkg.version);
    return;
  }

  const cmd = args[0];
  const { flags, positionals } = parseFlags(args.slice(1));
  const wantJson = asBool(flags.json);

  try {
    if (cmd === "calc") {
      const amount = Number(flags.amount ?? positionals[0]);
      const result = calculatePaymentFee({
        gateway: flags.gateway || "stripe",
        tierId: typeof flags.tier === "string" ? flags.tier : undefined,
        amountUsd: amount,
        mode: asBool(flags.reverse) ? "request_to_net" : "receive",
        channel: typeof flags.channel === "string" ? flags.channel : "online",
        isInternational: asBool(flags.intl),
        hasCurrencyConversion: asBool(flags.fx),
        useShopifyThirdPartyGateway: asBool(flags["third-party-penalty"]),
      });
      if (wantJson) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        console.log(`${result.gatewayName} — ${result.tierName} (${result.mode})`);
        console.log(`  Gross Charge:      $${result.grossChargeUsd.toFixed(2)}`);
        console.log(`  Total Fee:         $${result.totalFeeUsd.toFixed(2)} (${result.effectiveFeePct.toFixed(2)}%)`);
        console.log(`    Base Processing: $${result.baseFeeUsd.toFixed(2)} (${result.rateSummary ?? "ACH"})`);
        if (result.intlSurchargeUsd > 0) console.log(`    Intl Surcharge:  $${result.intlSurchargeUsd.toFixed(2)}`);
        if (result.fxConversionUsd > 0) console.log(`    FX Spread:       $${result.fxConversionUsd.toFixed(2)}`);
        if (result.thirdPartyPenaltyUsd > 0) console.log(`    3rd-Party Fee:   $${result.thirdPartyPenaltyUsd.toFixed(2)}`);
        console.log(`  Net Payout:        $${result.netPayoutUsd.toFixed(2)}`);
        console.log(`  Reference:         ${result.sourceUrl}`);
      }
      return;
    }

    if (cmd === "reverse") {
      const target = Number(flags.amount ?? flags.target ?? positionals[0]);
      const gateways = typeof flags.gateways === "string"
        ? flags.gateways.split(",").map((s) => s.trim()).filter(Boolean)
        : flags.gateway
          ? [String(flags.gateway)]
          : ["stripe", "paypal", "square", "shopify", "adyen"];
      const result = reverseInvoicePrice({
        targetNetUsd: target,
        gateways,
        channel: typeof flags.channel === "string" ? flags.channel : "online",
        isInternational: asBool(flags.intl),
        hasCurrencyConversion: asBool(flags.fx),
      });
      if (wantJson) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        console.log(`Reverse Invoice Pricing to Net $${result.targetNetUsd.toFixed(2)} (${result.channel})`);
        console.log(
          formatTable(
            ["Gateway", "Charge Gross", "Total Fee", "Effective %", "Rate"],
            result.results.map((r) => [
              r.gatewayName,
              `$${r.grossChargeUsd.toFixed(2)}`,
              `$${r.totalFeeUsd.toFixed(2)}`,
              `${r.effectiveFeePct.toFixed(2)}%`,
              r.rateSummary,
            ])
          )
        );
        console.log(`\nSource: ${result.sourceUrl}`);
      }
      return;
    }

    if (cmd === "compare") {
      const gateways = typeof flags.gateways === "string"
        ? flags.gateways.split(",").map((s) => s.trim()).filter(Boolean)
        : ["stripe", "paypal", "square", "shopify", "adyen"];
      const result = compareGatewaysMonthly({
        monthlyGmvUsd: flags.gmv !== undefined ? Number(flags.gmv) : 25000,
        avgOrderValueUsd: flags.aov !== undefined ? Number(flags.aov) : 75,
        intlSharePct: flags["intl-share"] !== undefined ? Number(flags["intl-share"]) : 15,
        fxConversionSharePct: flags["fx-share"] !== undefined ? Number(flags["fx-share"]) : 50,
        channel: typeof flags.channel === "string" ? flags.channel : "online",
        annualBilling: flags["monthly-billing"] ? false : true,
        useShopifyThirdPartyGateway: asBool(flags["third-party-penalty"]),
        gateways,
      });
      if (wantJson) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        console.log(
          `Monthly Payment TCO Comparison — GMV $${result.input.monthlyGmvUsd.toLocaleString("en-US")} (${result.input.estimatedMonthlyOrders} orders @ $${result.input.avgOrderValueUsd} AOV, ${result.input.intlSharePct}% intl)`
        );
        console.log(
          formatTable(
            ["#", "Gateway", "Tier", "Monthly Fee", "Eff %", "Net Payout", "vs Lowest/yr"],
            result.rankings.map((r) => [
              r.rank,
              r.gatewayName,
              r.tierId,
              `$${r.totalMonthlyFeeUsd.toFixed(2)}`,
              `${r.effectiveFeePct.toFixed(2)}%`,
              `$${r.netPayoutUsd.toFixed(2)}`,
              r.annualDeltaVsLowestUsd === 0 ? "Lowest" : `+$${r.annualDeltaVsLowestUsd.toFixed(0)}/yr`,
            ])
          )
        );
        console.log(`\nSource: ${result.sourceUrl}`);
      }
      return;
    }

    if (cmd === "providers") {
      const result = listPaymentGateways(typeof flags.category === "string" ? flags.category : "all");
      if (wantJson) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        console.log(`Supported Payment Gateways (${result.count}) — Dataset ${result.datasetVersion}`);
        console.log(
          formatTable(
            ["Slug", "Provider", "Category", "Default Online Rate", "Intl", "FX"],
            result.providers.map((p) => {
              const t = p.tiers.find((x) => x.id === p.defaultTierId) || p.tiers[0];
              return [
                p.slug,
                p.name,
                p.category,
                `${t.onlineCardPct.toFixed(2)}% + $${t.onlineCardFixedUsd.toFixed(2)}`,
                `${t.intlCardSurchargePct.toFixed(2)}%`,
                `${t.fxConversionPct.toFixed(2)}%`,
              ];
            })
          )
        );
        console.log(`\nFull matrix: ${result.sourceUrl}`);
      }
      return;
    }

    console.error(`Unknown command: ${cmd}. Run "checkoutfee-mcp --help" for usage.`);
    process.exit(1);
  } catch (err) {
    console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}

main();
