/* Plan view for the board: turns board-plan state (one object per plan, as in state.json) into HTML.
   Pure: no fetch, no globals read. Plans.render(list) returns a string, grouped by project; Plans.bind(el, sendOk)
   wires the OK button to the page's way of sending it; Plans.strip(list) is the one-line count
   for the top of the page; Plans.css is the style both need (it uses the colour tokens of board.css).
   Reading order of a plan: title and status, one plain sentence saying what happened, the stages in order, the one
   thing to do. Everything else is folded. Plans that wait on the owner come first.
   Tested in headless Chrome by tools/test_plans_view.py. */
(function (root) {
  "use strict";
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  // group -> [label, colour tone, mark, rank]. The mark is a shape, so a status never depends on colour alone.
  const GROUP = { ok: ["Waits for your OK", "queue", "!", 0], merge: ["Ready for you", "go", "✓", 0],
                  stopped: ["Stopped by a check", "bad", "✗", 1], lead: ["With the lead", "pause", "…", 1],
                  running: ["Running", "run", "▶", 2], done: ["Finished", "go", "✓", 3], aborted: ["Aborted", "hold", "–", 4] };
  const STEP = { pending: ["not started", ""], running: ["running", "▶"], done: ["done", "✓"], failed: ["failed", "✗"],
                 needs_review: ["being reviewed", "…"], question: ["has a question", "?"] };
  const SHORT = { tests: "Tests", coder: "Code", review: "Review", "cross-review": "2nd opinion" };
  const LONG = { tests: "Tests, written by a separate worker", coder: "Code", review: "Lead's review and report", cmd: "Command",
                 "cross-review": "Second opinion from another model family" };
  const secs = (n) => (n == null ? "" : n < 90 ? `${n} s` : `${Math.round(n / 60)} min`);
  const last = (step) => (step.tries || [])[(step.tries || []).length - 1] || {};
  const safeUrl = (u) => (u && /^https:\/\//.test(u) ? u : "");

  function group(st) {
    if (st.status === "waiting_ok") return "ok";
    // A finished plan waits for the owner only while its pull request is open; merged or closed, it is simply finished.
    if (st.status === "done") return safeUrl(st.pr_url) && st.pr_state !== "merged" && st.pr_state !== "closed" ? "merge" : "done";
    if (st.status === "needs_lead") return (st.steps || []).some((s) => s.status === "failed") ? "stopped" : "lead";
    return st.status === "running" ? "running" : st.status === "aborted" ? "aborted" : "lead";
  }

  // One plain sentence: what happened, in words the owner does not have to decode.
  function say(st, g) {
    const steps = st.steps || [];
    if (g === "ok") return `Not started. It needs a lot of compute: ${((st.gate || {}).why || []).join("; ") || "see the proposal"}.`;
    if (g === "merge" || g === "done") {
      const coders = steps.filter((s) => s.kind === "coder");
      const passed = coders.map((s) => /(\d+) passed/.exec((last(s).green || {}).last || "")).filter(Boolean).reduce((a, m) => a + Number(m[1]), 0);
      const tries = coders.reduce((a, s) => Math.max(a, (s.tries || []).length), 0);
      const how = passed ? `All ${passed} checks passed${tries > 1 ? ` after ${tries} tries` : " on the first try"}.` : "Every step finished.";
      return g === "merge" ? `${how} Read the report, then merge.` : how;
    }
    if (g === "stopped") {
      const f = steps.find((s) => s.status === "failed") || {}, t = last(f), n = (f.tries || []).length;
      let why = "A step failed.";
      if (t.red && t.red.verdict !== "OK") why = "The new tests already passed before any code was written, so they prove nothing. They were refused.";
      else if (t.scope && t.scope !== "OK") why = `The worker changed a file it was not allowed to touch (${String(t.scope).replace(/^FAIL:\s*/, "")}). The change was refused.`;
      else if (t.green && t.green.verdict !== "OK") why = `The code still failed the tests after ${n} ${n === 1 ? "try" : "tries"}.`;
      else if (f.kind === "cmd" && t.exit != null) why = `A command failed (exit ${t.exit}).`;
      return `${why} Nothing was merged; the lead decides what happens next.`;
    }
    if (g === "lead") {
      const q = steps.find((s) => s.status === "question");
      return q ? `A worker asked the lead a question: ${q.question || ""}` : "The work passed its checks. The lead is reviewing it and writing your report.";
    }
    if (g === "running") {
      const r = steps.find((s) => s.status === "running");
      return r ? `Working on: ${(LONG[r.kind] || r.id).toLowerCase()}.` : "Running.";
    }
    return "Stopped by the lead. Nothing was merged.";
  }

  const stage = (s) => {
    const [word, mark] = STEP[s.status] || [s.status, ""];
    return `<li class="pl-stage pl-s-${esc(s.status)}" data-step="${esc(s.id)}" data-status="${esc(s.status)}"><i aria-hidden="true">${mark}</i><span>${esc(SHORT[s.kind] || s.id)}</span><small>${esc(word)}</small></li>`;
  };

  function action(st, g) {
    // The OK button asks once more before it sends; Plans.bind wires it to whatever the page uses to send the OK.
    if (g === "ok") return `<div class="pl-act" data-pl-ok="${esc(st.plan)}" data-job="${esc(st.job || "")}">
        <button type="button" class="pl-btn" data-pl-act="ask">Give my OK</button>
        <span class="pl-confirm" hidden>Start it now? <button type="button" class="pl-btn" data-pl-act="ok">Yes, start it</button>
          <button type="button" class="pl-btn pl-btn-2" data-pl-act="cancel">Cancel</button></span>
        <span class="pl-sent" role="status"></span>
        <span class="pl-alt">or run <code>board-plan ok ${esc(st.plan)}</code></span></div>`;
    if (g === "merge") return `<div class="pl-act"><a class="pl-btn" href="${esc(safeUrl(st.pr_url))}" target="_blank" rel="noopener">Open the pull request</a></div>`;
    return "";
  }

  // The owner's own controls, inside the fold so they are never pressed by accident: Stop for any plan that has not
  // ended, and Send back with a note when a step waits for a decision. Both ask once more before they send.
  function control(st, g) {
    if (g === "merge" || g === "done" || g === "aborted" || !st.job) return "";
    const wait = st.status === "needs_lead" && (st.steps || []).find((x) => ["needs_review", "failed", "question"].includes(x.status));
    const back = wait ? `<button type="button" class="pl-btn pl-btn-2" data-pl-act="back-ask">Send it back with a note</button>
        <span class="pl-back" hidden><label>What should change? <textarea rows="2" maxlength="500"></textarea></label>
          <button type="button" class="pl-btn" data-pl-act="back">Send back</button>
          <button type="button" class="pl-btn pl-btn-2" data-pl-act="call-cancel">Cancel</button></span>` : "";
    return `<h4 class="pl-sec">Your controls</h4>
      <div class="pl-act pl-ctl" data-pl-call="${esc(st.plan)}" data-job="${esc(st.job)}" data-step="${esc(wait ? wait.id : "")}">${back}
        <button type="button" class="pl-btn pl-btn-2" data-pl-act="stop-ask">Stop this plan</button>
        <span class="pl-stop" hidden>Stop it for good? Nothing gets merged. <button type="button" class="pl-btn pl-btn-warn" data-pl-act="stop">Yes, stop it</button>
          <button type="button" class="pl-btn pl-btn-2" data-pl-act="call-cancel">Cancel</button></span>
        <span class="pl-sent" role="status"></span></div>`;
  }

  // The lead's proposal and report are plain text with headings in capitals, "- " lists and "|" tables.
  function inline(s) { return esc(s).replace(/`([^`]+)`/g, "<code>$1</code>"); }
  function prose(text) {
    const out = []; let para = [], list = [], rows = [];
    const flush = () => {
      if (para.length) out.push(`<p>${para.map(inline).join(" ")}</p>`);
      if (list.length) out.push(`<ul>${list.map((l) => `<li>${inline(l)}</li>`).join("")}</ul>`);
      if (rows.length) {
        const cells = (r) => r.replace(/^\s*\||\|\s*$/g, "").split("|").map((c) => c.trim());
        const body = rows.filter((r) => !/^\s*\|[\s:|-]+\|\s*$/.test(r));
        out.push(`<div class="pl-scroll"><table><thead><tr>${cells(body[0]).map((c) => `<th>${inline(c)}</th>`).join("")}</tr></thead><tbody>${
          body.slice(1).map((r) => `<tr>${cells(r).map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`);
      }
      para = []; list = []; rows = [];
    };
    String(text || "").split("\n").forEach((raw) => {
      const line = raw.trim();
      if (!line) return flush();
      if (/^[A-Z][A-Z ,'-]{3,}$/.test(line)) { flush(); out.push(`<h4>${esc(line.charAt(0) + line.slice(1).toLowerCase())}</h4>`); }
      else if (line.startsWith("|")) { if (para.length || list.length) flush(); rows.push(line); }
      else if (line.startsWith("- ")) { if (para.length || rows.length) flush(); list.push(line.slice(2)); }
      else if (list.length && /^\s/.test(raw)) list[list.length - 1] += " " + line;
      else { if (list.length || rows.length) flush(); para.push(line); }
    });
    flush();
    return `<div class="pl-prose">${out.join("")}</div>`;
  }

  function checks(step) {
    const t = last(step), out = [];
    if (t.red) out.push([t.red.verdict === "OK", t.red.verdict === "OK" ? "Failed before the change, as it must" : "Passed before the change: tests refused"]);
    if (t.scope) out.push([t.scope === "OK", t.scope === "OK" ? "Changed only its allowed files" : "Changed files outside its scope"]);
    if (t.green) out.push([t.green.verdict === "OK", t.green.verdict === "OK" ? `Hidden tests passed: ${t.green.last || ""}` : "Hidden tests failed"]);
    if (step.kind === "cmd" && t.exit != null) out.push([!!t.ok, `Exit ${t.exit}`]);
    return out.map(([ok, text]) => `<li class="${ok ? "pl-ok" : "pl-no"}">${ok ? "✓" : "✗"} ${esc(text)}</li>`).join("");
  }
  // What a plan used, per worker: tokens the workers reported themselves, and Claude Code's list-price figure where
  // it gives one (on a subscription that is a measure of size, not a bill).
  const kilo = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
  function usage(st) {
    const by = {};
    (st.steps || []).forEach((s) => (s.tries || []).forEach((t) => {
      const u = t.usage || {};
      if (!u.tokens) return;
      const w = by[s.worker || "?"] || (by[s.worker || "?"] = { tokens: 0, usd: 0 });
      w.tokens += u.tokens; w.usd += u.usd || 0;
    }));
    return Object.keys(by).sort().map((w) => `${w} ${kilo(by[w].tokens)} tokens${by[w].usd ? ` ($${by[w].usd.toFixed(2)} at list price)` : ""}`).join(", ");
  }
  function stepRow(step) {
    const tries = step.tries || [], time = tries.reduce((a, t) => a + (t.seconds || 0), 0);
    const tok = tries.reduce((a, t) => a + ((t.usage || {}).tokens || 0), 0);
    const meta = [step.worker, tries.length ? `${tries.length} ${tries.length === 1 ? "try" : "tries"}` : "", tries.length ? secs(time) : "", tok ? `${kilo(tok)} tokens` : ""].filter(Boolean).join(" · ");
    return `<li><b>${esc(LONG[step.kind] || step.kind)}</b> <span class="pl-meta">${esc((STEP[step.status] || [step.status])[0])}${meta ? " · " + esc(meta) : ""}</span>
      <ul class="pl-checks">${checks(step)}</ul>${step.status === "question" && step.question ? `<div class="pl-ask">Asks: ${esc(step.question)}</div>` : ""}</li>`;
  }

  function planCard(st) {
    const g = group(st), [label, tone, mark] = GROUP[g], steps = st.steps || [];
    const done = steps.filter((s) => s.status === "done").length;
    const events = (st.events || []).slice(-3).map((e) => `<li><span class="pl-mono">${esc(String(e.at || "").slice(11, 16))}</span> ${esc(e.text)}</li>`).join("");
    const how = `<ol class="pl-rows">${steps.map(stepRow).join("")}</ol>
      <p class="pl-meta">Plan <span class="pl-mono">${esc(st.plan)}</span> · ${done} of ${steps.length} steps done · lead turns: ${esc(st.lead_turns ?? 0)}</p>
      ${usage(st) ? `<p class="pl-meta pl-used">Used: ${esc(usage(st))}</p>` : ""}
      ${events ? `<ul class="pl-events">${events}</ul>` : ""}`;
    const fold = (title, body) => `<details class="pl-fold"><summary>${esc(title)}</summary>${body}</details>`;
    // What the owner most likely wants is shown directly inside the fold; the rest is one click further.
    const main = g === "merge" || g === "done" ? "report" : g === "ok" ? "proposal" : "how";
    const parts = [];
    if (st.report) parts.push(main === "report" ? `<h4 class="pl-sec">Report for you</h4>${prose(st.report)}` : fold("Report for you", prose(st.report)));
    if (st.proposal) parts.push(main === "proposal" ? `<h4 class="pl-sec">Proposal: what will be built and how it is tested</h4>${prose(st.proposal)}`
                                                     : fold("Proposal: what will be built and how it is tested", prose(st.proposal)));
    parts.push(main === "how" ? `<h4 class="pl-sec">How each step went</h4>${how}` : fold("How each step went", how));
    // Folded by default, so every plan fits on the first screen; the label says what is inside.
    const more = main === "report" && st.report ? "Read the report" : main === "proposal" && st.proposal ? "Read the proposal" : "Show details";
    return `<article class="pl-plan pl-t-${tone}" data-plan="${esc(st.plan)}" data-status="${esc(st.status)}" data-group="${g}">
      <header><h3>${esc(st.title || st.plan)}</h3><span class="pl-pill"><i aria-hidden="true">${mark}</i> ${esc(label)}</span></header>
      <p class="pl-say">${esc(say(st, g))}</p>
      <ol class="pl-line" aria-label="Stages">${steps.map(stage).join("")}</ol>
      ${action(st, g)}
      <details class="pl-more"><summary>${esc(more)}</summary>${parts.join("")}${control(st, g)}</details>
    </article>`;
  }

  function sorted(plans) {
    return (plans || []).slice().sort((a, b) => GROUP[group(a)][3] - GROUP[group(b)][3] || String(b.submitted || "").localeCompare(String(a.submitted || "")));
  }
  // A project is the repository a plan works in. Its badge is a short code plus one of six colours, both derived
  // from the name, so the same project looks the same wherever it appears. The name is always written out too.
  const project = (st) => String(st.project || (st.repo ? String(st.repo).split("/").filter(Boolean).pop() : "") || "");
  function badge(name) {
    const words = String(name).split(/[^A-Za-z0-9]+/).filter(Boolean);
    const code = (words.length > 1 ? words.map((w) => w[0]).join("") : String(name).replace(/[^A-Za-z0-9]/g, "")).slice(0, 3).toUpperCase() || "?";
    let h = 0; for (const c of String(name)) h = (h * 31 + c.codePointAt(0)) % 9973;
    return `<span class="pl-badge pl-h${h % 6}" aria-hidden="true">${esc(code)}</span>`;
  }
  function render(plans) {
    const list = sorted(plans);
    if (!list.length) return `<p class="pl-none">No plans yet.</p>`;
    if (!list.some(project)) return list.map(planCard).join("");
    const groups = new Map();                                   // in the order of the sorted list: most urgent project first
    list.forEach((st) => { const k = project(st) || "No project"; groups.set(k, (groups.get(k) || []).concat([st])); });
    return [...groups].map(([name, items]) => `<section class="pl-proj" data-project="${esc(name)}">
      <h2>${badge(name)}<span>${esc(name)}</span><small>${items.length} ${items.length === 1 ? "plan" : "plans"}</small></h2>
      ${items.map(planCard).join("")}</section>`).join("");
  }
  function bindCalls(root, sendCall) {
    root.addEventListener("click", (e) => {
      const b = e.target.closest("[data-pl-act]"), box = b && b.closest("[data-pl-call]");
      if (!box) return;
      const q = (sel) => box.querySelector(sel), sent = q(".pl-sent"), act = b.dataset.plAct;
      const asks = [...box.querySelectorAll('[data-pl-act="back-ask"], [data-pl-act="stop-ask"]')];
      const open = (el) => { asks.forEach((x) => { x.hidden = true; }); el.hidden = false; sent.textContent = ""; };
      const close = () => { [q(".pl-back"), q(".pl-stop")].forEach((x) => { if (x) x.hidden = true; }); asks.forEach((x) => { x.hidden = false; }); };
      const send = (call, doing, done) => {
        close(); sent.textContent = doing;
        Promise.resolve().then(() => sendCall({ plan: box.dataset.plCall, job: box.dataset.job, ...call }))
          .then((msg) => { sent.textContent = msg || done; }, (err) => { sent.textContent = "Could not send it: " + ((err && err.message) || err); });
      };
      if (act === "back-ask") { open(q(".pl-back")); q("textarea").focus(); }
      else if (act === "stop-ask") { open(q(".pl-stop")); q('[data-pl-act="stop"]').focus(); }
      else if (act === "call-cancel") close();
      else if (act === "stop") send({ verdict: "abort" }, "Stopping…", "Stop sent. The plan ends within a few seconds.");
      else if (act === "back") {
        const note = q("textarea").value.trim();
        if (!note) { sent.textContent = "Write what should change first."; q("textarea").focus(); return; }
        send({ verdict: "redo", step: box.dataset.step, note }, "Sending it back…", "Sent back. The worker tries again with your note.");
      }
    });
  }
  function bind(root, sendOk, sendCall) {
    if (sendCall) bindCalls(root, sendCall);
    root.addEventListener("click", (e) => {
      const b = e.target.closest("[data-pl-act]"), box = b && b.closest("[data-pl-ok]");
      if (!box) return;
      const ask = box.querySelector('[data-pl-act="ask"]'), conf = box.querySelector(".pl-confirm"), sent = box.querySelector(".pl-sent");
      const act = b.dataset.plAct;
      if (act === "ask") { ask.hidden = true; conf.hidden = false; sent.textContent = ""; conf.querySelector('[data-pl-act="ok"]').focus(); }
      else if (act === "cancel") { conf.hidden = true; ask.hidden = false; ask.focus(); }
      else if (act === "ok") {
        conf.hidden = true; sent.textContent = "Sending your OK…";
        Promise.resolve().then(() => sendOk({ plan: box.dataset.plOk, job: box.dataset.job }))
          .then((msg) => { sent.textContent = msg || "OK sent. The plan starts within a few seconds."; },
                (err) => { sent.textContent = "Could not send the OK: " + ((err && err.message) || err); ask.hidden = false; });
      }
    });
  }
  function strip(plans) {
    const n = {}; (plans || []).forEach((p) => { const g = group(p); n[g] = (n[g] || 0) + 1; });
    const text = { merge: "ready for you", ok: (k) => (k === 1 ? "waits for your OK" : "wait for your OK"), stopped: "stopped by a check",
                   lead: "with the lead", running: "running", done: "finished", aborted: "aborted" };
    const items = Object.keys(text).filter((g) => n[g]).map((g) => {
      const [, tone, mark] = GROUP[g], t = typeof text[g] === "function" ? text[g](n[g]) : text[g];
      return `<li class="pl-t-${tone}"><i aria-hidden="true">${mark}</i><b>${n[g]}</b> ${esc(t)}</li>`;
    });
    return items.length ? `<ul class="pl-strip">${items.join("")}</ul>` : "";
  }
  function summary(plans) {
    const c = { waiting_ok: 0, running: 0, needs_lead: 0, done: 0, aborted: 0 };
    (plans || []).forEach((p) => { if (p.status in c) c[p.status] += 1; });
    return c;
  }

  const css = `
  .pl-t-queue { --t: var(--queue); --t-bg: var(--queue-bg); } .pl-t-go { --t: var(--go); --t-bg: var(--go-bg); }
  .pl-t-bad { --t: var(--bad); --t-bg: var(--bad-bg); } .pl-t-pause { --t: var(--pause); --t-bg: var(--pause-bg); }
  .pl-t-run { --t: var(--run); --t-bg: var(--run-bg); } .pl-t-hold { --t: var(--hold); --t-bg: var(--hold-bg); }
  .pl-strip { list-style: none; margin: 0 0 18px; padding: 0; display: flex; flex-wrap: wrap; gap: 8px; font-size: 16px; }
  .pl-strip li { background: var(--t-bg); color: var(--t); border-radius: 999px; padding: 6px 14px; display: inline-flex; align-items: center; gap: 7px; }
  .pl-strip i, .pl-pill i, .pl-stage i { font-style: normal; font-weight: 700; }
  .pl-strip b { font-variant-numeric: tabular-nums; }
  .pl-plan { background: var(--surface); border: 1px solid var(--line); border-left: 5px solid var(--t); border-radius: var(--radius); padding: 16px 18px 12px; margin-bottom: 14px; font-size: 15px; line-height: 1.5; }
  .pl-plan header { display: flex; flex-wrap: wrap; gap: 8px 12px; align-items: center; justify-content: space-between; }
  .pl-plan h3 { font-size: 19px; line-height: 1.25; margin: 0; }
  .pl-pill { font-size: 13px; font-weight: 700; padding: 4px 11px; border-radius: 999px; white-space: nowrap; color: var(--t); background: var(--t-bg); }
  .pl-say { margin: 6px 0 12px; font-size: 16px; max-width: 72ch; }
  .pl-line { list-style: none; margin: 0 0 12px; padding: 0; display: flex; flex-wrap: wrap; gap: 6px 0; }
  .pl-stage { display: inline-flex; align-items: center; gap: 7px; font-weight: 600; color: var(--muted); }
  .pl-stage + .pl-stage::before { content: ""; width: 28px; height: 2px; background: var(--line); margin: 0 10px; }
  .pl-stage i { width: 24px; height: 24px; border-radius: 50%; display: inline-grid; place-items: center; font-size: 13px; border: 2px solid var(--line); background: var(--surface); }
  .pl-stage small { font-weight: 400; font-size: 13px; }
  .pl-s-done { color: var(--ink); } .pl-s-done i { background: var(--go); border-color: var(--go); color: var(--surface); }
  .pl-s-failed { color: var(--bad); } .pl-s-failed i { background: var(--bad); border-color: var(--bad); color: var(--surface); }
  .pl-s-running, .pl-s-needs_review, .pl-s-question { color: var(--ink); }
  .pl-s-running i { border-color: var(--run); color: var(--run); } .pl-s-needs_review i, .pl-s-question i { border-color: var(--pause); color: var(--pause); }
  .pl-s-done small { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .pl-act { margin: 0 0 12px; display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  .pl-act code, .pl-mono, .pl-prose code { font-family: var(--mono); font-size: .9em; }
  .pl-act code { background: var(--surface-2); border: 1px solid var(--line); border-radius: 6px; padding: 5px 9px; }
  .pl-btn { display: inline-block; background: var(--accent); color: var(--surface); font-weight: 700; text-decoration: none; border-radius: 8px; padding: 9px 16px; min-height: 40px; }
  .pl-btn { border: 0; font: inherit; font-weight: 700; cursor: pointer; }
  .pl-btn:hover { filter: brightness(1.1); }
  .pl-btn-2 { background: transparent; color: var(--ink); box-shadow: inset 0 0 0 1.5px var(--line); }
  .pl-workers { grid-column: 1 / -1; display: flex; flex-wrap: wrap; gap: 4px 12px; align-items: baseline; font-size: 13.5px; color: var(--muted); }
  .pl-workers b { color: var(--ink); font-weight: 700; } .pl-wk i { font-style: normal; font-weight: 700; } .pl-wk.pl-no { font-weight: 600; }
  .pl-btn-warn { background: var(--bad, #b42318); color: var(--surface, #fff); }
  .pl-ctl { margin-top: 4px; } .pl-stop, .pl-back { display: inline-flex; flex-wrap: wrap; gap: 8px; align-items: flex-end; font-weight: 600; }
  .pl-stop[hidden], .pl-back[hidden], .pl-ctl .pl-btn[hidden] { display: none; }
  .pl-back label { display: grid; gap: 4px; flex: 1 1 260px; } .pl-back textarea { font: inherit; font-weight: 400; padding: 8px; border-radius: 8px;
    border: 1.5px solid var(--line); background: var(--surface); color: var(--ink); min-height: 44px; }
  .pl-plan [hidden] { display: none; }
  .pl-confirm { display: inline-flex; flex-wrap: wrap; gap: 8px; align-items: center; font-weight: 600; }
  .pl-sent:not(:empty) { font-weight: 600; } .pl-alt { color: var(--muted); font-size: 13.5px; margin-left: auto; }
  .pl-proj { margin-bottom: 26px; }
  .pl-proj > h2 { display: flex; align-items: center; gap: 10px; font-size: 20px; letter-spacing: 0; text-transform: none; color: var(--ink); margin: 0 0 10px; padding-bottom: 8px; border-bottom: 2px solid var(--line); }
  .pl-proj > h2 small { color: var(--muted); font-size: 14px; font-weight: 400; }
  .pl-badge { display: inline-grid; place-items: center; min-width: 38px; height: 28px; padding: 0 7px; border-radius: 7px; color: #fff; font-family: var(--mono); font-size: 13px; font-weight: 700; letter-spacing: .03em; background: #495057; }
  .pl-h0 { background: #3b5bdb; } .pl-h1 { background: #0b7285; } .pl-h2 { background: #9c36b5; } .pl-h3 { background: #b54708; } .pl-h4 { background: #495057; } .pl-h5 { background: #a61e4d; }
  .pl-more { border-top: 1px solid var(--line); padding-top: 8px; }
  .pl-more > summary, .pl-fold > summary { cursor: pointer; font-weight: 600; padding: 4px 0; color: var(--accent); }
  .pl-fold { border-top: 1px solid var(--line); margin-top: 10px; padding-top: 6px; }
  .pl-plan summary:focus-visible, .pl-btn:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; border-radius: 4px; }
  .pl-sec { font-size: 13px; letter-spacing: .05em; text-transform: uppercase; color: var(--muted); margin: 12px 0 0; }
  .pl-prose { max-width: 76ch; } .pl-prose h4 { font-size: 16px; margin: 16px 0 4px; } .pl-prose p { margin: 0 0 8px; }
  .pl-prose ul { margin: 0 0 8px; padding-left: 20px; }
  .pl-scroll { overflow-x: auto; margin: 4px 0 10px; }
  .pl-prose table { border-collapse: collapse; font-size: 14px; } .pl-prose th, .pl-prose td { text-align: left; vertical-align: top; padding: 6px 12px 6px 0; border-bottom: 1px solid var(--line); }
  .pl-prose th { color: var(--muted); font-weight: 600; }
  .pl-rows { margin: 8px 0; padding-left: 20px; } .pl-rows > li { margin-bottom: 8px; }
  .pl-meta { color: var(--muted); font-size: 13.5px; }
  .pl-checks { list-style: none; margin: 2px 0 0; padding: 0; font-size: 14px; }
  .pl-ok { color: var(--go); } .pl-no { color: var(--bad); }
  .pl-ask { background: var(--queue-bg); color: var(--queue); border-radius: 8px; padding: 8px 11px; margin-top: 6px; }
  .pl-events { list-style: none; margin: 6px 0 0; padding: 0; color: var(--muted); font-size: 13.5px; }
  .pl-none { color: var(--muted); }
  @media (max-width: 560px) { .pl-line { gap: 8px 16px; } .pl-stage + .pl-stage::before { display: none; } .pl-plan { padding: 14px 14px 10px; } }`;

  // Whether workers can run on a machine (board-sync publishes it from `board-plan health`): one short line for the
  // machine's card. Each item has a mark and a word, and a problem carries what to do about it.
  function workers(w) {
    if (!w || typeof w !== "object") return "";
    const NAME = { claude: "Claude", codex: "Codex", docker: "Docker", github: "GitHub sign-in" };
    const items = Object.keys(NAME).filter((k) => w[k] && typeof w[k] === "object").map((k) => {
      const ok = !!w[k].ok;
      return `<span class="pl-wk ${ok ? "pl-ok" : "pl-no"}" title="${esc(w[k].note || "")}"><i aria-hidden="true">${ok ? "✓" : "✗"}</i> ${NAME[k]}${ok ? "" : `: ${esc(w[k].note || "not working")}`}</span>`;
    });
    return items.length ? `<div class="pl-workers" data-workers-ok="${items.length && !/pl-no/.test(items.join("")) ? "yes" : "no"}"><b>Workers</b> ${items.join(" ")}</div>` : "";
  }
  root.Plans = { render, strip, summary, bind, badge, workers, css };
})(typeof window !== "undefined" ? window : globalThis);
