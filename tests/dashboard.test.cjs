const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const html = fs.readFileSync("site/index.html", "utf8");
const script = html.match(/<script>\s*(const CFG=[\s\S]*?)<\/script>/)[1]
  .replace("loadAll();setInterval(loadAll,CFG.refreshMs);", "");

function dashboard(fetch) {
  const elements = new Map();
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      id, textContent: "", innerHTML: "", value: "score",
      classList: { toggle() {} }, addEventListener() {}, querySelectorAll() { return []; }
    });
    return elements.get(id);
  }
  const tabs = ["today", "review", "watchlist"].map(tab => ({
    dataset: { tab }, classList: { toggle() {} }, addEventListener() {}
  }));
  const document = {
    getElementById: element,
    querySelectorAll(selector) { return selector === ".tab" ? tabs : []; },
    querySelector() { return tabs[0]; }
  };
  class DOMParser {
    parseFromString(text) {
      const page = JSON.parse(text);
      const node = textContent => ({ textContent });
      return {
        documentElement: { localName: "ListBucketResult" },
        querySelector() { return null; },
        getElementsByTagName(tag) {
          if (tag === "Contents") return page.keys.map(key => ({
            getElementsByTagName() { return [node(key)]; }
          }));
          if (tag === "IsTruncated") return [node(String(!!page.next))];
          if (tag === "NextContinuationToken") return page.next ? [node(page.next)] : [];
          return [];
        }
      };
    }
  }
  const context = vm.createContext({ document, DOMParser, fetch, URLSearchParams, console });
  vm.runInContext(script, context);
  vm.runInContext('istParts = () => ({year:2026,month:11,day:9,hour:0,minute:16,minutes:16})', context);
  return { context, element, load: () => vm.runInContext("loadAll()", context) };
}

function response(data, status = 200) {
  return { ok: status >= 200 && status < 300, status,
    text: async () => JSON.stringify(data), json: async () => data };
}

test("uses latest report across listing pages and loads review from the same date", async () => {
  const requests = [];
  const app = dashboard(async url => {
    requests.push(url);
    if (url.includes("list-type=2")) {
      return response(url.includes("continuation-token=")
        ? { keys: ["2026/11/06/stock_ai_report.json", "2026/11/06/evaluation.json", "2026/11/10/stock_ai_report.json"] }
        : { keys: ["2026/11/05/stock_ai_report.json", "2026/11/08/evaluation.json"], next: "next page" });
    }
    if (url.includes("stock_ai_report.json")) return response({ stocks: [{ ticker: "ABC", score: 80 }] });
    if (url.includes("evaluation.json")) return response({ results: [{ ticker: "ABC", actual: 1 }] });
    throw new Error(`Unexpected request: ${url}`);
  });
  await app.load();
  assert.match(app.element("dataNoticeTitle").textContent, /6 November 2026/);
  assert.equal(app.element("heroTitle").textContent, "Latest prediction");
  assert.match(app.element("reviewMeta").textContent, /8 November 2026/);
  assert.match(app.element("reviewTitle").textContent, /Latest prediction performance/);
  assert.equal(requests.filter(url => url.includes("continuation-token=")).length, 1);
  assert.ok(requests.filter(url => url.includes("stock_ai_report.json")).every(url => url.includes("/2026/11/06/")));
  assert.ok(requests.some(url => url.includes("/2026/11/08/evaluation.json")));
  assert.ok(!requests.some(url => url.includes("/2026/11/06/evaluation.json")));
});

test("prefers today's report and does not request absent optional files", async () => {
  const requests = [];
  const app = dashboard(async url => {
    requests.push(url);
    return url.includes("list-type=2")
      ? response({ keys: ["2026/11/06/stock_ai_report.json", "2026/11/09/stock_ai_report.json"] })
      : response({ stocks: [{ ticker: "ABC" }] });
  });
  await app.load();
  assert.equal(app.element("heroTitle").textContent, "Today's prediction");
  assert.match(app.element("globalMessage").textContent, /9 November 2026/);
  assert.equal(requests.length, 2);
});

test("handles no reports and rejects invalid or future dates", async () => {
  const app = dashboard(async () => response({ keys: [
    "2026/02/30/stock_ai_report.json", "2026/11/10/stock_ai_report.json"
  ] }));
  await app.load();
  assert.equal(app.element("globalMessage").textContent, "No report found on or before today.");
});

