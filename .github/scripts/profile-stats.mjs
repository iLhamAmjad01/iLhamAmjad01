// Generates hacker-style stat cards (stats, languages, activity) as SVGs.
// Runs inside GitHub Actions; no dependencies. Usage: node profile-stats.mjs <login> <outDir>
// Set MOCK=1 to render with sample data locally.
import { writeFileSync, mkdirSync } from "node:fs";

const login = process.argv[2] || process.env.GITHUB_REPOSITORY_OWNER;
const outDir = process.argv[3] || "dist";
const token = process.env.GITHUB_TOKEN;

const THEMES = {
  dark:  { bg: "#0B1220", panel: "#070B14", border: "#1E293B", a: "#34D399", b: "#38BDF8", text: "#F1F5F9", dim: "#94A3B8", grid: "#1E293B" },
  light: { bg: "#FFFFFF", panel: "#F8FAFC", border: "#E2E8F0", a: "#059669", b: "#0284C7", text: "#0F172A", dim: "#64748B", grid: "#E2E8F0" },
};
let C = THEMES.dark;
const FONT = "Inter,'Segoe UI',-apple-system,Helvetica,Arial,sans-serif";
const MONO = "'JetBrains Mono','Fira Code',Consolas,monospace";
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const fmt = (n) => (n >= 1000 ? (n / 1000).toFixed(1).replace(/\.0$/, "") + "k" : String(n));

async function fetchData() {
  if (process.env.MOCK) return mockData();
  const query = `query($login:String!){ user(login:$login){
    followers{totalCount}
    pullRequests{totalCount}
    issues{totalCount}
    repositories(ownerAffiliations:OWNER, isFork:false, privacy:PUBLIC, first:100){
      totalCount
      nodes{ stargazerCount languages(first:10, orderBy:{field:SIZE, direction:DESC}){ edges{ size node{ name color } } } }
    }
    contributionsCollection{
      totalCommitContributions
      restrictedContributionsCount
      contributionCalendar{ totalContributions weeks{ contributionDays{ date contributionCount } } }
    }
  } }`;
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { Authorization: `bearer ${token}`, "Content-Type": "application/json", "User-Agent": "profile-stats" },
    body: JSON.stringify({ query, variables: { login } }),
  });
  const json = await res.json();
  if (json.errors || !json.data?.user) throw new Error(JSON.stringify(json.errors || json));
  return json.data.user;
}

function summarize(u) {
  const days = u.contributionsCollection.contributionCalendar.weeks.flatMap((w) => w.contributionDays);
  // streaks
  let longest = 0, run = 0;
  for (const d of days) { run = d.contributionCount > 0 ? run + 1 : 0; longest = Math.max(longest, run); }
  let i = days.length - 1;
  if (i >= 0 && days[i].contributionCount === 0) i--; // today not counted against the streak yet
  let current = 0;
  for (; i >= 0 && days[i].contributionCount > 0; i--) current++;
  // languages
  const langs = {};
  for (const r of u.repositories.nodes)
    for (const e of r.languages.edges) {
      langs[e.node.name] ??= { size: 0, color: e.node.color || "#34D399" };
      langs[e.node.name].size += e.size;
    }
  const total = Object.values(langs).reduce((a, l) => a + l.size, 0) || 1;
  const topLangs = Object.entries(langs).sort((a, b) => b[1].size - a[1].size).slice(0, 6)
    .map(([name, l]) => ({ name, color: l.color, pct: (l.size / total) * 100 }));
  return {
    contributions: u.contributionsCollection.contributionCalendar.totalContributions,
    commits: u.contributionsCollection.totalCommitContributions + u.contributionsCollection.restrictedContributionsCount,
    prs: u.pullRequests.totalCount,
    issues: u.issues.totalCount,
    stars: u.repositories.nodes.reduce((a, r) => a + r.stargazerCount, 0),
    repos: u.repositories.totalCount,
    followers: u.followers.totalCount,
    current, longest, topLangs,
    recent: days.slice(-60),
  };
}

function frame(w, h, title, body) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(title)}">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${C.a}"/><stop offset="1" stop-color="${C.b}"/></linearGradient></defs>
<style>
  text{font-family:${FONT}}
  .mono{font-family:${MONO}}
  .fade{opacity:0;animation:in .5s ease forwards}
  @keyframes in{to{opacity:1}}
  .grow{transform-origin:left;transform:scaleX(0);animation:grow 1s ease forwards}@keyframes grow{to{transform:scaleX(1)}}
  .rise{transform-box:fill-box;transform-origin:bottom;transform:scaleY(0);animation:rise .6s ease forwards}@keyframes rise{to{transform:scaleY(1)}}
</style>
<rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" rx="16" fill="${C.bg}" stroke="${C.border}"/>
<rect x="24" y="0" width="48" height="3" fill="url(#g)"/>
<text x="24" y="40" class="mono" font-size="12" letter-spacing="2.5" fill="${C.a}">${esc(title.toUpperCase())}</text>
${body}
</svg>`;
}

function statsCard(s) {
  const rows = [
    ["Contributions (last year)", s.contributions],
    ["Commits (last year)", s.commits],
    ["Pull requests", s.prs],
    ["Issues", s.issues],
    ["Stars earned", s.stars],
    ["Public repos", s.repos],
    ["Followers", s.followers],
  ];
  let body = "";
  rows.forEach(([k, v], i) => {
    const y = 74 + i * 21;
    body += `<g class="fade" style="animation-delay:${0.1 + i * 0.08}s">
