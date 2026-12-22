const BASE = "https://sports.bzzoiro.com/api/v2/";

export default async (request) => {
  const token = process.env.BSD_API_TOKEN;

  const json = (data, status = 200) =>
    Response.json(data, {
      status,
      headers: {
        "Cache-Control": "no-store"
      }
    });

  if (request.method !== "GET") {
    return json({ detail: "Method not allowed" }, 405);
  }

  if (!token) {
    return json({
      error: true,
      detail: "BSD_API_TOKEN missing"
    }, 500);
  }

  const url = new URL(request.url);
  const mode = url.searchParams.get("mode") || "predictions";
  const id = url.searchParams.get("id");
  const date = url.searchParams.get("date");
  const validId = /^\d{1,12}$/.test(id || "");

  const signal = AbortSignal.timeout(20000);

  const headers = {
    Authorization: `Token ${token}`,
    Accept: "application/json"
  };

  let endpoint;

  const listModes = [
    "predictions",
    "events",
    "all_predictions",
    "all_events",
    "historical_odds"
  ];

  const autoPagination = [
    "all_predictions",
    "all_events",
    "historical_odds"
  ].includes(mode);

  if (mode === "predictions" || mode === "all_predictions") {
    endpoint = "predictions/";

  } else if (mode === "events" || mode === "all_events") {
    endpoint = "events/";

  } else if (mode === "live") {
    endpoint = "events/live/";

  } else if (mode === "prediction" && validId) {
    endpoint = `events/${id}/prediction/`;

  } else if (mode === "event" && validId) {
    endpoint = `events/${id}/`;

  } else if (mode === "odds" && validId) {
    endpoint = `events/${id}/odds/`;

  } else if (mode === "comparison" && validId) {
    endpoint = `events/${id}/odds/comparison/`;

  } else if (mode === "stats" && validId) {
    endpoint = `events/${id}/stats/`;

  } else if (mode === "incidents" && validId) {
    endpoint = `events/${id}/incidents/`;

  } else if (mode === "historical_odds" && validId) {
    endpoint = "odds/";

  } else {
    return json({
      error: true,
      detail: "Invalid request",
      supported_modes: [
        "predictions",
        "events",
        "live",
        "prediction",
        "event",
        "odds",
        "comparison",
        "stats",
        "incidents",
        "all_predictions",
        "all_events",
        "historical_odds"
      ]
    }, 400);
  }

  const upstream = new URL(endpoint, BASE);

  if (listModes.includes(mode)) {
    const limit = Number(
      url.searchParams.get("limit") ||
      (autoPagination ? 100 : 50)
    );

    const offset = Number(
      url.searchParams.get("offset") || 0
    );

    if (
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 100 ||
      !Number.isInteger(offset) ||
      offset < 0 ||
      (autoPagination && offset !== 0)
    ) {
      return json({
        detail: "Invalid pagination"
      }, 400);
    }

    upstream.searchParams.set("limit", String(limit));
    upstream.searchParams.set("offset", String(offset));

    if (mode === "historical_odds") {
      upstream.searchParams.set("event_id", id);
      upstream.searchParams.set("is_live", "false");

    } else if (date) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return json({
          detail: "Invalid date"
        }, 400);
      }

      upstream.searchParams.set("date", date);
    }
  }

  async function getBSD(target) {
    return fetch(target, {
      headers,
      signal,
      redirect: "error"
    });
  }

  try {

    // Original single-page API modes

    if (!autoPagination) {
      const response = await getBSD(upstream);
      const body = await response.text();

      return new Response(body, {
        status: response.status,
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "no-store"
        }
      });
    }

    // Automatic pagination engine

    let next = upstream.href;
    let total = null;
    let pages = 0;
    let error = null;
    let duplicates = 0;

    const results = [];
    const visited = new Set();
    const recordIds = new Set();

    const MAX_PAGES = 40;

    while (next && pages < MAX_PAGES) {

      const target = new URL(next, BASE);

      if (
        target.origin !== upstream.origin ||
        target.pathname !== upstream.pathname ||
        target.searchParams.get("date") !==
          upstream.searchParams.get("date") ||
        target.searchParams.get("event_id") !==
          upstream.searchParams.get("event_id") ||
        target.searchParams.get("is_live") !==
          upstream.searchParams.get("is_live")
      ) {
        error = "Invalid pagination URL";
        break;
      }

      if (visited.has(target.href)) {
        error = "Repeated pagination URL";
        break;
      }

      visited.add(target.href);

      try {
        const response = await getBSD(target);

        if (!response.ok) {
          error = `BSD HTTP ${response.status}`;
          break;
        }

        const data = await response.json();

        if (!Array.isArray(data.results)) {
          error = "Invalid BSD response";
          break;
        }

        if (total === null) {
          total = data.count ?? null;
        } else if (
          data.count != null &&
          data.count !== total
        ) {
          error = "Record count changed during pagination";
          break;
        }

        for (const item of data.results) {
          const recordId = item.id;

          if (recordId != null) {
            if (recordIds.has(recordId)) {
              duplicates++;
              continue;
            }

            recordIds.add(recordId);
          }

          results.push(item);
        }

        pages++;
        next = data.next || null;

      } catch {
        error = "BSD pagination interrupted";
        break;
      }
    }

    if (next && !error) {
      error = "Pagination limit reached";
    }

    const complete =
      !next &&
      !error &&
      duplicates === 0 &&
      (total === null || total === results.length);

    const output = {
      source: "BSD",
      version: "1.1",
      mode,
      date: date || null,
      event_id: validId ? Number(id) : null,
      count: total,
      received: results.length,
      pages,
      duplicates,
      complete,
      error,
      results
    };

    // Historical odds diagnostics

    if (mode === "historical_odds") {

      const markets = {};
      const bookmakers = new Set();

      let openingCount = 0;
      let closingCount = 0;
      let nonPrematchCount = 0;

      for (const item of results) {

        const market = item.market || "unknown";

        markets[market] =
          (markets[market] || 0) + 1;

        const bookmaker =
          item.bookmaker_slug ||
          item.bookmaker_name ||
          item.bookmaker_id;

        if (bookmaker != null) {
          bookmakers.add(bookmaker);
        }

        if (
          Number(item.opening_decimal_odds) > 1 &&
          item.opening_at &&
          Number.isFinite(Date.parse(item.opening_at))
        ) {
          openingCount++;
        }

        if (
          Number(item.closing_decimal_odds) > 1 &&
          item.closing_at &&
          Number.isFinite(Date.parse(item.closing_at))
        ) {
          closingCount++;
        }

        if (item.is_live !== false) {
          nonPrematchCount++;
        }
      }

      output.diagnostics = {
        bookmakers_count: bookmakers.size,
        markets,
        opening_odds_with_timestamp: openingCount,
        closing_odds_with_timestamp: closingCount,
        unverified_prematch_records: nonPrematchCount,
        kickoff_validation_required: true
      };
    }

    if (url.searchParams.get("summary") === "true") {
      delete output.results;
    }

    return json(output, pages === 0 ? 502 : 200);

  } catch {
    return json({
      error: true,
      detail: "BSD API request failed"
    }, 502);
  }
};
