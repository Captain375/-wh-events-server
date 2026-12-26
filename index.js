const express = require("express");
const puppeteer = require("puppeteer-core");
const chromium = require("@sparticuz/chromium");
const app = express();

let cache = { wh: [], updatedAt: 0, lastError: null, debug: {} };

async function refreshEvents() {
  let browser;
  try {
    const proxyRaw = process.env.PROXY_URL || "";
    let proxyServer = null;
    let proxyAuth = null;

    if (proxyRaw) {
      const u = new URL(proxyRaw);
      proxyServer = `${u.protocol}//${u.hostname}:${u.port}`;
      if (u.username || u.password) {
        proxyAuth = {
          username: decodeURIComponent(u.username),
          password: decodeURIComponent(u.password)
        };
      }
    }

    const launchArgs = [
      ...chromium.args,
      "--disable-blink-features=AutomationControlled",
      "--window-size=1366,768"
    ];
    if (proxyServer) launchArgs.push(`--proxy-server=${proxyServer}`);

    browser = await puppeteer.launch({
      args: launchArgs,
      defaultViewport: { width: 1366, height: 768 },
      executablePath: await chromium.executablePath(),
      headless: chromium.headless
    });

    const page = await browser.newPage();
    if (proxyAuth) await page.authenticate(proxyAuth);

    await page.setRequestInterception(true);
    page.on("request", (req) => {
      const t = req.resourceType();
      if (t === "image" || t === "stylesheet" || t === "font" || t === "media") {
        req.abort();
      } else {
        req.continue();
      }
    });

    await page.evaluateOnNewDocument(() => {
      Object.defineProperty(navigator, "webdriver", { get: () => false });
      window.chrome = { runtime: {} };
      Object.defineProperty(navigator, "languages", { get: () => ["en-GB", "en"] });
    });

    await page.setUserAgent(
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    );
    await page.setExtraHTTPHeaders({ "Accept-Language": "en-GB,en;q=0.9" });

    const found = new Map();

    page.on("response", async (res) => {
      try {
        const ct = res.headers()["content-type"] || "";
        if (!ct.includes("json") && !ct.includes("text")) return;
        const txt = await res.text();
        if (!txt.includes("OB_EV")) return;

        const regex = /"(OB_EV\d+)"[^}]{0,500}?"name"\s*:\s*"([^"]+?\s+(?:v|vs)\s+[^"]+?)"/gi;
        let m;
        while ((m = regex.exec(txt)) !== null) {
          if (!found.has(m[1])) {
            found.set(m[1], {
              eventId: m[1],
              eventName: m[2].replace(/\\u002F/g, "/"),
              startDateTime: new Date().toISOString()
            });
          }
        }
      } catch {}
    });

    const domain = ["william", "hill", ".com"].join("");
    const navRes = await page.goto(`https://sports.${domain}/betting/en-gb/football/in-play`, {
      waitUntil: "domcontentloaded",
      timeout: 30000
    });

    await new Promise((r) => setTimeout(r, 7000));

    const domData = await page.evaluate(() => {
      const items = [];
      document.querySelectorAll('a[href*="OB_EV"], [data-entityid*="OB_EV"], [id*="OB_EV"]').forEach((el) => {
        const raw = el.href || el.getAttribute("data-entityid") || el.id || "";
        const m = raw.match(/(OB_EV\d+)/);
        const name = (el.innerText || el.getAttribute("title") || "").trim().replace(/\s+/g, " ");
        if (m && name) items.push({ eventId: m[1], eventName: name });
      });
      return {
        finalUrl: location.href,
        title: document.title,
        htmlLen: document.documentElement ? document.documentElement.innerHTML.length : 0,
        bodySample: document.body ? document.body.innerText.slice(0, 180) : "",
        items
      };
    });

    for (const it of domData.items) {
      if (!found.has(it.eventId) && /\bv\b|\bvs\b/i.test(it.eventName)) {
        found.set(it.eventId, {
          eventId: it.eventId,
          eventName: it.eventName,
          startDateTime: new Date().toISOString()
        });
      }
    }

    const list = [...found.values()];
    if (list.length > 0) {
      cache = { wh: list, updatedAt: Date.now(), lastError: null, debug: { status: navRes ? navRes.status() : null, title: domData.title } };
    } else {
      cache.lastError = "No OB_EV matches found";
      cache.debug = { status: navRes ? navRes.status() : null, htmlLen: domData.htmlLen, title: domData.title, bodySample: domData.bodySample };
    }
  } catch (e) {
    cache.lastError = e.message;
    console.error("Scrape error:", e.message);
  } finally {
    if (browser) await browser.close();
  }
}

refreshEvents();
setInterval(refreshEvents, 60 * 1000);

app.get("/", (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.json(cache);
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log("Listening on", PORT));
