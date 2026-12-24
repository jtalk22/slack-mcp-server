<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Slack MCP Server — Catch up on Slack without reading it</title>
  <meta name="description" content="Catch up on Slack without reading it. Search DMs, follow threads, and draft replies from your AI client. Free, local, MIT-licensed, with {{SELF_HOSTED_TOOL_COUNT}} working tools.">
  <link rel="canonical" href="{{GITHUB_PAGES_ROOT}}/">
  <meta property="og:type" content="website">
  <meta property="og:title" content="Slack MCP Server — Ask what happened. Get receipts. Close the loop.">
  <meta property="og:description" content="Your Slack session, your AI client, {{SELF_HOSTED_TOOL_COUNT}} working tools. Try the interactive demo, then run the free local setup.">
  <meta property="og:url" content="{{GITHUB_PAGES_ROOT}}/">
  <meta property="og:image" content="{{SOCIAL_IMAGE_URL}}">
  <meta property="og:image:width" content="1280">
  <meta property="og:image:height" content="640">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="Catch up on Slack without reading it">
  <meta name="twitter:description" content="Ask what happened. Get receipts. Close the loop. Free local setup, with an interactive demo you can try first.">
  <meta name="twitter:image" content="{{SOCIAL_IMAGE_URL}}">
  <link rel="icon" href="{{ICON_URL}}" type="image/png">
  <style>
    {{FONT_FACES}}
    {{DESIGN_TOKENS}}

    * { box-sizing: border-box; }
    html { scroll-behavior: smooth; }
    body { margin: 0; background: var(--ink); color: var(--paper); font-family: var(--body); }
    a { color: inherit; }
    button { font: inherit; }
    .page { min-height: 100vh; overflow: hidden; }
    .frame { width: min(1440px, 100%); margin: 0 auto; padding-inline: clamp(20px, 4vw, 72px); }

    .site-header {
      height: 70px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      border-bottom: 1px solid var(--rule);
    }
    .brand { font-family: var(--mono); font-size: 13px; font-weight: 600; letter-spacing: .1em; text-decoration: none; text-transform: uppercase; }
    .brand span { color: var(--signal); }
    .nav { display: flex; gap: 22px; align-items: center; }
    .nav a { color: var(--muted); font-size: 14px; text-decoration: none; }
    .nav a:hover { color: var(--paper); }
    .nav .nav-cta { color: var(--paper); border-bottom: 1px solid var(--stamp); padding-bottom: 3px; }

    .hero {
      min-height: calc(100svh - 70px);
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(520px, 1fr);
      gap: clamp(34px, 5vw, 88px);
      align-items: center;
      padding-block: clamp(44px, 4vw, 64px);
    }
    .eyebrow { margin: 0 0 20px; color: var(--stamp); font-family: var(--mono); font-size: 12px; letter-spacing: .15em; text-transform: uppercase; }
    h1 { margin: 0; font-family: var(--display); font-size: clamp(40px, 4.2vw, 62px); font-weight: 500; letter-spacing: -.015em; line-height: 1.02; max-width: 780px; }
    h1 em { font-style: italic; color: var(--signal); }
    .hero-deck { margin: 28px 0 0; max-width: 690px; color: #c6c3ba; font-size: clamp(17px, 1.4vw, 21px); line-height: 1.55; }
    .hero-deck strong { color: var(--paper); font-weight: 600; }
    .command-row { margin-top: 34px; display: flex; align-items: stretch; max-width: 700px; }
    .command { min-width: 0; flex: 1; background: var(--surface); border: 1px solid var(--rule); padding: 17px 20px; color: var(--signal); font-family: var(--mono); font-size: clamp(13px, 1.2vw, 16px); overflow-x: auto; white-space: nowrap; }
    .copy { border: 1px solid var(--signal); background: var(--signal); color: #131208; padding: 0 22px; font-weight: 600; cursor: pointer; }
    .copy:hover { background: #ffc24d; }
    .hero-actions { display: flex; gap: 18px; align-items: center; margin-top: 22px; flex-wrap: wrap; }
    .button { display: inline-flex; align-items: center; justify-content: center; min-height: 45px; padding: 0 18px; border: 1px solid var(--paper); text-decoration: none; font-weight: 600; font-size: 14px; }
    .button.primary { background: var(--paper); color: #121212; }
    .text-link { color: var(--muted); font-size: 14px; text-decoration-color: var(--rule); text-underline-offset: 5px; }
    .client-rail { margin-top: 32px; color: #87847b; font-family: var(--mono); font-size: 11px; line-height: 1.8; text-transform: uppercase; letter-spacing: .05em; }
    .setup-note { margin: 18px 0 0; color: var(--muted); font-size: 13px; line-height: 1.6; max-width: 600px; }
    .setup-note strong { color: var(--paper); font-weight: 600; }
    .job-picker { margin-top: 34px; border: 1px solid var(--rule); padding: clamp(20px, 3vw, 30px); background: var(--surface); }
    .job-options { display: flex; flex-wrap: wrap; gap: 8px; }
    .job-option { min-height: 44px; padding: 10px 14px; border: 1px solid var(--rule); background: transparent; color: var(--muted); cursor: pointer; }
    .job-option[aria-pressed="true"] { color: var(--ink); background: var(--signal); border-color: var(--signal); }
    .job-prompt { margin: 24px 0; color: var(--paper); font-size: clamp(18px, 2vw, 22px); line-height: 1.55; }
    .job-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 18px; }
    .job-actions .copy { min-height: 44px; padding: 10px 18px; }
    .job-note { margin: 18px 0 0; color: var(--muted); font-size: 13px; line-height: 1.6; }
    a:focus-visible, button:focus-visible { outline: 2px solid var(--signal); outline-offset: 5px; }

    .proof { position: relative; border: 1px solid #38383e; background: linear-gradient(135deg, var(--desk-1), var(--desk-2), var(--desk-3)); padding: clamp(10px, 1vw, 16px); overflow: hidden; }
    .proof::after { content: ""; position: absolute; inset: 0; pointer-events: none; box-shadow: inset 0 0 0 1px rgba(255,255,255,.025); }
    .proof video { display: block; width: 100%; aspect-ratio: 16 / 9; object-fit: cover; background: var(--ink); }
    .proof-caption { display: flex; justify-content: space-between; gap: 18px; align-items: baseline; padding: 17px 8px 6px; }
    .proof-caption strong { font-family: var(--body); font-weight: 600; font-size: clamp(15px, 1.3vw, 19px); }
    .proof-caption span { color: var(--muted); font-family: var(--mono); font-size: 11px; text-align: right; }

    .trust { border-block: 1px solid var(--rule); }
    .trust-inner { min-height: 72px; display: grid; grid-template-columns: repeat(5, 1fr); align-items: center; }
    .trust a { min-height: 72px; display: flex; flex-direction: column; justify-content: center; padding: 0 18px; text-decoration: none; border-right: 1px solid var(--rule); }
    .trust a:first-child { border-left: 1px solid var(--rule); }
    .trust small { color: #838078; font-family: var(--mono); font-size: 9px; letter-spacing: .12em; text-transform: uppercase; }
    .trust strong { margin-top: 5px; font-size: 13px; font-weight: 600; }
    .trust strong.signal { color: var(--signal); }

    section { border-bottom: 1px solid var(--rule); }
    .section-grid { display: grid; grid-template-columns: 300px 1fr; gap: clamp(48px, 8vw, 140px); padding-block: clamp(80px, 10vw, 150px); }
    .section-index { color: var(--stamp); font-family: var(--mono); font-size: 11px; letter-spacing: .12em; }
    .section-label { margin: 13px 0 0; font-family: var(--body); font-size: 17px; font-weight: 600; }
    .section-copy h2 { margin: 0; max-width: 920px; font-family: var(--body); font-size: clamp(32px, 3.6vw, 52px); font-weight: 600; line-height: 1.08; letter-spacing: -.015em; }
    .section-copy > p { max-width: 820px; margin: 26px 0 0; color: #b1aea5; font-size: 18px; line-height: 1.65; }

    .outcome-flow { margin-top: 54px; display: grid; grid-template-columns: repeat(4, 1fr); border-block: 1px solid var(--rule); }
    .outcome { min-height: 190px; padding: 27px 20px; border-right: 1px solid var(--rule); }
    .outcome:last-child { border-right: 0; }
    .outcome .number { display: block; color: var(--paper); font-family: var(--mono); font-weight: 600; font-size: clamp(36px, 3.4vw, 56px); line-height: 1; letter-spacing: -.03em; }
    .outcome:nth-child(3) .number { color: var(--signal); }
    .outcome:nth-child(4) .number { color: var(--stamp); }
    .outcome p { margin: 18px 0 0; color: var(--muted); font-size: 14px; line-height: 1.5; }

    .systems { margin-top: 58px; border-top: 1px solid var(--rule); }
    .system { display: grid; grid-template-columns: 60px minmax(180px, .7fr) 1.3fr; gap: 25px; padding: 27px 0; border-bottom: 1px solid var(--rule); align-items: start; }
    .system .id { color: var(--signal); font-family: var(--mono); font-size: 11px; }
    .system h3 { margin: 0; font-family: var(--body); font-size: 20px; font-weight: 600; }
    .system p { margin: 0; color: var(--muted); line-height: 1.65; }

    .diagram { margin-top: 52px; width: 100%; height: auto; display: block; border: 1px solid var(--rule); border-radius: 22px; }
    .decision { margin-top: 44px; display: grid; grid-template-columns: 1fr 1fr; border: 1px solid var(--rule); }
    .path { padding: clamp(28px, 4vw, 54px); }
    .path + .path { border-left: 1px solid var(--rule); }
    .path small { color: var(--stamp); font-family: var(--mono); font-size: 10px; letter-spacing: .12em; }
    .path:nth-child(2) small { color: var(--signal); }
    .path h3 { margin: 14px 0 0; font-family: var(--body); font-size: clamp(24px, 2.4vw, 36px); font-weight: 600; letter-spacing: -.01em; }
    .path p { color: var(--muted); line-height: 1.65; }
    .path code { font-family: var(--mono); font-size: 0.92em; color: var(--paper); overflow-wrap: anywhere; }
    .path a { display: inline-block; margin-top: 12px; text-underline-offset: 5px; }

    .final { min-height: 70vh; display: flex; align-items: center; text-align: center; }
    .final-inner { width: 100%; padding-block: 100px; }
    .final h2 { margin: 0 auto; max-width: 1000px; font-family: var(--display); font-size: clamp(40px, 4.4vw, 66px); line-height: 1.02; letter-spacing: -.015em; font-weight: 500; }
    .final h2 span { color: var(--signal); }
    .final .command-row { margin-inline: auto; }

    footer { padding-block: 35px 50px; color: var(--muted); font-size: 13px; }
    .footer-row { display: flex; justify-content: space-between; gap: 24px; flex-wrap: wrap; }
    .footer-row nav { display: flex; gap: 18px; flex-wrap: wrap; }
    .footer-row a { text-underline-offset: 4px; }

    .reveal { opacity: 0; transform: translateY(18px); animation: reveal .65s ease forwards; }
    .hero-copy .reveal:nth-child(2) { animation-delay: .08s; }
    .hero-copy .reveal:nth-child(3) { animation-delay: .16s; }
    .hero-copy .reveal:nth-child(4) { animation-delay: .24s; }
    .proof.reveal { animation-delay: .2s; }
    @keyframes reveal { to { opacity: 1; transform: translateY(0); } }

    @media (max-width: 1040px) {
      .hero { grid-template-columns: 1fr; min-height: auto; }
      .hero-copy { max-width: 850px; }
      .proof { max-width: 900px; }
      .section-grid { grid-template-columns: 190px 1fr; }
      .trust-inner { grid-template-columns: repeat(3, 1fr); }
      .trust a:nth-child(4) { border-left: 1px solid var(--rule); }
    }

    @media (max-width: 700px) {
      .site-header { height: 58px; }
      .nav a:not(.nav-cta) { display: none; }
      .hero { min-height: auto; padding-block: 42px 55px; gap: 36px; }
      h1 { font-size: clamp(40px, 13vw, 66px); }
      .hero-deck { font-size: 17px; }
      .command-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; }
      .command { padding: 14px 13px; font-size: 11px; }
      .copy { padding-inline: 14px; }
      .proof video { aspect-ratio: 9 / 16; }
      .proof-caption { display: block; }
      .proof-caption span { display: block; margin-top: 6px; text-align: left; }
      .trust-inner { grid-template-columns: 1fr 1fr; }
      .trust a, .trust a:first-child, .trust a:nth-child(4) { border-left: 0; border-right: 1px solid var(--rule); }
      .section-grid { grid-template-columns: 1fr; gap: 35px; padding-block: 76px; }
      .outcome-flow { grid-template-columns: 1fr 1fr; }
      .outcome:nth-child(2) { border-right: 0; }
      .outcome:nth-child(-n+2) { border-bottom: 1px solid var(--rule); }
      .system { grid-template-columns: 36px 1fr; }
      .system p { grid-column: 2; }
      .decision { grid-template-columns: 1fr; }
      .path + .path { border-left: 0; border-top: 1px solid var(--rule); }
      .final { min-height: auto; }
      .final h2 { font-size: clamp(40px, 14vw, 66px); }
    }

    @media (prefers-reduced-motion: reduce) {
      html { scroll-behavior: auto; }
      .reveal { opacity: 1; transform: none; animation: none; }
    }
  </style>
</head>
<body>
  <div class="page">
    <header class="frame site-header">
      <a class="brand" href="{{GITHUB_REPO_URL}}">Slack MCP <span>/ local</span></a>
      <nav class="nav" aria-label="Primary navigation">
        <a href="#proof">Proof</a>
        <a href="#systems">Systems</a>
        <a href="#paths">Paths</a>
        <a class="nav-cta" href="{{SETUP_URL}}">Install</a>
      </nav>
    </header>

    <main>
      <div class="frame hero">
        <div class="hero-copy">
          <p class="eyebrow reveal">Catch up on Slack without reading it</p>
          <h1 class="reveal">Ask what happened.<br><em>Get receipts.</em><br>Close the loop.</h1>
          <p class="hero-deck reveal">Your AI client reads the DMs, follows the threads, and finds the answer buried three weeks back. <strong>{{SELF_HOSTED_TOOL_COUNT}} tools. Free, local, and yours.</strong></p>
          <div class="command-row reveal" aria-label="Install command">
            <code class="command">npx -y @jtalk22/slack-mcp --setup</code>
            <button class="copy" type="button" data-copy="npx -y @jtalk22/slack-mcp --setup">Copy</button>
          </div>
          <div class="hero-actions reveal">
            <a class="button primary" href="{{SETUP_URL}}">Install locally</a>
            <a class="button" href="public/demo-slack-mcp.html">Try interactive demo →</a>
          </div>
          <p class="setup-note reveal"><strong>macOS &amp; Windows:</strong> automatic setup from Slack Desktop or Chrome. <strong>Linux / OAuth:</strong> bring session tokens or a scoped Slack app. Node 22 or 24 recommended.</p>
          <p class="client-rail reveal">Claude Code · Claude Desktop · Cursor · Copilot · Windsurf · Gemini CLI · Codex CLI · any stdio MCP client</p>
        </div>

        <a class="proof reveal" href="public/demo-video.html" aria-label="Watch the 42-second Slack MCP proof reel">
          <video id="heroVideo" autoplay muted playsinline preload="metadata" poster="docs/images/demo-poster.png">
            <source src="docs/videos/slack-mcp-proof-42s.mp4" type="video/mp4">
            <source src="docs/videos/slack-mcp-proof-42s.webm" type="video/webm">
          </video>
          <div class="proof-caption">
            <strong>Tuesday, 9:07. Slack has already formed opinions.</strong>
            <span>47 → 1 → 0 · SAMPLE WORKSPACE</span>
          </div>
        </a>
      </div>

      <aside class="trust" aria-label="Project trust signals">
        <div class="frame trust-inner">
          <a href="{{NPM_URL}}"><small>npm</small><strong id="npmVersion">latest release</strong></a>
          <a href="{{NPM_URL}}"><small>distribution</small><strong id="npmDownloads">total downloads</strong></a>
          <a href="{{GITHUB_REPO_URL}}/actions/workflows/ci.yml"><small>build</small><strong class="signal">CI verified</strong></a>
          <a href="{{GITHUB_REPO_URL}}#provenance-dont-take-my-word-for-it"><small>supply chain</small><strong class="signal">provenance signed</strong></a>
          <a href="https://registry.modelcontextprotocol.io"><small>discovery</small><strong>MCP Registry</strong></a>
        </div>
      </aside>

      <section id="proof">
        <div class="frame section-grid">
          <div><span class="section-index">01 / OUTCOME</span><p class="section-label">What blew up overnight?</p></div>
          <div class="section-copy">
            <h2>Slack noise goes in. A prioritized operating brief comes out.</h2>
            <p>The agent inventories unread channels and DMs, retrieves the history that matters, finds buried details, and closes approved loops through real Slack tool calls.</p>
            <div class="job-picker" aria-label="Try a Slack job">
              <div class="job-options" role="group" aria-label="Choose a starter prompt">
                <button class="job-option" type="button" aria-pressed="true" data-job="morning">Morning catch-up</button>
                <button class="job-option" type="button" aria-pressed="false" data-job="search">Find a buried answer</button>
                <button class="job-option" type="button" aria-pressed="false" data-job="reply">Draft a reply</button>
              </div>
              <p class="job-prompt" id="jobPrompt" aria-live="polite">Catch me up on #engineering from the last 24 hours. Link the threads behind the decisions, blockers, and next actions.</p>
              <div class="job-actions">
                <button class="copy" id="copyJob" type="button" data-copy="Catch me up on #engineering from the last 24 hours. Link the threads behind the decisions, blockers, and next actions.">Copy prompt</button>
                <a class="text-link" href="public/demo-slack-mcp.html">Try the walkthrough →</a>
              </div>
              <p class="job-note">Paste a prompt into your connected agent, or explore the interactive demo with sample messages. The 47-message example below uses the same sample workspace.</p>
            </div>
            <div class="outcome-flow" aria-label="47 unread messages become one brief without opening Slack">
              <div class="outcome"><span class="number">47</span><p>unread messages competing for attention</p></div>
              <div class="outcome"><span class="number">4</span><p>conversations with work that actually matters</p></div>
              <div class="outcome"><span class="number">1</span><p>prioritized brief with owners, risks, and next actions</p></div>
              <div class="outcome"><span class="number">0</span><p>Slack tabs required to understand the morning</p></div>
            </div>
          </div>
        </div>
      </section>

      <section id="systems">
        <div class="frame section-grid">
          <div><span class="section-index">02 / SYSTEMS</span><p class="section-label">How it works.</p></div>
          <div class="section-copy">
            <h2>Built for the Slack session you actually have.</h2>
            <p>The local path combines browser-session extraction, a real credential lifecycle, full-fidelity Slack reads, guarded action tools, automation-ready output, and agent playbooks.</p>
            <div class="systems">
              <article class="system"><span class="id">01</span><h3>Browser-session engine</h3><p>Slack Desktop &amp; Chrome LevelDB, cookie SQLite + WAL, macOS Keychain &amp; Windows DPAPI, PBKDF2, and AES decryption—locally, with structured failure codes.</p></article>
              <article class="system"><span class="id">02</span><h3>Credential lifecycle</h3><p>Keychain-only storage, owner-only files, atomic writes, cross-process locks, health monitoring, refresh, and isolated workspace profiles.</p></article>
              <article class="system"><span class="id">03</span><h3>Full-fidelity reads</h3><p>DMs, channels, search, complete histories, threads, unread state, users, blocks, attachments, files, reactions, and metadata.</p></article>
              <article class="system"><span class="id">04</span><h3>Approved action</h3><p>Replies, reactions, and read-state changes with MCP destructive annotations so the client can gate workspace writes.</p></article>
              <article class="system"><span class="id">05</span><h3>Typed workflows</h3><p>Incident, executive, support, launch, and custom profiles that turn Slack into contract-shaped JSON rather than prompt-shaped glue.</p></article>
              <article class="system"><span class="id">06</span><h3>Agent playbooks</h3><p>SKILL.md playbooks for catch-up, profile setup, and safe sending, served as skills, resources, or prompts, only with their tools.</p></article>
            </div>
          </div>
        </div>
      </section>

      <section id="paths">
        <div class="frame section-grid">
          <div><span class="section-index">03 / ACCESS</span><p class="section-label">Two-rung step-up ladder.</p></div>
          <div class="section-copy">
            <h2>Local or hosted.</h2>
            <p><a href="https://docs.slack.dev/ai/slack-mcp-server/">Slack's official MCP server</a> is an app your workspace admin approves; use it when your organisation wants a sanctioned integration, and on Enterprise Grid. This project gives you a clear two-rung step-up ladder: start free locally while your laptop is open, and step up to Keep the Thread Cloud in one command when continuity and write governance must keep running while your laptop is closed.</p>
            <img class="diagram" src="docs/images/diagram-oauth-comparison.svg" alt="Two paths into Slack: a managed integration path and the local browser-session path">
            <div class="decision">
              <article class="path"><small>RUNG 1 · START FREE LOCALLY ($0 MIT)</small><h3>Move now.</h3><p><code>npx -y @jtalk22/slack-mcp</code> — instant on-demand Slack unreads, full threads, workspace search, local <code>slack_catch_me_up</code> profiles, and <code>--draft-writes</code> outbound staging while your laptop and MCP client stay open.</p><a href="{{SETUP_URL}}">Run local setup →</a></article>
              <article class="path"><small>RUNG 2 · KEEP THE THREAD CLOUD (FREE FOR A WEEK OF MORNINGS → $19 / $49 / $149)</small><h3>Have the brief waiting at 8am.</h3><p>What a closed laptop cannot do: 1-click read-only Slack sign-in (no bot to install by default; workspaces that require app approval may still ask an admin), an 8am morning note on what slipped, remembers promises and decisions for 365 days (Slack's free plan hides messages after 90 days), checks promises against Asana, Linear, or GitHub, 3–10 workspaces with isolated team queues, and Safeguard where a person approves AI posts in Slack (<code>[Approve &amp; Post]</code>).</p><p><strong>Carry local profiles over in 1 click:</strong> <code>npx -y @jtalk22/slack-mcp --cloud</code></p><a href="{{CANONICAL_SITE_URL}}/setup?from=cli&amp;utm_source=gh_pages&amp;utm_medium=web">Step up to Keep the Thread Cloud →</a></article>
            </div>
          </div>
        </div>
      </section>

      <section class="final">
        <div class="frame final-inner">
          <p class="eyebrow">If you can read it in Slack, your agent can work from it.</p>
          <h2>Make Slack useful.<br><span>Without living in it.</span></h2>
          <div class="command-row">
            <code class="command">npx -y @jtalk22/slack-mcp --setup</code>
            <button class="copy" type="button" data-copy="npx -y @jtalk22/slack-mcp --setup">Copy</button>
          </div>
        </div>
      </section>
    </main>

    <footer class="frame">
      <div class="footer-row">
        <span>MIT · not affiliated with Slack Technologies, Inc.</span>
        <nav aria-label="Footer links"><a href="{{GITHUB_REPO_URL}}">GitHub</a><a href="{{NPM_URL}}">npm</a><a href="{{SETUP_URL}}">Setup</a><a href="{{CANONICAL_SITE_URL}}">Hosted</a><a href="mailto:{{SUPPORT_EMAIL}}">Support</a></nav>
      </div>
    </footer>
  </div>

  <script>
    const DESKTOP_VIDEO = 'docs/videos/slack-mcp-proof-42s.mp4';
    const MOBILE_VIDEO = 'docs/videos/slack-mcp-proof-20s-vertical.mp4';
    const heroVideo = document.getElementById('heroVideo');

    if (window.matchMedia('(max-width: 700px)').matches) {
      heroVideo.querySelectorAll('source').forEach((source) => source.remove());
      heroVideo.src = MOBILE_VIDEO;
      heroVideo.load();
      heroVideo.play().catch(() => {});
    }

    const starterPrompts = {
      morning: 'Catch me up on #engineering from the last 24 hours. Link the threads behind the decisions, blockers, and next actions.',
      search: 'Find the latest deployment decision in #engineering. Link the original thread and explain what changed.',
      reply: 'Find the latest unanswered question in #engineering and draft a helpful reply. Wait for my approval before sending.',
    };
    document.querySelectorAll('[data-job]').forEach((button) => {
      button.addEventListener('click', () => {
        const prompt = starterPrompts[button.dataset.job];
        document.getElementById('jobPrompt').textContent = prompt;
        document.getElementById('copyJob').dataset.copy = prompt;
        document.querySelectorAll('[data-job]').forEach((option) => {
          option.setAttribute('aria-pressed', String(option === button));
        });
      });
    });

    document.querySelectorAll('[data-copy]').forEach((button) => {
      button.addEventListener('click', async () => {
        const previous = button.textContent;
        try {
          await navigator.clipboard.writeText(button.dataset.copy);
          button.textContent = 'Copied';
        } catch {
          button.textContent = 'Copy failed';
        }
        setTimeout(() => { button.textContent = previous; }, 1400);
      });
    });

    fetch('https://registry.npmjs.org/@jtalk22%2Fslack-mcp/latest')
      .then((response) => response.ok ? response.json() : Promise.reject(new Error('npm unavailable')))
      .then((data) => { document.getElementById('npmVersion').textContent = `v${data.version}`; })
      .catch(() => {});

    const downloadEnd = new Date().toISOString().slice(0, 10);
    fetch(`https://api.npmjs.org/downloads/point/2026-01-03:${downloadEnd}/%40jtalk22%2Fslack-mcp`)
      .then((response) => response.ok ? response.json() : Promise.reject(new Error('downloads unavailable')))
      .then((data) => { document.getElementById('npmDownloads').textContent = `${new Intl.NumberFormat('en').format(data.downloads)} downloads since Jan`; })
      .catch(() => {});
  </script>
</body>
</html>
