import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  calculatePaymentFee,
  compareGatewaysMonthly,
  listPaymentGateways,
  reverseInvoicePrice,
} from "../src/index.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CLI = join(__dirname, "..", "bin", "cli.js");

test("Stripe standard online fee and reverse pricing round-trip", () => {
  const fwd = calculatePaymentFee({ gateway: "stripe", amountUsd: 100 });
  assert.equal(fwd.totalFeeUsd, 3.2);
  assert.equal(fwd.netPayoutUsd, 96.8);
  assert.equal(fwd.sourceUrl, "https://checkoutfee.com/calculators");

  // Reverse: ask what to charge to net $100 on Stripe (2.9% + $0.30)
  const rev = calculatePaymentFee({
    gateway: "stripe",
    amountUsd: 100,
    mode: "request_to_net",
  });
  assert.equal(rev.netPayoutUsd, 100);
  // (100 + 0.30) / (1 - 0.029) = 103.29557 -> $103.30
  assert.equal(rev.grossChargeUsd, 103.3);

  // Verify forward check on the reverse-calculated gross charge
  const check = calculatePaymentFee({ gateway: "stripe", amountUsd: rev.grossChargeUsd });
  assert.ok(Math.abs(check.netPayoutUsd - 100) <= 0.01);
});

test("Stripe ACH caps fee at $5.00 in both forward and reverse modes", () => {
  const fwd = calculatePaymentFee({
    gateway: "stripe",
    tierId: "ach-direct-debit",
    amountUsd: 2000,
  });
  assert.equal(fwd.totalFeeUsd, 5);
  assert.equal(fwd.netPayoutUsd, 1995);

  const rev = calculatePaymentFee({
    gateway: "stripe",
    tierId: "ach-direct-debit",
    amountUsd: 2000,
    mode: "request_to_net",
  });
  assert.equal(rev.grossChargeUsd, 2005);
  assert.equal(rev.totalFeeUsd, 5);
});

test("PayPal international + FX spread stacks 3.49% + 1.50% + 3.50% + $0.49", () => {
  const res = calculatePaymentFee({
    gateway: "paypal",
    amountUsd: 200,
    isInternational: true,
    hasCurrencyConversion: true,
  });
  // 200 * (0.0349 + 0.015 + 0.035) + 0.49 = 16.98 + 0.49 = 17.47
  assert.equal(res.totalFeeUsd, 17.47);
  assert.equal(res.netPayoutUsd, 182.53);
});

test("Reverse invoice pricing ranks gateways from lowest gross charge to highest", () => {
  const res = reverseInvoicePrice({ targetNetUsd: 500 });
  assert.equal(res.results.length, 5);
  assert.equal(res.lowestGrossGateway, res.results[0].gateway);
  for (let i = 1; i < res.results.length; i++) {
    assert.ok(res.results[i].grossChargeUsd >= res.results[i - 1].grossChargeUsd);
  }
});

test("Monthly comparison includes Adyen, Stripe, PayPal, Square, Shopify and respects 3rd-party penalty", () => {
  const base = compareGatewaysMonthly({
    monthlyGmvUsd: 50000,
    avgOrderValueUsd: 100,
    intlSharePct: 20,
    fxConversionSharePct: 50,
  });
  assert.equal(base.rankings.length, 5);
  const shopifyBase = base.rankings.find((r) => r.gateway === "shopify");
  const withPenalty = compareGatewaysMonthly({
    monthlyGmvUsd: 50000,
    avgOrderValueUsd: 100,
    intlSharePct: 20,
    fxConversionSharePct: 50,
    useShopifyThirdPartyGateway: true,
  });
  const shopifyPenalty = withPenalty.rankings.find((r) => r.gateway === "shopify");
  assert.ok(shopifyPenalty.totalMonthlyFeeUsd > shopifyBase.totalMonthlyFeeUsd);
  assert.ok(shopifyPenalty.platformOrPenaltyFeeUsd > 0);
});

test("listPaymentGateways returns verified providers including adyen", () => {
  const list = listPaymentGateways("payment_processor");
  const slugs = list.providers.map((p) => p.slug);
  assert.ok(slugs.includes("stripe"));
  assert.ok(slugs.includes("paypal"));
  assert.ok(slugs.includes("adyen"));
});

test("CLI --json output works for calc, reverse, compare, and providers", () => {
  const out = execFileSync(process.execPath, [CLI, "calc", "--gateway", "stripe", "--amount", "250", "--json"], {
    encoding: "utf8",
  });
  const parsed = JSON.parse(out);
  assert.equal(parsed.gateway, "stripe");
  assert.equal(parsed.grossChargeUsd, 250);
  assert.equal(parsed.totalFeeUsd, 7.55);

  const cmpOut = execFileSync(process.execPath, [CLI, "compare", "--gmv", "30000", "--aov", "60", "--json"], {
    encoding: "utf8",
  });
  const cmp = JSON.parse(cmpOut);
  assert.equal(cmp.rankings.length, 5);
});

test("Stdio MCP server handles initialize, tools/list, and tools/call end-to-end", async () => {
  const child = spawn(process.execPath, [CLI, "mcp"], { stdio: ["pipe", "pipe", "pipe"] });
  const responses = [];
  let buf = "";

  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    buf += chunk;
    let idx;
    while ((idx = buf.indexOf("\n")) !== -1) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (line) responses.push(JSON.parse(line));
    }
  });

  const send = (obj) => child.stdin.write(`${JSON.stringify(obj)}\n`);
  send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", clientInfo: { name: "test", version: "1.0" }, capabilities: {} } });
  send({ jsonrpc: "2.0", method: "notifications/initialized" });
  send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  send({
    jsonrpc: "2.0",
    id: 3,
    method: "tools/call",
    params: {
      name: "reverse_invoice_price",
      arguments: { targetNetUsd: 1000, gateways: ["stripe", "paypal", "adyen"] },
    },
  });
  child.stdin.end();

  await new Promise((resolve) => child.on("close", resolve));
  assert.equal(responses.length, 3);
  assert.equal(responses[0].result.serverInfo.name, "checkoutfee-mcp");
  assert.equal(responses[1].result.tools.length, 4);
  const callData = JSON.parse(responses[2].result.content[0].text);
  assert.equal(callData.targetNetUsd, 1000);
  assert.equal(callData.results.length, 3);
  assert.equal(callData.sourceUrl, "https://checkoutfee.com/calculators");
});
