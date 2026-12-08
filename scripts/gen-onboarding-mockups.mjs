#!/usr/bin/env node
/**
 * Generates onboarding screen mockups as PNGs using Playwright.
 * Run: node scripts/gen-onboarding-mockups.mjs
 * Output: store/ios/onboarding/*.png
 */
import { chromium } from "playwright";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import fs from "fs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT = join(__dirname, "../store/ios/onboarding");
fs.mkdirSync(OUT, { recursive: true });

// iPhone 14 Pro viewport (393 x 852 logical pixels @2x = 786 x 1704)
const W = 393;
const H = 852;

const C = {
  bg: "#151820",
  card: "#12151c",
  line: "#2a2f3c",
  text: "#ffffff",
  muted: "#a1a0a3",
  accent: "#105dfb",
  accentText: "#6c9bff",
  good: "#58c98d",
  warn: "#e65454",
};

function shell(title, tabs, content, activeTab = "Create") {
  const tabList = tabs
    .map(
      (t) => `
      <div style="display:flex;flex-direction:column;align-items:center;gap:2px;flex:1;padding:6px 0 10px;cursor:pointer">
        <span style="font-size:18px;line-height:20px;color:${t.name===activeTab?C.accentText:C.muted}">${t.glyph}</span>
        <span style="font-size:11px;line-height:14px;color:${t.name===activeTab?C.accentText:C.muted}">${t.name}</span>
      </div>`,
    )
    .join("");
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=${W}">
<style>
  *{margin:0;padding:0;box-sizing:border-box}
  body{width:${W}px;height:${H}px;background:${C.bg};font-family:-apple-system,BlinkMacSystemFont,'SF Pro Text','Helvetica Neue',sans-serif;overflow:hidden;position:relative}
  .status{height:48px;display:flex;align-items:center;justify-content:space-between;padding:14px 24px 0;flex-shrink:0}
  .status-time{color:${C.text};font-size:15px;font-weight:600;letter-spacing:-0.3px}
  .status-icons{display:flex;gap:6px;align-items:center}
  .status-icon{width:16px;height:10px;border:1.5px solid ${C.text};border-radius:2px;position:relative}
  .status-icon::after{content:'';position:absolute;right:-4px;top:50%;transform:translateY(-50%);width:3px;height:6px;background:${C.text};border-radius:0 1px 1px 0}
  .status-fill{position:absolute;left:1px;top:1px;bottom:1px;width:70%;background:${C.text};border-radius:1px}
  .header{padding:16px 16px 8px;flex-shrink:0}
  .header-title{color:${C.text};font-size:28px;font-weight:600;line-height:34px}
  .content{flex:1;overflow:hidden;padding:0 16px;display:flex;flex-direction:column;gap:12px}
  .tabs{height:60px;border-top:1px solid ${C.line};background:${C.card};display:flex;flex-direction:row;flex-shrink:0;position:absolute;bottom:0;left:0;right:0}
  .card{background:${C.card};border:1px solid ${C.line};border-radius:12px;padding:16px;display:flex;flex-direction:column;gap:12px}
  .btn-primary{background:${C.accent};border:none;border-radius:8px;padding:14px 16px;text-align:center;color:#fff;font-size:16px;font-weight:600;width:100%}
  .btn-secondary{background:transparent;border:1px solid ${C.line};border-radius:8px;padding:12px 16px;text-align:center;color:${C.text};font-size:16px;width:100%}
  .btn-small{background:transparent;border:1px solid ${C.line};border-radius:8px;padding:6px 12px;color:${C.text};font-size:13px;white-space:nowrap}
  .text{color:${C.text};font-size:16px;line-height:25px}
  .muted{color:${C.muted};font-size:14px;line-height:20px}
  .input{background:transparent;border:1px solid ${C.line};border-radius:8px;padding:12px;color:${C.text};font-size:16px;min-height:80px;width:100%;font-family:inherit}
  .h2{color:${C.text};font-size:20px;font-weight:600;line-height:26px}
  .label{color:${C.muted};font-size:11px;text-transform:uppercase;letter-spacing:0.5px;font-weight:600}
  .row{display:flex;flex-direction:row;gap:8px;align-items:center}
  .screen{position:absolute;top:0;left:0;right:0;bottom:0;display:flex;flex-direction:column;background:${C.bg}}
</style>
</head>
<body>
<div class="screen">
  <div class="status">
    <span class="status-time">9:41</span>
    <div class="status-icons">
      <svg width="17" height="12" viewBox="0 0 17 12" fill="none"><rect x="0.5" y="3.5" width="3" height="8" rx="0.5" fill="${C.text}"/><rect x="4.5" y="2.5" width="3" height="9" rx="0.5" fill="${C.text}"/><rect x="8.5" y="1.5" width="3" height="10" rx="0.5" fill="${C.text}"/><rect x="12.5" y="0.5" width="4" height="11" rx="0.5" fill="${C.text}" opacity="0.3"/></svg>
      <svg width="16" height="12" viewBox="0 0 16 12" fill="${C.text}"><path d="M8 2.5A6.5 6.5 0 0 1 14 7h1.5A8 8 0 0 0 8 1 8 8 0 0 0 .5 7H2A6.5 6.5 0 0 1 8 2.5z" opacity="1"/><path d="M8 5.5A3.5 3.5 0 0 1 11 7h1.5A5 5 0 0 0 8 4 5 5 0 0 0 4.5 7H6A3.5 3.5 0 0 1 8 5.5z"/><circle cx="8" cy="10" r="1.5"/></svg>
      <div style="display:flex;align-items:center;gap:1px">
        <div style="width:25px;height:12px;border:1.5px solid ${C.text};border-radius:3px;padding:1.5px 2px;display:flex;align-items:center">
          <div style="width:70%;height:7px;background:${C.text};border-radius:1px"></div>
        </div>
        <div style="width:2px;height:5px;background:${C.text};border-radius:0 1px 1px 0;opacity:0.6"></div>
      </div>
    </div>
  </div>
  ${title ? `<div class="header"><div class="header-title">${title}</div></div>` : ""}
  <div class="content" style="padding-bottom:72px">
    ${content}
  </div>
  <div class="tabs">${tabList}</div>
</div>
</body>
</html>`;
}

const TABS = [
  { name: "Create", glyph: "＋" },
  { name: "Library", glyph: "≡" },
  { name: "Settings", glyph: "◐" },
  { name: "Profile", glyph: "○" },
];

const SCREENS = [
  {
    id: "01-create-wish",
    label: "Create — wish input (empty)",
    html: shell(
      "Type what you want. Hear it as already yours.",
      TABS,
      `<p class="muted">No sign-up. One tap. A short affirmation written and recorded for you.</p>
      <div class="card">
        <p class="muted">What is already yours?</p>
        <p class="muted" style="font-style:italic;font-size:12px">"To feel I will be is to confess I am not. — Neville Goddard"</p>
        <div class="input" style="color:${C.muted};min-height:96px;display:flex;align-items:flex-start;padding:12px">I have abundant health, joy and love in my life</div>
        <div class="row" style="justify-content:space-between">
          <span class="muted" style="font-size:12px">Your name appears in the affirmation.</span>
        </div>
        <div class="row" style="flex-wrap:wrap">
          <button class="btn-small">Dream job</button>
          <button class="btn-small">Better health</button>
          <button class="btn-small">More love</button>
        </div>
        <div class="row">
          <span class="muted">Script</span>
          <button class="btn-small" style="border-color:${C.accentText};color:${C.accentText}">Enhance with AI</button>
          <button class="btn-small">Exactly my words</button>
        </div>
      </div>
      <button class="btn-primary">Create my manifestation</button>`,
      "Create",
    ),
  },
  {
    id: "02-script-review",
    label: "Create — script review",
    html: `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=${W}">
<style>
  *{margin:0;padding:0;box-sizing:border-box}
  body{width:${W}px;height:${H}px;background:${C.bg};font-family:-apple-system,BlinkMacSystemFont,'SF Pro Text','Helvetica Neue',sans-serif;overflow:hidden}
  .status{height:48px;display:flex;align-items:center;justify-content:space-between;padding:14px 24px 0;flex-shrink:0}
  .status-time{color:${C.text};font-size:15px;font-weight:600}
  .nav{height:44px;display:flex;align-items:center;padding:0 16px;border-bottom:1px solid ${C.line};flex-shrink:0}
  .nav-back{color:${C.accentText};font-size:17px;display:flex;align-items:center;gap:4px}
  .nav-title{flex:1;text-align:center;color:${C.text};font-size:17px;font-weight:600}
  .content{padding:16px;display:flex;flex-direction:column;gap:12px;overflow:hidden}
  .card{background:${C.card};border:1px solid ${C.line};border-radius:12px;padding:16px;display:flex;flex-direction:column;gap:12px}
  .text{color:${C.text};font-size:16px;line-height:25px}
  .muted{color:${C.muted};font-size:14px;line-height:20px}
  .script-line{color:${C.text};font-size:16px;line-height:28px;padding:4px 0;border-bottom:1px solid ${C.line}}
  .script-line:last-child{border-bottom:none}
  .btn-primary{background:${C.accent};border:none;border-radius:8px;padding:14px;text-align:center;color:#fff;font-size:16px;font-weight:600;width:100%}
  .btn-secondary{background:transparent;border:1px solid ${C.line};border-radius:8px;padding:12px;text-align:center;color:${C.text};font-size:16px;width:100%}
  .status-icons{display:flex;gap:6px;align-items:center}
</style>
</head>
<body>
<div style="display:flex;flex-direction:column;height:100%">
  <div class="status">
    <span class="status-time">9:41</span>
    <div class="status-icons">
      <svg width="17" height="12" viewBox="0 0 17 12" fill="none"><rect x="0.5" y="3.5" width="3" height="8" rx="0.5" fill="${C.text}"/><rect x="4.5" y="2.5" width="3" height="9" rx="0.5" fill="${C.text}"/><rect x="8.5" y="1.5" width="3" height="10" rx="0.5" fill="${C.text}"/><rect x="12.5" y="0.5" width="4" height="11" rx="0.5" fill="${C.text}" opacity="0.3"/></svg>
      <div style="display:flex;align-items:center;gap:1px"><div style="width:25px;height:12px;border:1.5px solid ${C.text};border-radius:3px;padding:1.5px 2px;display:flex;align-items:center"><div style="width:70%;height:7px;background:${C.text};border-radius:1px"></div></div></div>
    </div>
  </div>
  <div class="nav">
    <div class="nav-back">‹ Create</div>
    <div class="nav-title">Review your script</div>
    <div style="width:60px"></div>
  </div>
  <div class="content">
    <div class="muted">Your affirmation, ready to record. Edit any line or tap Record.</div>
    <div class="card">
      <div class="script-line">I am abundantly healthy in every cell of my body.</div>
      <div class="script-line">I wake each morning filled with energy and vitality.</div>
      <div class="script-line">My body knows how to heal and thrive.</div>
      <div class="script-line">Joy flows naturally through me every single day.</div>
      <div class="script-line">Love surrounds me in every relationship I have.</div>
    </div>
    <button class="btn-primary">▶ Record this script</button>
    <button class="btn-secondary">New variation</button>
  </div>
</div>
</body>
</html>`,
  },
  {
    id: "03-recording-listening",
    label: "Create — recording / listening",
    html: `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=${W}">
<style>
  *{margin:0;padding:0;box-sizing:border-box}
  body{width:${W}px;height:${H}px;background:${C.bg};font-family:-apple-system,BlinkMacSystemFont,'SF Pro Text','Helvetica Neue',sans-serif;overflow:hidden}
  .status{height:48px;display:flex;align-items:center;justify-content:space-between;padding:14px 24px 0}
  .status-time{color:${C.text};font-size:15px;font-weight:600}
  .nav{height:44px;display:flex;align-items:center;padding:0 16px;border-bottom:1px solid ${C.line}}
  .nav-back{color:${C.accentText};font-size:17px}
  .nav-title{flex:1;text-align:center;color:${C.text};font-size:17px;font-weight:600}
  .content{padding:24px 16px;display:flex;flex-direction:column;align-items:center;gap:24px}
  .waveform{display:flex;align-items:center;justify-content:center;gap:3px;height:60px}
  .bar{width:4px;border-radius:2px;background:${C.accentText}}
  .script-display{text-align:center;padding:24px 16px;display:flex;flex-direction:column;gap:8px}
  .current-line{color:${C.text};font-size:20px;font-weight:500;line-height:30px}
  .upcoming-line{color:${C.muted};font-size:16px;line-height:24px}
  .btn-save{background:${C.accent};border:none;border-radius:8px;padding:14px;text-align:center;color:#fff;font-size:16px;font-weight:600;width:100%}
  .btn-new{background:transparent;border:1px solid ${C.line};border-radius:8px;padding:12px;text-align:center;color:${C.text};font-size:16px;width:100%}
  .status-icons{display:flex;gap:6px;align-items:center}
  .pill{background:${C.card};border:1px solid ${C.line};border-radius:20px;padding:6px 16px;color:${C.accentText};font-size:13px;font-weight:500}
</style>
</head>
<body>
<div style="display:flex;flex-direction:column;height:100%">
  <div class="status">
    <span class="status-time">9:41</span>
    <div class="status-icons">
      <svg width="17" height="12" viewBox="0 0 17 12" fill="none"><rect x="0.5" y="3.5" width="3" height="8" rx="0.5" fill="${C.text}"/><rect x="4.5" y="2.5" width="3" height="9" rx="0.5" fill="${C.text}"/><rect x="8.5" y="1.5" width="3" height="10" rx="0.5" fill="${C.text}"/><rect x="12.5" y="0.5" width="4" height="11" rx="0.5" fill="${C.text}" opacity="0.3"/></svg>
      <div style="width:25px;height:12px;border:1.5px solid ${C.text};border-radius:3px;padding:1.5px 2px;display:flex;align-items:center"><div style="width:70%;height:7px;background:${C.text};border-radius:1px"></div></div>
    </div>
  </div>
  <div class="nav">
    <div class="nav-back" style="color:${C.accentText};font-size:17px">‹ Script</div>
    <div class="nav-title">Your recording</div>
    <div style="width:60px"></div>
  </div>
  <div class="content">
    <div class="pill">● Playing</div>
    <div class="waveform">
      ${[28,42,56,38,65,48,35,52,70,45,30,58,42,36,62,50,38,68,44,55,32,60,46,38,54].map(h => `<div class="bar" style="height:${h}px"></div>`).join("")}
    </div>
    <div class="script-display">
      <div class="current-line">I am abundantly healthy in every cell of my body.</div>
      <div class="upcoming-line">I wake each morning filled with energy and vitality.</div>
    </div>
    <div style="width:100%;display:flex;flex-direction:column;gap:12px;margin-top:auto">
      <button class="btn-save">Save to Library</button>
      <button class="btn-new">New variation</button>
    </div>
  </div>
</div>
</body>
</html>`,
  },
  {
    id: "04-library-empty",
    label: "Library — empty state",
    html: shell(
      "My manifestations",
      TABS,
      `<p class="muted">Everything you have saved, newest first. Drag ☰ to reorder. Saved on this device only.</p>
      <div class="card">
        <p class="text">Nothing saved yet.</p>
        <p class="muted">Make a manifestation, then save it.</p>
        <button class="btn-primary">Create one</button>
      </div>`,
      "Library",
    ),
  },
  {
    id: "05-library-items",
    label: "Library — with saved items",
    html: shell(
      "My manifestations",
      TABS,
      `<p class="muted">Everything you have saved, newest first. Drag ☰ to reorder. Saved on this device only.</p>
      <div class="card">
        <button class="btn-primary">▶ Play all · 20 min</button>
        <p class="muted">Plays every recording in the order shown, and starts again after the last.</p>
      </div>
      <div style="display:flex;flex-direction:column;gap:8px">
        ${["Abundant health and vitality", "My dream career is mine", "Deep love surrounds me"].map((t, i) => `
        <div style="padding:12px;border:1px solid ${i === 0 ? C.accent : C.line};border-radius:12px;background:${i === 0 ? "rgba(16,93,251,0.12)" : C.card};display:flex;align-items:center;gap:8px">
          <div style="width:20px;text-align:center">${i === 0 ? `<div style="width:10px;height:10px;border-radius:50%;background:${C.accent};box-shadow:0 0 8px ${C.accent}"></div>` : ""}</div>
          <div style="flex:1">
            <p style="color:${C.text};font-size:16px;line-height:24px">${t}</p>
            <p class="muted">5 lines · Sarah · ${i === 0 ? "Playing" : "Dec 2026"}</p>
          </div>
          <div style="display:flex;flex-direction:column;gap:4px;padding:8px">
            <div style="width:16px;height:2px;border-radius:1px;background:${C.muted}"></div>
            <div style="width:16px;height:2px;border-radius:1px;background:${C.muted}"></div>
            <div style="width:16px;height:2px;border-radius:1px;background:${C.muted}"></div>
          </div>
        </div>`).join("")}
      </div>`,
      "Library",
    ),
  },
  {
    id: "06-settings",
    label: "Settings — voice & delivery",
    html: shell(
      "Settings",
      TABS,
      `<p class="h2">Delivery</p>
      <div style="display:flex;flex-direction:column;gap:8px">
        <p class="muted">Pace</p>
        ${[["Slow", "Long pauses. Deep and unhurried.", false], ["Moderate", "Natural pace.", true], ["Fast", "Brisk. Minimal pauses.", false]].map(([l, n, sel]) => `
        <div style="padding:12px 16px;border:1px solid ${sel ? C.accentText : C.line};border-radius:8px;background:${sel ? "rgba(108,155,255,0.08)" : C.card};display:flex;justify-content:space-between;align-items:center">
          <div>
            <p style="color:${sel ? C.text : C.text};font-size:16px">${l}</p>
            <p class="muted">${n}</p>
          </div>
          ${sel ? `<div style="width:20px;height:20px;border-radius:50%;background:${C.accentText};display:flex;align-items:center;justify-content:center"><span style="color:#000;font-size:12px;font-weight:700">✓</span></div>` : ""}
        </div>`).join("")}
      </div>
      <p class="h2" style="margin-top:4px">Voice</p>
      <p class="muted">12 voices. Samples are pre-made, so listening is free.</p>
      <div style="display:flex;flex-direction:column;gap:8px">
        ${[["Sarah", "Natural · Default", true], ["George", "", false], ["Kore", "Sample only", false]].map(([l, n, sel]) => `
        <div style="padding:12px 16px;border:1px solid ${sel ? C.accentText : C.line};border-radius:8px;background:${sel ? "rgba(108,155,255,0.08)" : C.card};display:flex;justify-content:space-between;align-items:center">
          <div><p style="color:${C.text};font-size:16px">${l}</p>${n ? `<p class="muted">${n}</p>` : ""}</div>
          <div style="display:flex;gap:8px;align-items:center">
            ${sel ? `<div style="width:20px;height:20px;border-radius:50%;background:${C.accentText};display:flex;align-items:center;justify-content:center"><span style="color:#000;font-size:12px;font-weight:700">✓</span></div>` : ""}
            <button style="border:1px solid ${C.line};border-radius:6px;padding:5px 10px;color:${C.text};font-size:13px;background:transparent">Play</button>
          </div>
        </div>`).join("")}
      </div>`,
      "Settings",
    ),
  },
  {
    id: "07-profile-signedout",
    label: "Profile — signed out (free plan)",
    html: shell(
      "Profile",
      TABS,
      `<div class="card">
        <p class="h2">Your name</p>
        <div style="border:1px solid ${C.line};border-radius:8px;padding:12px;color:${C.muted};font-size:16px">Your first name</div>
        <button style="min-height:48px;border:1px solid ${C.line};border-radius:8px;padding:12px;color:${C.text};font-size:16px;background:transparent;width:100%">Save</button>
        <p class="muted" style="font-size:12px">New recordings will use this name.</p>
      </div>
      <div class="card">
        <p class="h2">Free on this device</p>
        <div style="display:flex;flex-direction:column;gap:8px">
          ${[["Creations", "5 to try, then sign in"], ["Voices", "Standard"], ["Music", "Included"], ["Library", "On this device only"]].map(([l, v]) => `
          <div style="display:flex;justify-content:space-between">
            <span class="muted">${l}</span>
            <span style="color:${C.text};font-size:14px;line-height:20px">${v}</span>
          </div>`).join("")}
        </div>
        <p class="muted" style="margin-top:4px">Sign in to keep your work and name across devices.</p>
      </div>
      <div class="card">
        <p class="text">Sign in to keep your name and recordings on every device.</p>
        <button style="min-height:48px;background:#fff;border:1px solid #fff;border-radius:8px;padding:12px;color:#000;font-size:17px;font-weight:600;width:100%">Continue with Apple</button>
      </div>`,
      "Profile",
    ),
  },
  {
    id: "08-paywall",
    label: "Paywall — upgrade prompt",
    html: `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=${W}">
<style>
  *{margin:0;padding:0;box-sizing:border-box}
  body{width:${W}px;height:${H}px;background:${C.bg};font-family:-apple-system,BlinkMacSystemFont,'SF Pro Text','Helvetica Neue',sans-serif;overflow:hidden}
  .overlay{position:absolute;bottom:0;left:0;right:0;background:${C.card};border-radius:16px 16px 0 0;border-top:1px solid ${C.line};padding:24px 20px 40px;display:flex;flex-direction:column;gap:16px}
  .handle{width:36px;height:4px;background:${C.line};border-radius:2px;margin:0 auto 8px}
  .behind{padding:16px;display:flex;flex-direction:column;gap:12px;opacity:0.3}
  .card{background:${C.card};border:1px solid ${C.line};border-radius:12px;padding:16px;display:flex;flex-direction:column;gap:12px}
  .muted{color:${C.muted};font-size:14px;line-height:20px}
  .text{color:${C.text};font-size:16px;line-height:25px}
  .btn-primary{background:${C.accent};border:none;border-radius:8px;padding:14px;text-align:center;color:#fff;font-size:16px;font-weight:600;width:100%}
  .h1{color:${C.text};font-size:28px;font-weight:700;line-height:34px;text-align:center}
  .feature{display:flex;align-items:center;gap:12px;padding:4px 0}
  .dot{width:8px;height:8px;border-radius:4px;background:${C.good};flex-shrink:0}
  .status{height:48px;display:flex;align-items:center;justify-content:space-between;padding:14px 24px 0}
  .status-time{color:${C.text};font-size:15px;font-weight:600}
</style>
</head>
<body>
<div style="position:relative;height:100%;background:${C.bg}">
  <div class="status">
    <span class="status-time">9:41</span>
    <div style="display:flex;gap:6px;align-items:center">
      <div style="width:25px;height:12px;border:1.5px solid ${C.text};border-radius:3px;padding:1.5px 2px;display:flex;align-items:center"><div style="width:70%;height:7px;background:${C.text};border-radius:1px"></div></div>
    </div>
  </div>
  <div class="behind">
    <div class="card">
      <p class="text" style="font-style:italic">I am abundantly healthy in every cell of my body.</p>
    </div>
  </div>
  <div class="overlay">
    <div class="handle"></div>
    <p class="h1">Unlock unlimited<br>manifestations</p>
    <div style="display:flex;flex-direction:column;gap:8px">
      <div class="feature"><div class="dot"></div><span class="text">Unlimited creations</span></div>
      <div class="feature"><div class="dot"></div><span class="text">Premium AI voices</span></div>
      <div class="feature"><div class="dot"></div><span class="text">Background music</span></div>
      <div class="feature"><div class="dot"></div><span class="text">Cloud library sync</span></div>
    </div>
    <button class="btn-primary">Unlock — $4.99 / month</button>
    <p class="muted" style="text-align:center">Or sign in for 5 free creations per month</p>
    <p class="muted" style="text-align:center;font-size:12px">Restore purchases · Terms · Privacy</p>
  </div>
</div>
</body>
</html>`,
  },
  {
    id: "10-welcome",
    label: "Welcome — first launch",
    html: `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=${W}">
<style>
  *{margin:0;padding:0;box-sizing:border-box}
  body{width:${W}px;height:${H}px;background:${C.bg};font-family:-apple-system,BlinkMacSystemFont,'SF Pro Text','Helvetica Neue',sans-serif;overflow:hidden;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:32px;padding:40px 24px}
  .logo{width:80px;height:80px;border-radius:20px;background:linear-gradient(135deg,${C.accent},#6c9bff);display:flex;align-items:center;justify-content:center}
  .logo-text{color:#fff;font-size:36px;font-weight:700;line-height:1}
  .title{color:${C.text};font-size:34px;font-weight:700;line-height:40px;text-align:center}
  .subtitle{color:${C.muted};font-size:17px;line-height:26px;text-align:center;max-width:280px}
  .btn{background:${C.accent};border:none;border-radius:14px;padding:16px 32px;color:#fff;font-size:17px;font-weight:600;width:100%;margin-top:8px}
  .sign-in{color:${C.accentText};font-size:15px;text-align:center;padding:8px}
</style>
</head>
<body>
  <div class="logo"><span class="logo-text">N</span></div>
  <div>
    <p class="title">Hear your wish<br>as already yours.</p>
  </div>
  <p class="subtitle">Type what you want. Neville writes your affirmation and records it in a voice you choose.</p>
  <div style="width:100%;display:flex;flex-direction:column;gap:12px;margin-top:16px">
    <button class="btn">Get started — it's free</button>
    <p class="sign-in">Already have an account? Sign in</p>
  </div>
</body>
</html>`,
  },
  {
    id: "11-permission-microphone",
    label: "Permission — microphone request",
    html: `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=${W}">
<style>
  *{margin:0;padding:0;box-sizing:border-box}
  body{width:${W}px;height:${H}px;background:rgba(0,0,0,0.55);font-family:-apple-system,BlinkMacSystemFont,'SF Pro Text','Helvetica Neue',sans-serif;overflow:hidden;position:relative}
  .behind{position:absolute;inset:0;padding:16px;display:flex;flex-direction:column;gap:12px;background:${C.bg}}
  .behind-card{background:${C.card};border:1px solid ${C.line};border-radius:12px;padding:16px;opacity:0.4}
  .behind-muted{color:${C.muted};font-size:14px}
  .behind-btn{background:${C.accent};border:none;border-radius:8px;padding:14px;color:#fff;font-size:16px;font-weight:600;width:100%;opacity:0.4}
  .overlay{position:absolute;inset:0;background:rgba(0,0,0,0.55);display:flex;align-items:center;justify-content:center;padding:24px}
  .dialog{background:#fff;border-radius:14px;overflow:hidden;width:100%;max-width:270px;margin:0 auto}
  .dialog-body{padding:20px 16px 0;text-align:center;display:flex;flex-direction:column;gap:8px}
  .dialog-icon{font-size:40px;margin-bottom:4px}
  .dialog-title{color:#000;font-size:17px;font-weight:600;line-height:22px}
  .dialog-msg{color:#555;font-size:13px;line-height:18px}
  .dialog-actions{margin-top:16px;border-top:1px solid #e0e0e0;display:flex}
  .dialog-btn{flex:1;padding:12px 8px;text-align:center;font-size:17px;color:#007AFF;border:none;background:transparent}
  .dialog-btn-allow{font-weight:600;border-left:1px solid #e0e0e0}
</style>
</head>
<body>
  <div class="behind">
    <div style="height:48px;display:flex;align-items:center;justify-content:space-between;padding:14px 24px 0">
      <span style="color:${C.text};font-size:15px;font-weight:600">9:41</span>
    </div>
    <div style="padding:0 0 8px"><div style="color:${C.text};font-size:28px;font-weight:600;padding:8px 0">Review your script</div></div>
    <div class="behind-card">
      <p class="behind-muted">Your affirmation, ready to record. Edit any line or tap Record.</p>
    </div>
    <button class="behind-btn">▶ Record this script</button>
  </div>
  <div class="overlay">
    <div class="dialog">
      <div class="dialog-body">
        <div class="dialog-icon">🎙️</div>
        <p class="dialog-title">"Neville" Would Like to Access the Microphone</p>
        <p class="dialog-msg">Neville uses your microphone to record your affirmation in your own voice.</p>
      </div>
      <div class="dialog-actions">
        <button class="dialog-btn">Don't Allow</button>
        <button class="dialog-btn dialog-btn-allow">Allow</button>
      </div>
    </div>
  </div>
</body>
</html>`,
  },
  {
    id: "12-error-no-microphone",
    label: "Error — microphone access denied",
    html: shell(
      "Review your script",
      TABS,
      `<p class="muted">Your affirmation, ready to record. Edit any line or tap Record.</p>
      <div class="card">
        <div class="script-line" style="border-bottom:1px solid ${C.line};padding:4px 0;color:${C.text};font-size:16px;line-height:28px">I am abundantly healthy in every cell of my body.</div>
        <div class="script-line" style="border-bottom:1px solid ${C.line};padding:4px 0;color:${C.text};font-size:16px;line-height:28px">I wake each morning filled with energy and vitality.</div>
      </div>
      <div class="card" style="border-color:${C.warn}">
        <p style="color:${C.warn};font-size:16px;font-weight:600">Microphone access required</p>
        <p class="muted">Neville needs your microphone to record your affirmation. Please allow access in Settings and come back.</p>
        <button class="btn-primary" style="background:transparent;border:1px solid ${C.warn};color:${C.warn}">Open Settings</button>
      </div>`,
      "Create",
    ),
  },
  {
    id: "09-onboarding-walkthrough",
    label: "Onboarding walkthrough — step 1 of 4",
    html: `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=${W}">
<style>
  *{margin:0;padding:0;box-sizing:border-box}
  body{width:${W}px;height:${H}px;background:${C.bg};font-family:-apple-system,BlinkMacSystemFont,'SF Pro Text','Helvetica Neue',sans-serif;overflow:hidden}
  .status{height:48px;display:flex;align-items:center;justify-content:space-between;padding:14px 24px 0}
  .status-time{color:${C.text};font-size:15px;font-weight:600}
  .backdrop{position:absolute;inset:0;background:rgba(0,0,0,0.6);display:flex;align-items:flex-end}
  .sheet{background:${C.card};border-radius:16px 16px 0 0;border-top:1px solid ${C.line};padding:24px 24px 48px;width:100%;display:flex;flex-direction:column;gap:20px}
  .handle{width:36px;height:4px;background:${C.line};border-radius:2px;margin:0 auto 4px}
  .dots{display:flex;gap:6px;justify-content:center}
  .dot{width:8px;height:8px;border-radius:4px}
  .h2{color:${C.text};font-size:24px;font-weight:700;line-height:30px}
  .body{color:${C.muted};font-size:16px;line-height:24px}
  .btn-next{background:${C.accent};border:none;border-radius:12px;padding:16px;text-align:center;color:#fff;font-size:17px;font-weight:600;width:100%}
  .btn-skip{background:transparent;border:none;padding:12px;text-align:center;color:${C.muted};font-size:16px;width:100%}
</style>
</head>
<body>
<div style="position:relative;height:100%;background:${C.bg}">
  <div class="status"><span class="status-time">9:41</span></div>
  <div style="padding:16px;opacity:0.25;display:flex;flex-direction:column;gap:12px;margin-top:8px">
    <div style="background:${C.card};border:1px solid ${C.line};border-radius:12px;padding:16px">
      <p style="color:${C.muted};font-size:14px">What is already yours?</p>
      <div style="color:${C.muted};font-size:16px;padding:12px 0">I have abundant health…</div>
    </div>
  </div>
  <div class="backdrop">
    <div class="sheet">
      <div class="handle"></div>
      <div class="dots">
        <div class="dot" style="background:${C.accent};width:20px"></div>
        <div class="dot" style="background:${C.line}"></div>
        <div class="dot" style="background:${C.line}"></div>
        <div class="dot" style="background:${C.line}"></div>
      </div>
      <div>
        <p style="color:${C.accentText};font-size:13px;font-weight:600;text-transform:uppercase;letter-spacing:0.5px;margin-bottom:8px">1 of 4</p>
        <p class="h2">Say what you want</p>
      </div>
      <p class="body">Type one wish in your own words. Neville writes a short affirmation about it, in "you" statements, as if it is already yours.</p>
      <button class="btn-next">Next →</button>
      <button class="btn-skip">Skip walkthrough</button>
    </div>
  </div>
</div>
</body>
</html>`,
  },
];

async function main() {
  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: W, height: H },
    deviceScaleFactor: 2,
  });

  for (const screen of SCREENS) {
    const page = await context.newPage();
    await page.setContent(screen.html, { waitUntil: "networkidle" });
    const outPath = join(OUT, `${screen.id}.png`);
    await page.screenshot({ path: outPath, fullPage: false });
    await page.close();
    console.log(`✓ ${screen.id}.png — ${screen.label}`);
  }

  await browser.close();
  console.log(`\nDone. ${SCREENS.length} screens saved to store/ios/onboarding/`);
}

main().catch((e) => { console.error(e); process.exit(1); });
