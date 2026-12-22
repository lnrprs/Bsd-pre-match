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

  let endpoint;

  if (mode === "predictions") {
    endpoint = "predictions/";

  } else if (mode === "events") {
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
        "incidents"
      ]
    }, 400);
  }

  const upstream = new URL(endpoint, BASE);

  if (mode === "predictions" || mode === "events") {
    const limit = Number(url.searchParams.get("limit") || 50);
    const offset = Number(url.searchParams.get("offset") || 0);

    if (
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 100 ||
      !Number.isInteger(offset) ||
      offset < 0
    ) {
      return json({ detail: "Invalid pagination" }, 400);
    }

    upstream.searchParams.set("limit", String(limit));
    upstream.searchParams.set("offset", String(offset));

    if (date) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return json({ detail: "Invalid date" }, 400);
      }

      upstream.searchParams.set("date", date);
    }
  }

  try {
    const response = await fetch(upstream, {
      headers: {
        Authorization: `Token ${token}`,
        Accept: "application/json"
      },
      signal: AbortSignal.timeout(20000)
    });

    const body = await response.text();

    return new Response(body, {
      status: response.status,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store"
      }
    });

  } catch (error) {
    return json({
      error: true,
      detail: "BSD API request failed"
    }, 502);
  }
};
