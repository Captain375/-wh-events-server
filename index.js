const express = require("express");
const puppeteer = require("puppeteer-core");
const chromium = require("@sparticuz/chromium");
const app = express();

let cache = { wh: [], updatedAt: 0, lastError: null };

async function refreshEvents() {
  let browser;
  try {
    browser = await puppeteer.launch({
      args: chromium.args,
      defaultViewport: chromium.defaultViewport,
      executablePath: await chromium.executablePath(),
      headless: chromium.headless
    });
    const page = await browser.newPage();
    await page.setUserAgent(
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    );
    await page.setExtraHTTPHeaders({ "Accept-Language": "en-GB,en;q=0.9" });

    const domain = ["william", "hill", ".com"].join("");
    await page.goto(`https://sports.${domain}/betting/en-gb/football/in-play`, {
      waitUntil: "networkidle2",
      timeout: 35000
    });

    const events = await page.evaluate(() => {
      const found = new Map();
      document.querySelectorAll('a[href*="OB_EV"]').forEach((a) => {
        const m = a.href.match(/(OB_EV\d+)/);
        let name = (a.innerText || a.getAttribute("title") || "").trim().replace(/\s+/g, " ");
        if (!name) {
          const slug = a.href.split("/").pop() || "";
          if (slug.includes("-v-")) name = slug.replace(/-/g, " ");
        }
        if (m && name && /\bv\b|\bvs\b/i.test(name)) {
          found.set(m[1], {
            eventId: m[1],
            eventName: name,
            startDateTime: new Date().toISOString()
          });
        }
      });
      return [...found.values()];
    });

    if (events.length > 0) {
      cache = { wh: events, updatedAt: Date.now(), lastError: null };
    } else {
      cache.lastError = "No OB_EV links found on page";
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