test("shows actual close, predicted direction, and direction result", async () => {
  const app = dashboard(async url => url.includes("list-type=2")
    ? response({ keys: ["2026/11/09/stock_ai_report.json", "2026/11/09/evaluation.json"] })
    : url.includes("evaluation.json")
      ? response({ results: [
          { ticker: "ABC", predicted_direction: "UP", positive_probability_percent: 62.5, expected_move_percent: 1.25, actual_close: 512.5, actual_return_percent: 0.8, direction_correct: true },
          { ticker: "XYZ", predicted_direction: "DOWN", actual_close: 88, expected_move_percent: -1.5, actual_return_percent: "-0.25", direction_correct: false },
          { ticker: "ZERO", expected_move_percent: 0, actual_return_percent: 0 },
          { ticker: "MISSING" }
        ] })
      : response({ stocks: [{ ticker: "ABC" }] }));
  app.context.istParts = () => ({ year: 2026, month: 11, day: 9, hour: 16, minute: 0, second: 0, minutes: 960 });
  await app.load();
  const table = app.element("reviewTable").innerHTML;
  assert.match(table, /<th>Ticker<\/th><th class="num">Actual close<\/th><th class="num">Predicted change<\/th><th class="num">Actual change<\/th><th>Predicted direction<\/th><th class="num">Probability predicted<\/th><th>Direction<\/th>/);
  assert.match(table, /<td>ABC<\/td><td class="num">512\.50<\/td><td class="num">\+1\.25%<\/td><td class="num">\+0\.80%<\/td><td>UP<\/td><td class="num">62\.50%<\/td>/);
  assert.match(table, /<td>XYZ<\/td><td class="num">88\.00<\/td><td class="num">-1\.50%<\/td><td class="num">-0\.25%<\/td>/);
  assert.match(table, /<td>ZERO<\/td><td class="num">—<\/td><td class="num">0\.00%<\/td><td class="num">0\.00%<\/td>/);
  assert.match(table, /<td>MISSING<\/td><td class="num">—<\/td><td class="num">—<\/td><td class="num">—<\/td>/);
  assert.match(table, /Predicted direction/);
  assert.match(table, /Actual close/);
  assert.match(table, /Predicted change/);
  assert.match(table, /Actual change/);
  assert.match(table, /\+1\.25%/);
  assert.match(table, /\+0\.80%/);
  assert.match(table, /UP/);
  assert.match(table, /512\.50/);
  assert.match(table, /Correct/);
  assert.match(table, /Incorrect/);
});

test("keeps today's evaluation hidden until the 4:00 PM close", async () => {
  const requests = [];
  const app = dashboard(async url => {
    requests.push(url);
    if (url.includes("list-type=2")) return response({ keys: [
      "2026/11/08/evaluation.json", "2026/11/09/stock_ai_report.json", "2026/11/09/evaluation.json"
    ] });
    if (url.includes("/2026/11/08/evaluation.json")) return response({ results: [{ ticker: "OLD", predicted_direction: "UP", actual_close: 10, direction_correct: true }] });
    if (url.includes("evaluation.json")) return response({ results: [{ ticker: "NEW", predicted_direction: "DOWN", actual_close: 20, direction_correct: false }] });
    return response({ stocks: [{ ticker: "ABC" }] });
  });
  await app.load();
  assert.ok(requests.some(url => url.includes("/2026/11/08/evaluation.json")));
  assert.ok(!requests.some(url => url.includes("/2026/11/09/evaluation.json")));
  assert.equal(app.element("heroTitle").textContent, "Today's prediction");
  assert.match(app.element("reviewMeta").textContent, /Review date: Sunday, 8 November 2026/);
  assert.match(app.element("reviewTable").innerHTML, /OLD/);
});

test("shows today's evaluation from the 4:00 PM close", async () => {
  const requests = [];
  const app = dashboard(async url => {
    requests.push(url);
    if (url.includes("list-type=2")) return response({ keys: [
      "2026/11/08/evaluation.json", "2026/11/09/stock_ai_report.json", "2026/11/09/evaluation.json"
    ] });
    if (url.includes("/2026/11/09/evaluation.json")) return response({ generated_at: "16:10 IST", results: [{ ticker: "NEW", predicted_direction: "DOWN", actual_close: 20, direction_correct: false }] });
    return response({ stocks: [{ ticker: "ABC" }] });
  });
  app.context.istParts = () => ({ year: 2026, month: 11, day: 9, hour: 16, minute: 0, second: 0, minutes: 960 });
  await app.load();
  assert.ok(requests.some(url => url.includes("/2026/11/09/evaluation.json")));
  assert.ok(!requests.some(url => url.includes("/2026/11/08/evaluation.json")));
  assert.equal(app.element("reviewTitle").textContent, "Today's prediction performance");
  assert.match(app.element("reviewMeta").textContent, /9 November 2026/);
  assert.match(app.element("reviewTable").innerHTML, /NEW/);
});

