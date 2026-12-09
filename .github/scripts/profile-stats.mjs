// Generates hacker-style stat cards (stats, languages, activity) as SVGs.
// Runs inside GitHub Actions; no dependencies. Usage: node profile-stats.mjs <login> <outDir>
// Set MOCK=1 to render with sample data locally.
import { writeFileSync, mkdirSync } from "node:fs";

const login = process.argv[2] || process.env.GITHUB_REPOSITORY_OWNER;
const outDir = process.argv[3] || "dist";
const token = process.env.GITHUB_TOKEN;

const C = { bg: "#0D1117", bar: "#161B22", border: "#00FF9C", green: "#00FF9C", cyan: "#00E5FF", text: "#C9D1D9", dim: "#6E7681", grid: "#21262D" };
const FONT = "'JetBrains Mono','Fira Code',Consolas,'Courier New',monospace";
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
      langs[e.node.name] ??= { size: 0, color: e.node.color || C.green };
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
<style>
  text{font-family:${FONT}}
  .fade{opacity:0;animation:in .5s ease forwards}
  @keyframes in{to{opacity:1}}
  .cursor{animation:blink 1s steps(1) infinite}@keyframes blink{50%{opacity:0}}
  .grow{transform-origin:left;transform:scaleX(0);animation:grow 1s ease forwards}@keyframes grow{to{transform:scaleX(1)}}
  .rise{transform-box:fill-box;transform-origin:bottom;transform:scaleY(0);animation:rise .6s ease forwards}@keyframes rise{to{transform:scaleY(1)}}
</style>
<rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" rx="10" fill="${C.bg}" stroke="${C.border}" stroke-opacity=".45"/>
<path d="M0.5 32V10.5a10 10 0 0 1 10-10h${w - 21}a10 10 0 0 1 10 10V32z" fill="${C.bar}"/>
<circle cx="20" cy="16" r="5" fill="#FF5F56"/><circle cx="37" cy="16" r="5" fill="#FFBD2E"/><circle cx="54" cy="16" r="5" fill="#27C93F"/>
<text x="${w / 2}" y="21" text-anchor="middle" font-size="12" fill="${C.dim}">${esc(title)}</text>
${body}
</svg>`;
}

function statsCard(s) {
  const rows = [
    ["contributions", s.contributions, "last 12 months"],
    ["commits", s.commits, "last 12 months"],
    ["pull_requests", s.prs, "all time"],
    ["issues", s.issues, "all time"],
    ["stars_earned", s.stars, "public repos"],
    ["public_repos", s.repos, ""],
    ["followers", s.followers, ""],
  ];
  let body = `<text x="24" y="60" font-size="14" class="fade"><tspan fill="${C.green}">➜</tspan><tspan fill="${C.cyan}"> ~</tspan><tspan fill="${C.text}"> ./stats --user ${esc(login)}</tspan></text>`;
  rows.forEach(([k, v, note], i) => {
    const y = 92 + i * 24;
    body += `<g class="fade" style="animation-delay:${0.25 + i * 0.12}s">
<text x="24" y="${y}" font-size="14" fill="${C.green}">${k}</text>
<text x="190" y="${y}" font-size="14" fill="${C.dim}">::</text>
<text x="220" y="${y}" font-size="14" font-weight="700" fill="${C.text}">${fmt(v)}</text>
<text x="290" y="${y}" font-size="12" fill="${C.dim}">${note ? "// " + note : ""}</text></g>`;
  });
  // streak panel
  const px = 520;
  body += `<g class="fade" style="animation-delay:1.2s">
