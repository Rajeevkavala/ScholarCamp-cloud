import { opening, site } from "../integrations/job-feeds/lever.ts";
import { board, type Transport } from "../integrations/job-feeds/feed.ts";

// Synthetic Greenhouse list-jobs contract examples. The two posts share
// an internal job. There is no transport from this module to the network.
export const scenarios = {
  original: "Two synthetic posts",
  changed: "One revised post",
  limited: "Rate limit (429)",
  partial: "Incomplete response",
  empty: "Successful empty list",
};
export type Scenario = keyof typeof scenarios;

export function sampleTransport(scenario: Scenario): Transport {
  return async () => {
    if (scenario === "limited") return new Response(null, { status: 429 });
    const revised = scenario === "changed";
    const first = {
      id: Number(opening.greenhouse), internal_job_id: 73, title: revised ? "Orchard developer II" : "Orchard developer",
      location: { name: "Hyderabad" },
      absolute_url: "https://example.invalid/orchard/jobs/73101?utm_source=sample&team=tools",
      updated_at: revised ? "2026-08-14T14:45:00+05:30" : "2026-08-12T11:30:00+05:30",
      content: "<p>Build a Java catalogue for a synthetic orchard.</p>",
    };
    const second = {
      id: 73102, internal_job_id: 73, title: "Orchard developer",
      location: { name: "Pune" }, company_name: board.employer,
      absolute_url: "https://example.invalid/orchard/jobs/73102", updated_at: "2026-08-13T08:00:00Z",
    };
    const jobs = scenario === "empty" ? [] : scenario === "partial" ? [second] : [first, second];
    return Response.json({ jobs, meta: { total: scenario === "empty" ? 0 : 2 } });
  };
}

export const leverScenarios = {
  original: "Three synthetic posts",
  changed: "One revised post",
  limited: "Rate limit (429)",
  partial: "Incomplete response",
  empty: "Successful empty list",
};
export function leverTransport(scenario: Scenario): Transport {
  return async () => {
    if (scenario === "limited") return new Response(null, { status: 429 });
    if (scenario === "partial") return Response.json([], { status: 206 });
    if (scenario === "empty") return Response.json([]);
    function row(id: string, text: string, location: string, commitment: string) {
      const hostedUrl = `https://example.invalid/${site.slug}/${id}`;
      return { id, text, categories: { location, commitment }, hostedUrl, applyUrl: hostedUrl + "/apply" };
    }
    return Response.json([
      { ...row(opening.lever, "Orchard developer", "Hyderabad", "Full time"), workplaceType: "hybrid",
        descriptionPlain: scenario === "changed" ? "Maintain the orchard's Java catalogue." :
          "Build a Java catalogue. <p>Sample text only.</p>" },
      row("10000000-0000-4000-8000-000000000002", "Orchard developer", "Pune", "Full-time"),
      { ...row("10000000-0000-4000-8000-000000000003", "Orchard design intern", "Pune", "Internship"),
        workplaceType: "on-site" },
    ]);
  };
}