test("marks failed rows within a partly valid evaluation", async () => {
  const app = dashboard(async url => url.includes("list-type=2")
    ? response({ keys: ["2026/11/09/stock_ai_report.json", "2026/11/09/evaluation.json"] })
    : url.includes("evaluation.json")
      ? response({ stocks_evaluated: 0, direction_accuracy_percent: 0, results: [
          { ticker: "BAJFINANCE.NS", company: "Bajaj Finance Limited", status: "ERROR", error: "Could not get actual close for 2026-11-10" },
          { ticker: "INFY.NS", predicted_direction: "UP", actual_close: 1500, direction_correct: true }
        ] })
      : response({ stocks: [{ ticker: "ABC" }] }));
  app.context.istParts = () => ({ year: 2026, month: 11, day: 9, hour: 16, minute: 0, second: 0, minutes: 960 });
  await app.load();
  const table = app.element("reviewTable").innerHTML;
  assert.match(table, /BAJFINANCE\.NS/);
  assert.match(table, /Error/);
  assert.match(table, /Could not get actual close/);
  assert.match(app.element("reviewKpis").innerHTML, /1 of 2 failed/);
});

test("falls back to the latest evaluation with valid results and shows its date", async () => {
  const requests = [];
  const app = dashboard(async url => {
    requests.push(url);
    if (url.includes("list-type=2")) return response({ keys: [
      "2026/11/09/stock_ai_report.json", "2026/11/05/evaluation.json", "2026/11/06/evaluation.json", "2026/11/09/evaluation.json"
    ] });
    if (url.includes("/2026/11/09/evaluation.json")) return response({ results: [{ ticker: "BAD", status: "ERROR", error: "no close" }] });
    if (url.includes("/2026/11/06/evaluation.json")) return response({ results: [{ ticker: "GOOD", predicted_direction: "UP", actual_close: 10, direction_correct: true }] });
    return response({ stocks: [{ ticker: "ABC" }] });
  });
  app.context.istParts = () => ({ year: 2026, month: 11, day: 9, hour: 16, minute: 0, second: 0, minutes: 960 });
  await app.load();
  assert.match(app.element("reviewTable").innerHTML, /GOOD/);
  assert.doesNotMatch(app.element("reviewTable").innerHTML, /BAD/);
  assert.match(app.element("reviewMeta").textContent, /Review date: Friday, 6 November 2026/);
  assert.match(app.element("reviewMeta").textContent, /9 November 2026 had no valid results/);
  assert.match(app.element("reviewKpis").innerHTML, /Review date/);
  assert.ok(!requests.some(url => url.includes("/2026/11/05/evaluation.json")));
});

test("lets the user pick a past review date", async () => {
  const requests = [];
  const app = dashboard(async url => {
    requests.push(url);
    if (url.includes("list-type=2")) return response({ keys: [
      "2026/11/09/stock_ai_report.json", "2026/11/05/evaluation.json", "2026/11/06/evaluation.json"
    ] });
    if (url.includes("/2026/11/05/evaluation.json")) return response({ results: [{ ticker: "OLDPICK", predicted_direction: "DOWN", actual_close: 7, direction_correct: false }] });
    if (url.includes("/2026/11/06/evaluation.json")) return response({ results: [{ ticker: "LATEST", predicted_direction: "UP", actual_close: 9, direction_correct: true }] });
    return response({ stocks: [{ ticker: "ABC" }] });
  });
  app.context.istParts = () => ({ year: 2026, month: 11, day: 9, hour: 16, minute: 0, second: 0, minutes: 960 });
  await app.load();
  assert.match(app.element("reviewTable").innerHTML, /LATEST/);
  assert.match(app.element("reviewDateSelect").innerHTML, /5 November 2026/);
  assert.match(app.element("reviewDateSelect").innerHTML, /6 November 2026/);
  vm.runInContext('reviewChoice = "2026-11-05"', app.context);
  await app.load();
  assert.match(app.element("reviewTable").innerHTML, /OLDPICK/);
  assert.match(app.element("reviewMeta").textContent, /5 November 2026 \(selected\)/);
  assert.equal(app.element("reviewDateSelect").value, "2026-11-05");
});

test("shows permission errors instead of treating them as missing reports", async () => {
  const app = dashboard(async () => response({}, 403));
  await app.load();
  assert.match(app.element("globalMessage").textContent, /HTTP 403/);
});

