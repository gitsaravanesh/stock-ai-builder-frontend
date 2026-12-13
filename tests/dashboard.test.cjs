const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const html = fs.readFileSync("site/index.html", "utf8");
const script = html.match(/<script>\s*(const CFG=[\s\S]*?)<\/script>/)[1]
  .replace("loadAll();setInterval(loadAll,CFG.refreshMs);", "");

// Date strings differ slightly between ICU builds ("6 November 2026" vs "6 November, 2026").
const day = (d, month = "November") => new RegExp(`${d} ${month},? 2026`);

function dashboard(fetch) {
  const elements = new Map();
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      id, textContent: "", innerHTML: "", value: "auto", hiddenState: true,
      classList: { toggle(cls, on) { if (cls === "hidden") elements.get(id).hiddenState = !!on; } },
      addEventListener() {}, setAttribute() {}, querySelectorAll() { return []; }
    });
    return elements.get(id);
  }
  const tabs = ["today", "results", "next"].map(tab => ({
    dataset: { tab }, classList: { toggle() {} }, addEventListener() {}, setAttribute() {}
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
  // Monday 9 November 2026, 00:16 IST (before the close).
  vm.runInContext("istParts = () => ({year:2026,month:11,day:9,hour:0,minute:16,minutes:16})", context);
  return {
    context, element,
    text: id => element(id).textContent,
    html: id => element(id).innerHTML,
    shown: id => !element(id).hiddenState,
    afterClose() { context.istParts = () => ({ year: 2026, month: 11, day: 9, hour: 16, minute: 0, second: 0, minutes: 960 }); },
    load: () => vm.runInContext("loadAll()", context)
  };
}

function response(data, status = 200) {
  return { ok: status >= 200 && status < 300, status,
    text: async () => JSON.stringify(data), json: async () => data };
}

const REPORT = { generated_at: "2026-11-09T07:30:54+05:30", ranked_candidates: [
  { ticker: "ABC.NS", company: "Abc Industries Limited", next_day_probability_positive_percent: 62, expected_next_day_move_percent: 1, expected_range_low_percent: -1, expected_range_high_percent: 2, risk_score: 70, reasoning: "Fell on <b>sector</b> news", bullish_factors: ["Cheap"], bearish_factors: ["Debt"], key_risk: "Weak market" },
  { ticker: "XYZ.NS", company: "Xyz Ltd", next_day_probability_positive_percent: 50 }
] };
const DATASET = [
  { ticker: "ABC.NS", market_snapshot: { change_percent: -1.2, current_close: 200 } },
  { ticker: "XYZ.NS", market_snapshot: { change_percent: -3.5, current_close: 50 } }
];

test("uses latest report across listing pages and loads results from their own date", async () => {
  const requests = [];
  const app = dashboard(async url => {
    requests.push(url);
    if (url.includes("list-type=2")) {
      return response(url.includes("continuation-token=")
        ? { keys: ["2026/11/06/stock_ai_report.json", "2026/11/05/evaluation.json", "2026/11/10/stock_ai_report.json"] }
        : { keys: ["2026/11/05/stock_ai_report.json", "2026/11/08/evaluation.json"], next: "next page" });
    }
    if (url.includes("stock_ai_report.json")) return response(REPORT);
    if (url.includes("evaluation.json")) return response({ results: [{ ticker: "ABC.NS", direction_correct: true, actual_return_percent: 1 }] });
    throw new Error(`Unexpected request: ${url}`);
  });
  await app.load();
  assert.ok(app.shown("todayNotice"));
  assert.match(app.text("todayNotice"), day(6));
  assert.match(app.text("todayEyebrow"), /Latest guesses/);
  assert.match(app.text("resultsLede"), day(8));
  assert.equal(requests.filter(url => url.includes("continuation-token=")).length, 1);
  assert.ok(requests.filter(url => url.includes("stock_ai_report.json")).every(url => url.includes("/2026/11/06/")));
  assert.ok(requests.some(url => url.includes("/2026/11/08/evaluation.json")));
  assert.ok(!requests.some(url => url.includes("/2026/11/05/evaluation.json")));
});

test("prefers today's report and does not request absent optional files", async () => {
  const requests = [];
  const app = dashboard(async url => {
    requests.push(url);
    return url.includes("list-type=2")
      ? response({ keys: ["2026/11/06/stock_ai_report.json", "2026/11/09/stock_ai_report.json"] })
      : response(REPORT);
  });
  await app.load();
  assert.match(app.text("todayEyebrow"), /^Today's guesses · made 7:30 AM$/);
  assert.ok(!app.shown("todayNotice"));
  assert.match(app.text("todayLede"), /today's close/);
  assert.equal(requests.length, 2);
});

test("shows morning guesses in plain words with prices, sorted by biggest drop", async () => {
  const app = dashboard(async url => url.includes("list-type=2")
    ? response({ keys: ["2026/11/09/stock_ai_report.json", "2026/11/09/stock_analysis_dataset.json"] })
    : url.includes("stock_analysis_dataset.json") ? response(DATASET) : response(REPORT));
  await app.load();
  const list = app.html("todayList");
  assert.ok(list.indexOf("Xyz") < list.indexOf("Abc Industries"), "biggest drop first");
  assert.doesNotMatch(list, /Limited|Ltd/);
  assert.match(list, /ABC</);
  assert.match(list, /Leaning up/);
  assert.match(list, /Too close to call/);
  assert.match(list, /▼ Last Trading Session Fell 3\.50%/);
  assert.match(list, /62%/);
  assert.match(list, /Last close <b>₹200\.00<\/b>.*best guess <b>₹202\.00<\/b>/);
  assert.match(list, /between ₹198\.00 and ₹204\.00/);
  assert.match(list, /Fell on &lt;b&gt;sector&lt;\/b&gt; news/);
  assert.match(list, /Could help.*Cheap/);
  assert.match(list, /Could hurt.*Debt/);
  assert.match(list, /Overall risk: <b>High<\/b>/);
  assert.match(app.html("todayTally"), /1 leaning up.*1 too close to call/);
  assert.doesNotMatch(app.html("todayTally"), /leaning down/);
  assert.match(app.text("todayLede"), /^2 big companies fell/);
});

test("maps probabilities to plain words", () => {
  const app = dashboard(async () => response({ keys: [] }));
  const label = p => vm.runInContext(`lean(${JSON.stringify(p)}).label`, app.context);
  assert.equal(label(80), "Likely to rise");
  assert.equal(label(55), "Leaning up");
  assert.equal(label(51), "Too close to call");
  assert.equal(label(46), "Too close to call");
  assert.equal(label(45), "Leaning down");
  assert.equal(label(20), "Likely to fall");
  assert.equal(label(null), "No guess");
});

test("handles no reports and rejects invalid or future dates", async () => {
  const app = dashboard(async () => response({ keys: [
    "2026/02/30/stock_ai_report.json", "2026/11/10/stock_ai_report.json"
  ] }));
  await app.load();
  assert.match(app.html("todayList"), /No guesses yet/);
  assert.ok(!app.shown("globalMessage"));
});

test("shows results as right/missed with a simple score", async () => {
  const app = dashboard(async url => url.includes("list-type=2")
    ? response({ keys: ["2026/11/09/stock_ai_report.json", "2026/11/09/evaluation.json"] })
    : url.includes("evaluation.json")
      ? response({ results: [
          { ticker: "ABC.NS", company: "Abc Limited", predicted_direction: "POSITIVE", positive_probability_percent: 62.5, actual_close: 512.5, actual_return_percent: 0.8, direction_correct: true, inside_expected_range: true },
          { ticker: "XYZ.NS", predicted_direction: "NEGATIVE", positive_probability_percent: 48, actual_close: 88, actual_return_percent: 0.25, direction_correct: false, inside_expected_range: false },
          { ticker: "ZERO.NS", positive_probability_percent: 50, actual_return_percent: 0, direction_correct: null }
        ] })
      : response(REPORT));
  app.afterClose();
  await app.load();
  const score = app.html("resultsScore");
  assert.match(score, />1<span> of 2<\/span>/);
  assert.match(score, /calls were right/);
  assert.match(score, /1 of 2 stayed within the expected price range/);
  const list = app.html("resultsList");
  assert.match(list, /Abc.*Leaning up.*63% chance of rising.*Rose 0\.80%.*Closed at ₹512\.50.*✓ Right/);
  assert.match(list, /XYZ.*Too close to call, slightly down.*Rose 0\.25%.*✗ Missed/);
  assert.match(list, /ZERO.*No change.*Flat/);
});

test("keeps today's results hidden until the 4:00 PM close", async () => {
  const requests = [];
  const app = dashboard(async url => {
    requests.push(url);
    if (url.includes("list-type=2")) return response({ keys: [
      "2026/11/08/evaluation.json", "2026/11/09/stock_ai_report.json", "2026/11/09/evaluation.json"
    ] });
    if (url.includes("/2026/11/08/evaluation.json")) return response({ results: [{ ticker: "OLD", direction_correct: true }] });
    if (url.includes("evaluation.json")) return response({ results: [{ ticker: "NEW", direction_correct: false }] });
    return response(REPORT);
  });
  await app.load();
  assert.ok(requests.some(url => url.includes("/2026/11/08/evaluation.json")));
  assert.ok(!requests.some(url => url.includes("/2026/11/09/evaluation.json")));
  assert.match(app.text("resultsLede"), day(8));
  assert.match(app.text("resultsNotice"), /after 4:00 PM/);
  assert.match(app.html("resultsList"), /OLD/);
});

test("shows today's results from the 4:00 PM close", async () => {
  const requests = [];
  const app = dashboard(async url => {
    requests.push(url);
    if (url.includes("list-type=2")) return response({ keys: [
      "2026/11/08/evaluation.json", "2026/11/09/stock_ai_report.json", "2026/11/09/evaluation.json"
    ] });
    if (url.includes("/2026/11/09/evaluation.json")) return response({ results: [{ ticker: "NEW", direction_correct: false }] });
    return response(REPORT);
  });
  app.afterClose();
  await app.load();
  assert.ok(requests.some(url => url.includes("/2026/11/09/evaluation.json")));
  assert.ok(!requests.some(url => url.includes("/2026/11/08/evaluation.json")));
  assert.match(app.text("resultsLede"), day(9));
  assert.ok(!app.shown("resultsNotice"));
  assert.match(app.html("resultsList"), /NEW/);
});

test("marks rows that could not be checked", async () => {
  const app = dashboard(async url => url.includes("list-type=2")
    ? response({ keys: ["2026/11/09/stock_ai_report.json", "2026/11/09/evaluation.json"] })
    : url.includes("evaluation.json")
      ? response({ results: [
          { ticker: "BAJFINANCE.NS", company: "Bajaj Finance Limited", status: "FAILED", error: "No completed price bar" },
          { ticker: "INFY.NS", actual_return_percent: 1, direction_correct: true }
        ] })
      : response(REPORT));
  app.afterClose();
  await app.load();
  const list = app.html("resultsList");
  assert.match(list, /Bajaj Finance.*Couldn't check/);
  assert.match(list, /title="No completed price bar"/);
  assert.match(app.html("resultsScore"), />1<span> of 1<\/span>/);
  assert.match(app.html("resultsScore"), /call was right/);
});

test("falls back to the latest results that could be checked and says why", async () => {
  const requests = [];
  const app = dashboard(async url => {
    requests.push(url);
    if (url.includes("list-type=2")) return response({ keys: [
      "2026/11/09/stock_ai_report.json", "2026/11/05/evaluation.json", "2026/11/06/evaluation.json", "2026/11/09/evaluation.json"
    ] });
    if (url.includes("/2026/11/09/evaluation.json")) return response({ results: [{ ticker: "BAD", status: "FAILED", error: "no close" }] });
    if (url.includes("/2026/11/06/evaluation.json")) return response({ results: [{ ticker: "GOOD", direction_correct: true }] });
    return response(REPORT);
  });
  app.afterClose();
  await app.load();
  assert.match(app.html("resultsList"), /GOOD/);
  assert.doesNotMatch(app.html("resultsList"), /BAD/);
  assert.match(app.text("resultsLede"), day(6));
  assert.match(app.text("resultsNotice"), day(9));
  assert.match(app.text("resultsNotice"), /no results we could check/);
  assert.ok(!requests.some(url => url.includes("/2026/11/05/evaluation.json")));
});

test("lets the user pick a past results day", async () => {
  const app = dashboard(async url => {
    if (url.includes("list-type=2")) return response({ keys: [
      "2026/11/09/stock_ai_report.json", "2026/11/05/evaluation.json", "2026/11/06/evaluation.json"
    ] });
    if (url.includes("/2026/11/05/evaluation.json")) return response({ results: [{ ticker: "OLDPICK", direction_correct: false }] });
    if (url.includes("/2026/11/06/evaluation.json")) return response({ results: [{ ticker: "LATEST", direction_correct: true }] });
    return response(REPORT);
  });
  app.afterClose();
  await app.load();
  assert.match(app.html("resultsList"), /LATEST/);
  assert.match(app.html("reviewDateSelect"), day(5));
  assert.match(app.html("reviewDateSelect"), day(6));
  vm.runInContext('reviewChoice = "2026-11-05"', app.context);
  await app.load();
  assert.match(app.html("resultsList"), /OLDPICK/);
  assert.match(app.text("resultsLede"), day(5));
  assert.equal(app.element("reviewDateSelect").value, "2026-11-05");
});

test("shows a friendly error when the data can't be listed", async () => {
  const app = dashboard(async () => response({}, 403));
  await app.load();
  assert.ok(app.shown("globalMessage"));
  assert.match(app.html("globalMessage"), /couldn't load the latest data/);
  assert.match(app.html("globalMessage"), /HTTP 403/);
});

const NEXT_DAY = {
  generated_at: "2026-11-09T16:02:11+05:30", session_date: "2026-11-09",
  candidates: [
    { ticker: "TWO.NS", company: "Two Ltd", status: "SUCCESS", close: 210, change_percent: -1.4, probability_positive_percent: 42, reason: "Below SMA20", key_risk: "Sector weakness" },
    { ticker: "ONE.NS", company: "One Ltd", status: "SUCCESS", close: 100, change_percent: -3.2, probability_positive_percent: 64, expected_next_day_move_percent: 1, expected_range_low_percent: -1, expected_range_high_percent: 2, reason: "Oversold <b>bounce</b>", key_risk: "Weak market" },
    { ticker: "BAD.NS", company: "Bad Ltd", status: "FAILED", change_percent: -1.1, error: "Bedrock timeout" }
  ]
};

test("shows the evening preview for the next trading day, biggest drop first", async () => {
  const app = dashboard(async url => url.includes("list-type=2")
    ? response({ keys: ["2026/11/09/stock_ai_report.json", "2026/11/06/next_trading_day_report.json", "2026/11/09/next_trading_day_report.json"] })
    : url.includes("next_trading_day_report.json")
      ? (assert.match(url, /\/2026\/11\/09\//), response(NEXT_DAY))
      : response(REPORT));
  app.afterClose();
  await app.load();
  const list = app.html("nextList");
  assert.ok(list.indexOf("One") < list.indexOf("Two") && list.indexOf("Two") < list.indexOf("Bad"));
  assert.match(list, /Leaning up/);
  assert.match(list, /Leaning down/);
  assert.match(list, /couldn't make a guess.*Bedrock timeout/);
  assert.match(list, /Closed at <b>₹100\.00<\/b>.*best guess <b>₹101\.00<\/b>/);
  assert.match(list, /Oversold &lt;b&gt;bounce&lt;\/b&gt;/);
  assert.match(list, /past price patterns only/);
  assert.match(app.html("nextTally"), /1 leaning up.*1 leaning down/);
  assert.match(app.text("nextLede"), /^3 big companies fell 1% or more today/);
  assert.match(app.text("nextEyebrow"), /made 4:02 PM/);
  assert.ok(!app.shown("nextNotice"));
});

test("labels an older evening preview and shows an empty screen", async () => {
  // Monday before the morning report: Friday's preview is still the newest information.
  const app = dashboard(async url => url.includes("list-type=2")
    ? response({ keys: ["2026/11/06/stock_ai_report.json", "2026/11/06/next_trading_day_report.json"] })
    : url.includes("next_trading_day_report.json")
      ? response({ ...NEXT_DAY, session_date: "2026-11-06", candidates: [], message: "Session scan completed; no names met the loss threshold." })
      : response(REPORT));
  await app.load();
  assert.ok(app.shown("nextNotice"));
  assert.match(app.text("nextNotice"), day(6));
  assert.match(app.html("nextList"), /no names met the loss threshold/);
});

test("empties Today once the guesses have been checked, until the next morning", async () => {
  const keys = ["2026/11/09/stock_ai_report.json", "2026/11/09/evaluation.json"];
  const app = dashboard(async url => url.includes("list-type=2") ? response({ keys })
    : url.includes("evaluation.json") ? response({ results: [{ ticker: "ABC.NS", direction_correct: true }] }) : response(REPORT));
  app.afterClose();
  await app.load();
  assert.match(app.html("todayList"), /have been checked/);
  assert.match(app.html("todayList"), /after 7 AM/);
  assert.doesNotMatch(app.html("todayList"), /Abc Industries/);
  assert.equal(app.html("todayTally"), "");
  assert.ok(!app.shown("todayNotice"));
  // Overnight, before the next morning's guesses: still empty.
  app.context.istParts = () => ({ year: 2026, month: 11, day: 10, hour: 2, minute: 0, second: 0, minutes: 120 });
  await app.load();
  assert.match(app.html("todayList"), /have been checked/);
  // Next morning's guesses arrive: shown again.
  keys.push("2026/11/10/stock_ai_report.json");
  app.context.istParts = () => ({ year: 2026, month: 11, day: 10, hour: 7, minute: 30, second: 0, minutes: 450 });
  await app.load();
  assert.match(app.html("todayList"), /Abc Industries/);
});

test("keeps Today's guesses before the 4:00 PM close even if results exist", async () => {
  const app = dashboard(async url => url.includes("list-type=2")
    ? response({ keys: ["2026/11/09/stock_ai_report.json", "2026/11/09/evaluation.json"] })
    : response(REPORT));
  await app.load();
  assert.match(app.html("todayList"), /Abc Industries/);
});

test("says the market is closed at weekends", async () => {
  const app = dashboard(async url => url.includes("list-type=2")
    ? response({ keys: ["2026/11/06/stock_ai_report.json", "2026/11/06/next_trading_day_report.json"] })
    : url.includes("next_trading_day_report.json") ? response({ ...NEXT_DAY, session_date: "2026-11-06" }) : response(REPORT));
  app.context.istParts = () => ({ year: 2026, month: 11, day: 8, hour: 11, minute: 0, second: 0, minutes: 660 });
  await app.load();
  assert.match(app.text("todayNotice"), /closed at weekends/);
  assert.match(app.text("nextNotice"), /closed at weekends/);
  assert.ok(!app.shown("resultsNotice"));
});

test("keeps the dashboard working when the evening preview is blocked", async () => {
  const app = dashboard(async url => url.includes("list-type=2")
    ? response({ keys: ["2026/11/09/stock_ai_report.json", "2026/11/09/next_trading_day_report.json"] })
    : url.includes("next_trading_day_report.json")
      ? response({}, 403)
      : response(REPORT));
  await app.load();
  assert.match(app.html("nextList"), /Couldn&#39;t load the evening preview.*HTTP 403/);
  assert.match(app.html("todayList"), /Abc Industries/);
  assert.ok(!app.shown("globalMessage"));
});

test("explains when no evening preview exists yet", async () => {
  const app = dashboard(async url => url.includes("list-type=2")
    ? response({ keys: ["2026/11/09/stock_ai_report.json"] })
    : response(REPORT));
  await app.load();
  assert.match(app.html("nextList"), /4:00 PM on weekdays/);
});

test("retires the evening preview once newer morning guesses are out", async () => {
  const app = dashboard(async url => url.includes("list-type=2")
    ? response({ keys: ["2026/11/06/next_trading_day_report.json", "2026/11/09/stock_ai_report.json"] })
    : url.includes("next_trading_day_report.json") ? response({ ...NEXT_DAY, session_date: "2026-11-06" }) : response(REPORT));
  await app.load();
  const list = app.html("nextList");
  assert.match(list, /morning guesses are out/);
  assert.match(list, /data-goto="today"/);
  assert.doesNotMatch(list, /One|Two/);
  assert.equal(app.html("nextTally"), "");
  assert.equal(app.text("nextEyebrow"), "Evening preview");
  assert.ok(!app.shown("nextNotice"));
});

test("keeps the evening preview after 4 PM when it is newer than the morning guesses", async () => {
  const app = dashboard(async url => url.includes("list-type=2")
    ? response({ keys: ["2026/11/09/stock_ai_report.json", "2026/11/09/next_trading_day_report.json"] })
    : url.includes("next_trading_day_report.json") ? response(NEXT_DAY) : response(REPORT));
  app.afterClose();
  await app.load();
  assert.match(app.html("nextList"), /One/);
  assert.match(app.text("nextEyebrow"), /^Evening preview/);
});

const at = (day, hour, minute = 0) => () => ({ year: 2026, month: 11, day, hour, minute, second: 0, minutes: hour * 60 + minute });
const views = app => ["today", "results", "next"].filter(v => app.shown(v + "View"));
const plainListing = async url => url.includes("list-type=2")
  ? response({ keys: ["2026/11/06/stock_ai_report.json", "2026/11/06/next_trading_day_report.json"] })
  : url.includes("next_trading_day_report.json") ? response({ ...NEXT_DAY, session_date: "2026-11-06" }) : response(REPORT);

test("opens the tab that fits the time of day", async () => {
  for (const [time, tab, status] of [
    [at(9, 0, 16), "next", /Market closed/],
    [at(9, 7, 0), "today", /Opens 9:15 AM/],
    [at(9, 10, 30), "today", /Market open/],
    [at(9, 15, 30), "results", /Market closed/],
    [at(9, 21, 0), "results", /Market closed/],
    [at(8, 11, 0), "next", /Weekend/]
  ]) {
    const app = dashboard(plainListing);
    app.context.istParts = time;
    await app.load();
    assert.deepEqual(views(app), [tab], `at ${time().hour}:${time().minute}`);
    assert.match(app.html("marketStatus"), status);
    assert.ok(app.text("nowMsg").length > 0);
    assert.ok(!app.shown("nowGo"));
  }
});

test("shows the time in the now bar and hides the day strip at weekends", async () => {
  const app = dashboard(plainListing);
  app.context.istParts = at(9, 14, 5);
  await app.load();
  assert.match(app.html("clockLabel"), /^2:05 PM<small>.*IST<\/small>$/);
  assert.ok(app.shown("dayBar"));
  app.context.istParts = at(8, 11, 0);
  await app.load();
  assert.ok(!app.shown("dayBar"));
  assert.match(app.text("nowMsg"), /weekend/);
});

test("keeps a manual tab pick until the time of day moves on", async () => {
  const app = dashboard(plainListing);
  app.context.istParts = at(9, 6, 0);
  await app.load();
  assert.deepEqual(views(app), ["next"]);
  app.context.selectTab("results");
  await app.load();
  assert.deepEqual(views(app), ["results"]);
  assert.ok(app.shown("nowGo"));
  assert.equal(app.text("nowGo"), "Go to After close →");
  app.context.istParts = at(9, 7, 0);
  await app.load();
  assert.deepEqual(views(app), ["today"]);
  assert.ok(!app.shown("nowGo"));
});