<circle cx="30" cy="${y - 4.5}" r="3.5" fill="url(#g)"/>
<text x="44" y="${y}" font-size="13.5" fill="${C.text}">${k}</text>
<text x="416" y="${y}" font-size="13.5" font-weight="700" text-anchor="end" fill="${C.text}">${fmt(v)}</text></g>`;
  });
  return frame(440, 230, "GitHub Stats", body);
}

function langsCard(s) {
  const W = 440, x0 = 24, barW = W - 48;
  let body = `<clipPath id="bar"><rect x="${x0}" y="58" width="${barW}" height="10" rx="5"/></clipPath><g clip-path="url(#bar)" class="grow">`;
  let x = x0;
  s.topLangs.forEach((l) => {
    const w = (l.pct / 100) * barW;
    body += `<rect x="${x.toFixed(1)}" y="58" width="${(w + 0.5).toFixed(1)}" height="10" fill="${l.color}"/>`;
    x += w;
  });
  body += `<rect x="${x.toFixed(1)}" y="58" width="${(x0 + barW - x).toFixed(1)}" height="10" fill="${C.grid}"/></g>`;
  s.topLangs.forEach((l, i) => {
    const col = i % 2, row = Math.floor(i / 2);
    const cx = x0 + 6 + col * 200, y = 102 + row * 26;
    body += `<g class="fade" style="animation-delay:${0.2 + i * 0.08}s">
<circle cx="${cx}" cy="${y - 4.5}" r="5" fill="${l.color}"/>
<text x="${cx + 14}" y="${y}" font-size="13.5" fill="${C.text}">${esc(l.name)}</text>
<text x="${cx + 182}" y="${y}" font-size="13" text-anchor="end" fill="${C.dim}">${l.pct.toFixed(1)}%</text></g>`;
  });
  return frame(W, 230, "Top Languages", body);
}

function activityCard(s) {
  const days = s.recent, W = 900, H = 260, x0 = 56, x1 = W - 24, y0 = 66, y1 = H - 40;
  const max = Math.max(...days.map((d) => d.contributionCount), 1);
  const bw = (x1 - x0) / days.length;
  let body = "";
  for (let k = 0; k <= 4; k++) {
    const y = y1 - ((y1 - y0) * k) / 4;
    body += `<line x1="${x0}" y1="${y.toFixed(1)}" x2="${x1}" y2="${y.toFixed(1)}" stroke="${C.grid}"/>
<text x="${x0 - 10}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="${C.dim}">${Math.round((max * k) / 4)}</text>`;
  }
  days.forEach((d, i) => {
    const h = ((y1 - y0) * d.contributionCount) / max;
    if (h > 0) body += `<rect x="${(x0 + i * bw + 1.5).toFixed(1)}" y="${(y1 - h).toFixed(1)}" width="${(bw - 3).toFixed(1)}" height="${h.toFixed(1)}" rx="2" fill="url(#g)" class="rise" style="animation-delay:${(i * 0.012).toFixed(2)}s"/>`;
  });
  [0, Math.floor(days.length / 2), days.length - 1].forEach((i, k) =>
    body += `<text x="${(x0 + i * bw + bw / 2).toFixed(1)}" y="${y1 + 20}" text-anchor="${["start", "middle", "end"][k]}" font-size="11" fill="${C.dim}">${days[i].date.slice(5)}</text>`);
  const total = days.reduce((a, d) => a + d.contributionCount, 0);
  body += `<text x="${x1}" y="40" text-anchor="end" font-size="13" fill="${C.dim}">${total} contributions · last 60 days</text>`;
  return frame(W, H, "Contribution Activity", body);
}

function mockData() {
  const weeks = [];
  const start = new Date(Date.now() - 364 * 864e5);
  let days = [];
  for (let i = 0; i < 365; i++) {
    const d = new Date(start.getTime() + i * 864e5);
    const c = i > 355 ? 1 + (i % 4) : Math.random() < 0.3 ? 0 : Math.floor(Math.random() * 12);
    days.push({ date: d.toISOString().slice(0, 10), contributionCount: c });
    if (days.length === 7) { weeks.push({ contributionDays: days }); days = []; }
  }
  if (days.length) weeks.push({ contributionDays: days });
  const L = (n, c, s) => ({ size: s, node: { name: n, color: c } });
  return {
    followers: { totalCount: 42 }, pullRequests: { totalCount: 37 }, issues: { totalCount: 12 },
    repositories: { totalCount: 18, nodes: [
      { stargazerCount: 5, languages: { edges: [L("JavaScript", "#f1e05a", 400000), L("HTML", "#e34c26", 300000), L("CSS", "#663399", 150000)] } },
      { stargazerCount: 3, languages: { edges: [L("TypeScript", "#3178c6", 250000), L("CSS", "#663399", 20000), L("Shell", "#89e051", 2000)] } },
    ] },
    contributionsCollection: { totalCommitContributions: 812, restrictedContributionsCount: 240, contributionCalendar: { totalContributions: 1302, weeks } },
  };
}

const s = summarize(await fetchData());
mkdirSync(outDir, { recursive: true });
for (const [name, theme] of Object.entries(THEMES)) {
  C = theme;
  writeFileSync(`${outDir}/stats-${name}.svg`, statsCard(s));
  writeFileSync(`${outDir}/languages-${name}.svg`, langsCard(s));
  writeFileSync(`${outDir}/activity-${name}.svg`, activityCard(s));
}
// legacy file names (older README versions) -> dark theme
C = THEMES.dark;
writeFileSync(`${outDir}/stats.svg`, statsCard(s));
writeFileSync(`${outDir}/languages.svg`, langsCard(s));
writeFileSync(`${outDir}/activity.svg`, activityCard(s));
console.log(`wrote light + dark cards to ${outDir}`, { current: s.current, longest: s.longest });