const NEXT_DAY = {
  generated_at: "2026-11-09T16:02:11+05:30", session_date: "2026-11-09", preliminary: true,
  outlook_for: "Next NSE session close versus today's close", screening_rule: "Session change <= -1.00% vs previous close",
  stocks_in_universe: 50, stocks_with_session_bar: 50, stocks_eligible: 3, stocks_selected: 3, stocks_with_outlook: 2,
  candidates: [
    { ticker: "TWO.NS", company: "Two Ltd", status: "SUCCESS", drop_rank: 2, close: 210, change_percent: -1.4, will_increase: false, verdict: "DECREASE", probability_positive_percent: 42, confidence: "LOW", reason: "Below SMA20", key_risk: "Sector weakness" },
    { ticker: "ONE.NS", company: "One Ltd", status: "SUCCESS", drop_rank: 1, session_date: "2026-11-09", close: 105.5, change_percent: -3.2, rsi: 28.4, will_increase: true, verdict: "INCREASE", probability_positive_percent: 64, confidence: "HIGH", expected_next_day_move_percent: 0.9, expected_range_low_percent: -0.8, expected_range_high_percent: 2.1, historical_bias: "INCREASE", reason: "Oversold <b>bounce</b>", key_risk: "Weak market" },
    { ticker: "BAD.NS", company: "Bad Ltd", status: "FAILED", drop_rank: 3, change_percent: -1.1, error: "Bedrock timeout" }
  ]
};

test("shows the next trading day outlook ranked by drop", async () => {
  const app = dashboard(async url => url.includes("list-type=2")
    ? response({ keys: ["2026/11/09/stock_ai_report.json", "2026/11/06/next_trading_day_report.json", "2026/11/09/next_trading_day_report.json"] })
    : url.includes("next_trading_day_report.json")
      ? (assert.match(url, /\/2026\/11\/09\//), response(NEXT_DAY))
      : response({ stocks: [{ ticker: "ABC" }] }));
  await app.load();
  const cards = app.element("nextDayCards").innerHTML;
  assert.ok(cards.indexOf("ONE.NS") < cards.indexOf("TWO.NS") && cards.indexOf("TWO.NS") < cards.indexOf("BAD.NS"));
  assert.match(cards, /Increase/);
  assert.match(cards, /Decrease/);
  assert.match(cards, /Failed/);
  assert.match(cards, /-3\.20%/);
  const kpis = app.element("nextDayKpis").innerHTML;
  assert.match(kpis, /50 of 50/);
  assert.match(kpis, /2 of 3/);
  assert.match(kpis, /1 of 2/);
  assert.match(kpis, /53\.00%/);
  const detail = app.element("nextDayDetail").innerHTML;
  assert.match(detail, /One Ltd/);
  assert.match(detail, /\+0\.90%/);
  assert.match(detail, /-0\.80% to \+2\.10%/);
  assert.match(detail, /Oversold &lt;b&gt;bounce&lt;\/b&gt;/);
  assert.match(app.element("nextDayMeta").textContent, /9 November,? 2026/);
  assert.doesNotMatch(app.element("nextDayNote").textContent, /Latest available outlook/);
  assert.match(app.element("nextDayNote").textContent, /Preliminary/);
});

test("labels an older next trading day outlook and shows an empty screen", async () => {
  const app = dashboard(async url => url.includes("list-type=2")
    ? response({ keys: ["2026/11/09/stock_ai_report.json", "2026/11/06/next_trading_day_report.json"] })
    : url.includes("next_trading_day_report.json")
      ? response({ ...NEXT_DAY, session_date: "2026-11-06", candidates: [], message: "Session scan completed; no names met the loss threshold." })
      : response({ stocks: [{ ticker: "ABC" }] }));
  await app.load();
  assert.match(app.element("nextDayNote").textContent, /Latest available outlook, from Friday,? 6 November,? 2026/);
  assert.match(app.element("nextDayCards").innerHTML, /no names met the loss threshold/);
});

test("keeps the dashboard working when the next trading day report is blocked", async () => {
  const app = dashboard(async url => url.includes("list-type=2")
    ? response({ keys: ["2026/11/09/stock_ai_report.json", "2026/11/09/next_trading_day_report.json"] })
    : url.includes("next_trading_day_report.json")
      ? response({}, 403)
      : response({ stocks: [{ ticker: "ABC" }] }));
  await app.load();
  assert.match(app.element("nextDayCards").innerHTML, /HTTP 403/);
  assert.match(app.element("nextDayCards").innerHTML, /next_trading_day_report\.json/);
  assert.match(app.element("predictionCards").innerHTML, /ABC/);
  assert.match(app.element("globalMessage").textContent, /Prediction loaded/);
});

test("explains when no next trading day outlook exists yet", async () => {
  const app = dashboard(async url => url.includes("list-type=2")
    ? response({ keys: ["2026/11/09/stock_ai_report.json"] })
    : response({ stocks: [{ ticker: "ABC" }] }));
  await app.load();
  assert.match(app.element("nextDayCards").innerHTML, /4:00 PM IST on weekdays/);
});
