/* Projects view for the board: the hand-kept roadmap (roadmap.json on branch `roadmap`) and board-plan's plans in one
   page. Pure, like plans.js, and built on it: Projects.render(roadmap, plans) returns a string, Projects.css is the
   style it needs (board.css colour tokens). Reading order: where things stand, what waits on the owner (decisions from
   the roadmap plus plans that need an OK or a merge), then each project with its progress, its current and next step,
   the agent work inside it (plan cards from Plans.render) and a folded list of all its steps.
   roadmap.json: { updated, here, moves: [{what, why, link, url, project}],
                   projects: [{name, code, hue, goal, repos: [...], closed, stale, steps: [[status, what, note], ...]}] }
   It is built by tools/board-roadmap; `stale` is its sentence for a list that has fallen behind its repository.
   Step status: done | run | next | you | later. A plan belongs to the project that lists the plan's repository.
   Tested in headless Chrome by tools/test_projects_view.py. */
(function (root) {
  "use strict";
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const LABEL = { done: "Done", run: "Running", next: "Next", you: "Waiting on you", later: "Later" };
  const STATUS = (s) => (s in LABEL ? s : "later");
  const safeUrl = (u) => (u && /^https:\/\//.test(u) ? u : "");
  const repoOf = (p) => String(p.project || (p.repo ? String(p.repo).split("/").filter(Boolean).pop() : "") || "");
  const anchor = (p) => "plan-" + String(p.plan).replace(/[^A-Za-z0-9_-]/g, "-");
  const badge = (t) => `<span class="pj-badge pj-h${Number(t && t.hue) % 6 || 0}" aria-hidden="true">${esc(String((t && t.code) || "?").slice(0, 4))}</span>`;
  const dot = (s) => `<i class="pj-d-${STATUS(s)}"></i>`;

  function moves(road, plans, owner) {
    const out = [];
    plans.forEach((p) => {
      const t = owner(p), go = `<a href="#${anchor(p)}">Go to the plan →</a>`;
      if (p.status === "waiting_ok") out.push([t, "Plan", "Give your OK: " + (p.title || p.plan), "It needs a lot of compute, so it has not started.", go]);
      else if (p.status === "done" && safeUrl(p.pr_url) && p.pr_state !== "merged" && p.pr_state !== "closed") out.push([t, "Plan", "Read the report and merge: " + (p.title || p.plan), "Its checks passed.", go]);
    });
    (road.moves || []).forEach((m) => {
      const t = (road.projects || []).find((x) => x.code === m.project), u = safeUrl(m.url);
      out.push([t, "Decision", m.what, m.why, u ? `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(m.link || "Open")} →</a>` : ""]);
    });
    if (!out.length) return `<section class="pj-moves pj-clear"><h2>Your move</h2><p>Nothing waits on you.</p></section>`;
    return `<section class="pj-moves"><h2>Your move (${out.length})</h2><ol>${out.map(([t, kind, what, why, link]) =>
      `<li><div><span class="pj-top">${t ? badge(t) : ""}<span>${esc(t ? t.name + " · " : "")}${kind}</span></span>
        <span class="pj-what">${esc(what)}</span>${why ? `<small>${esc(why)}</small>` : ""}</div>${link}</li>`).join("")}</ol></section>`;
  }

  function nowThen(t) {
    if (t.closed) return `<div class="pj-now"><span class="pj-tag pj-t-done">Closed</span><span class="pj-then">${esc(t.closed)}</span></div>`;
    const steps = t.steps || [];
    let i = -1;
    ["you", "run", "next"].some((k) => (i = steps.findIndex((s) => s[0] === k)) >= 0);
    if (i < 0) return `<div class="pj-now"></div>`;
    const cur = steps[i], nx = steps.slice(i + 1).find((s) => s[0] !== "done");
    return `<div class="pj-now"><span class="pj-tag pj-t-${STATUS(cur[0])}">${cur[0] === "you" ? "Your move" : LABEL[STATUS(cur[0])]}</span><span>${esc(cur[1])}</span>${
      nx ? `<span class="pj-tag pj-t-then">Then</span><span class="pj-then">${esc(nx[1])}</span>` : ""}</div>`;
  }

  function work(mine) {
    if (!mine.length) return `<div class="pj-work"><h4>Agent work</h4><p class="pj-none">No plan is running or waiting in this project.</p></div>`;
    // the cards are drawn without their project name: the project is the box they sit in
    const cards = root.Plans.render(mine.map((p) => Object.assign({}, p, { project: "", repo: "" })))
      .replace(/<article class="pl-plan([^>]*) data-plan="([^"]*)"/g, (m, a, id) => `<article id="plan-${id.replace(/[^A-Za-z0-9_-]/g, "-")}" class="pl-plan${a} data-plan="${id}"`);
    return `<div class="pj-work"><h4>Agent work (${mine.length} ${mine.length === 1 ? "plan" : "plans"})</h4>${root.Plans.strip(mine)}${cards}</div>`;
  }

  function projectBox(t, mine) {
    const steps = t.steps || [], done = steps.filter((s) => s[0] === "done").length;
    return `<section class="pj-proj${t.closed ? " pj-closed" : ""}" data-project="${esc(t.code || t.name)}">
      <div class="pj-head"><h3>${badge(t)}<span>${esc(t.name)}</span></h3>
        <div class="pj-prog"><span class="pj-dots" role="img" aria-label="${done} of ${steps.length} steps done">${steps.map((s) => dot(s[0])).join("")}</span>
          <span class="pj-count">${done} of ${steps.length} steps done</span></div>${nowThen(t)}</div>
      ${t.stale ? `<p class="pj-stale" role="note"><i aria-hidden="true">!</i> ${esc(t.stale)}</p>` : ""}
      ${t.closed && !mine.length ? "" : work(mine)}
      <details class="pj-steps"><summary>All ${steps.length} steps of this project</summary>
        ${t.goal ? `<p class="pj-goal">Goal: ${esc(t.goal)}</p>` : ""}
        <ol>${steps.map((s) => `<li class="pj-is-${STATUS(s[0])}"><span class="pj-dots">${dot(s[0])}</span><span class="pj-st">${LABEL[STATUS(s[0])]}</span><span>${esc(s[1])}${
          s[2] ? ` <small>— ${esc(s[2])}</small>` : ""}</span></li>`).join("")}</ol></details>
    </section>`;
  }

  function render(road, plans) {
    road = road && typeof road === "object" ? road : {};
    plans = Array.isArray(plans) ? plans : [];
    const projects = Array.isArray(road.projects) ? road.projects : [];
    const owner = (p) => projects.find((t) => (t.repos || []).includes(repoOf(p)));
    const rank = (t) => (t.closed ? 3 : (t.steps || []).some((s) => s[0] === "you") || plans.some((p) => owner(p) === t && (p.status === "waiting_ok" || (p.status === "done" && safeUrl(p.pr_url) && p.pr_state !== "merged" && p.pr_state !== "closed"))) ? 0
      : (t.steps || []).some((s) => s[0] === "run") || plans.some((p) => owner(p) === t && p.status === "running") ? 1 : 2);
    const order = projects.map((t, i) => [rank(t), i, t]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[2]);
    const stray = plans.filter((p) => !owner(p));
    if (!projects.length && !plans.length) return `<p class="pj-none">No roadmap yet. Push a roadmap.json to the branch "roadmap" of agent-board.</p>`;
    return `${road.here ? `<p class="pj-here"><b>Where we are:</b> ${esc(road.here)}</p>` : ""}
      ${road.updated ? `<p class="pj-asof">Roadmap built from each project's own file and its pull requests; last changed ${esc(road.updated)}. Agent work is live.</p>` : ""}
      ${moves(road, plans, owner)}
      <div class="pj-legend" aria-label="Legend"><span><span class="pj-dots">${dot("done")}</span>Step done</span><span><span class="pj-dots">${dot("you")}</span>Waiting on you</span>
        <span><span class="pj-dots">${dot("run")}</span>Running</span><span><span class="pj-dots">${dot("next")}</span>Next</span><span><span class="pj-dots">${dot("later")}</span>Later</span></div>
      ${order.map((t) => projectBox(t, plans.filter((p) => owner(p) === t))).join("")}
      ${stray.length ? `<section class="pj-proj" data-project=""><div class="pj-head"><h3><span>Agent work outside the roadmap</span></h3></div>
        <div class="pj-work"><p class="pj-none">These plans run in a repository that no roadmap project lists.</p>${root.Plans.render(stray)
          .replace(/<article class="pl-plan([^>]*) data-plan="([^"]*)"/g, (m, a, id) => `<article id="plan-${id.replace(/[^A-Za-z0-9_-]/g, "-")}" class="pl-plan${a} data-plan="${id}"`)}</div></section>` : ""}`;
  }

  const css = `
  .pj { font-size: 16px; line-height: 1.5; max-width: 1000px; }
  .pj-here { font-size: 20px; line-height: 1.35; max-width: 60ch; margin: 0 0 4px; } .pj-asof { color: var(--muted); font-size: 14px; margin: 0 0 16px; }
  .pj-moves { background: var(--queue-bg); border: 1px solid var(--queue); border-left-width: 6px; border-radius: var(--radius); padding: 16px 20px 14px; margin-bottom: 22px; }
  .pj-moves h2 { margin: 0 0 8px; color: var(--queue); font-size: 14px; letter-spacing: .06em; text-transform: uppercase; }
  .pj-clear { background: var(--go-bg); border-color: var(--go); } .pj-clear h2 { color: var(--go); } .pj-clear p { margin: 0; }
  .pj-moves ol { list-style: none; counter-reset: m; margin: 0; padding: 0; }
  .pj-moves li { counter-increment: m; display: grid; grid-template-columns: 30px minmax(0, 1fr) auto; gap: 4px 12px; align-items: center; padding: 9px 0; border-top: 1px solid color-mix(in srgb, var(--queue) 25%, transparent); font-size: 17px; }
  .pj-moves li:first-child { border-top: 0; }
  .pj-moves li::before { content: counter(m); width: 28px; height: 28px; border-radius: 50%; background: var(--queue); color: var(--queue-bg); font-weight: 700; font-size: 15px; display: grid; place-items: center; }
  .pj-moves small { display: block; color: var(--muted); font-size: 14px; } .pj-what { display: block; }
  .pj-moves a { font-weight: 700; white-space: nowrap; color: var(--ink); padding: 8px 0; }
  .pj-top { display: flex; align-items: center; gap: 8px; margin-bottom: 3px; font-size: 14px; color: var(--muted); font-weight: 600; }
  .pj-badge { display: inline-grid; place-items: center; min-width: 42px; height: 26px; padding: 0 7px; border-radius: 7px; color: #fff; font-family: var(--mono); font-size: 13px; font-weight: 700; letter-spacing: .03em; flex: none; background: #495057; }
  .pj-h0 { background: #3b5bdb; } .pj-h1 { background: #0b7285; } .pj-h2 { background: #9c36b5; } .pj-h3 { background: #b54708; } .pj-h4 { background: #495057; } .pj-h5 { background: #a61e4d; }
  .pj-legend { display: flex; flex-wrap: wrap; gap: 6px 18px; color: var(--muted); font-size: 14px; margin: 0 0 10px; } .pj-legend > span { display: inline-flex; align-items: center; gap: 7px; }
  .pj-proj { background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius); margin-bottom: 18px; }
  .pj-head { display: grid; grid-template-columns: minmax(190px, 1.1fr) minmax(150px, .9fr) minmax(0, 2fr); gap: 6px 18px; align-items: center; padding: 16px 18px; }
  .pj-head h3 { font-size: 20px; line-height: 1.25; margin: 0; display: flex; align-items: center; gap: 10px; }
  .pj-prog { display: flex; flex-direction: column; gap: 5px; } .pj-count { color: var(--muted); font-size: 14px; font-variant-numeric: tabular-nums; }
  .pj-dots { display: inline-flex; gap: 5px; align-items: center; flex-wrap: wrap; }
  .pj-dots i { width: 14px; height: 14px; border-radius: 50%; border: 2px solid var(--hold); flex: none; }
  .pj-dots .pj-d-done { background: var(--go); border-color: var(--go); } .pj-dots .pj-d-run { background: var(--run); border-color: var(--run); }
  .pj-dots .pj-d-next { border-color: var(--accent); } .pj-dots .pj-d-you { background: var(--queue); border-color: var(--queue); border-radius: 2px; transform: rotate(45deg) scale(.9); }
  .pj-now { display: grid; grid-template-columns: 96px minmax(0, 1fr); gap: 3px 10px; align-items: baseline; }
  .pj-tag { justify-self: start; font-size: 12px; font-weight: 700; letter-spacing: .05em; text-transform: uppercase; white-space: nowrap; border-radius: 4px; padding: 2px 7px; }
  .pj-t-you { background: var(--queue); color: var(--queue-bg); } .pj-t-run { background: var(--run); color: var(--run-bg); } .pj-t-next { background: var(--accent-soft); color: var(--accent); }
  .pj-t-then, .pj-t-later { color: var(--muted); padding-left: 0; padding-right: 0; } .pj-t-done { background: var(--go-bg); color: var(--go); } .pj-then { color: var(--muted); font-size: 15px; }
  .pj-work { border-top: 1px solid var(--line); padding: 12px 18px 4px; background: var(--surface-2); }
  .pj-work h4 { font-size: 13px; letter-spacing: .05em; text-transform: uppercase; color: var(--muted); margin: 0 0 10px; }
  .pj-none { color: var(--muted); font-size: 15px; margin: 0 0 10px; }
  .pj-work .pl-strip { font-size: 14.5px; margin-bottom: 12px; } .pj-work .pl-plan { margin-bottom: 10px; } .pj-work .pl-plan:target { outline: 3px solid var(--accent); outline-offset: 2px; }
  .pj-steps { border-top: 1px solid var(--line); } .pj-steps > summary { cursor: pointer; padding: 10px 18px; font-weight: 600; color: var(--accent); }
  .pj-steps > summary:focus-visible, .pj-moves a:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; border-radius: 4px; }
  .pj-goal { color: var(--muted); font-size: 15px; margin: 0 18px 8px; }
  .pj-stale { margin: 0 18px 10px; padding: 8px 12px; border-radius: 8px; background: var(--queue-bg, #fff4d6); color: var(--ink); font-size: 14.5px; font-weight: 600; }
  .pj-stale i { display: inline-grid; place-items: center; width: 1.3em; height: 1.3em; border-radius: 50%; background: var(--queue, #8a5a00); color: var(--surface, #fff); font-style: normal; font-size: .85em; margin-right: 6px; } .pj-steps ol { list-style: none; margin: 0; padding: 0 18px 14px; }
  .pj-steps li { display: grid; grid-template-columns: 22px 120px minmax(0, 1fr); gap: 2px 8px; align-items: baseline; padding: 5px 0; font-size: 15px; }
  .pj-steps li .pj-dots { align-self: center; } .pj-st { color: var(--muted); font-size: 13.5px; } .pj-is-you .pj-st { color: var(--queue); font-weight: 700; }
  .pj-steps li small { color: var(--muted); font-size: 14px; }
  .pj-closed { background: transparent; } .pj-closed h3 { font-size: 17px; color: var(--muted); }
  @media (max-width: 760px) { .pj-head { grid-template-columns: minmax(0, 1fr); } .pj-moves li { grid-template-columns: 30px minmax(0, 1fr); } .pj-moves a { grid-column: 2; }
    .pj-steps li { grid-template-columns: 22px minmax(0, 1fr); } .pj-steps li > span:last-child { grid-column: 2; } .pj-here { font-size: 18px; } }`;

  root.Projects = { render, css };
})(typeof window !== "undefined" ? window : globalThis);