<rect x="${px}" y="48" width="350" height="190" rx="8" fill="#010409" stroke="${C.border}" stroke-opacity=".3"/>
<text x="${px + 16}" y="72" font-size="12" fill="${C.dim}">── streak.log ─────────────────────────</text>
<text x="${px + 95}" y="140" text-anchor="middle" font-size="52" font-weight="800" fill="${C.green}">${s.current}</text>
<text x="${px + 95}" y="166" text-anchor="middle" font-size="12" fill="${C.text}">current streak</text>
<text x="${px + 95}" y="184" text-anchor="middle" font-size="11" fill="${C.dim}">days</text>
<line x1="${px + 175}" y1="92" x2="${px + 175}" y2="200" stroke="${C.grid}"/>
<text x="${px + 262}" y="140" text-anchor="middle" font-size="52" font-weight="800" fill="${C.cyan}">${s.longest}</text>
<text x="${px + 262}" y="166" text-anchor="middle" font-size="12" fill="${C.text}">longest streak</text>
<text x="${px + 262}" y="184" text-anchor="middle" font-size="11" fill="${C.dim}">days · last 12 months</text>
<text x="${px + 16}" y="224" font-size="12"><tspan fill="${C.green}">[ OK ]</tspan><tspan fill="${C.dim}"> synced daily via github actions </tspan><tspan fill="${C.green}" class="cursor">█</tspan></text>
</g>`;
  return frame(900, 262, `${login}@github: ~/stats`, body);
}

function langsCard(s) {
  let body = `<text x="24" y="60" font-size="14" class="fade"><tspan fill="${C.green}">➜</tspan><tspan fill="${C.cyan}"> ~</tspan><tspan fill="${C.text}"> du -sh ./languages/* | sort -rh</tspan></text>`;
  const max = Math.max(...s.topLangs.map((l) => l.pct), 1);
  s.topLangs.forEach((l, i) => {
    const y = 92 + i * 28, w = Math.max(4, (l.pct / max) * 520);
    body += `<g class="fade" style="animation-delay:${0.2 + i * 0.12}s">
<text x="24" y="${y}" font-size="14" fill="${C.text}">${esc(l.name)}</text>
<rect x="170" y="${y - 12}" width="540" height="14" rx="2" fill="${C.grid}"/>
<rect x="170" y="${y - 12}" width="${w.toFixed(1)}" height="14" rx="2" fill="${C.green}" fill-opacity="${(1 - i * 0.12).toFixed(2)}" class="grow" style="animation-delay:${0.3 + i * 0.12}s"/>
<text x="876" y="${y}" text-anchor="end" font-size="14" font-weight="700" fill="${C.green}">${l.pct.toFixed(1)}%</text></g>`;
  });
  const h = 92 + s.topLangs.length * 28;
  return frame(900, Math.max(h, 150), `${login}@github: ~/languages`, body);
}

function activityCard(s) {
  const days = s.recent, W = 900, H = 250, x0 = 60, x1 = W - 24, y0 = 60, y1 = H - 46;
  const max = Math.max(...days.map((d) => d.contributionCount), 1);
  const bw = (x1 - x0) / days.length;
  let body = `<text x="24" y="50" font-size="14"><tspan fill="${C.green}">➜</tspan><tspan fill="${C.cyan}"> ~</tspan><tspan fill="${C.text}"> git log --since="60 days ago" | ./plot</tspan></text>`;
  for (let k = 0; k <= 4; k++) {
    const y = y1 - ((y1 - y0 - 10) * k) / 4;
    body += `<line x1="${x0}" y1="${y.toFixed(1)}" x2="${x1}" y2="${y.toFixed(1)}" stroke="${C.grid}" stroke-dasharray="${k ? "2 4" : "0"}"/>
<text x="${x0 - 10}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="${C.dim}">${Math.round((max * k) / 4)}</text>`;
  }
  days.forEach((d, i) => {
    const h = ((y1 - y0 - 10) * d.contributionCount) / max;
    if (h > 0) body += `<rect x="${(x0 + i * bw + 1.5).toFixed(1)}" y="${(y1 - h).toFixed(1)}" width="${(bw - 3).toFixed(1)}" height="${h.toFixed(1)}" fill="${C.green}" fill-opacity="${(0.35 + 0.65 * d.contributionCount / max).toFixed(2)}" class="rise" style="animation-delay:${(i * 0.015).toFixed(2)}s"/>`;
  });
  const label = (i) => days[i].date.slice(5);
  [0, Math.floor(days.length / 2), days.length - 1].forEach((i, k) =>
    body += `<text x="${(x0 + i * bw + bw / 2).toFixed(1)}" y="${y1 + 20}" text-anchor="${["start", "middle", "end"][k]}" font-size="11" fill="${C.dim}">${label(i)}</text>`);
  const total = days.reduce((a, d) => a + d.contributionCount, 0);
  body += `<text x="${x1}" y="50" text-anchor="end" font-size="12" fill="${C.dim}">${total} contributions</text>`;
  return frame(W, H, `${login}@github: ~/activity`, body);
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
writeFileSync(`${outDir}/stats.svg`, statsCard(s));
writeFileSync(`${outDir}/languages.svg`, langsCard(s));
writeFileSync(`${outDir}/activity.svg`, activityCard(s));
console.log(`wrote stats.svg, languages.svg, activity.svg to ${outDir}`, { current: s.current, longest: s.longest });
