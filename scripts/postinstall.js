/**
 * Post-install hook (npm `postinstall`).
 *
 * Twenty-seven conditional steps, each skipped when its target is absent so the hook is a no-op where the
 * piece is missing (the Docker builder stage copies package*.json long before any source):
 *
 *   1. `npm ci` inside dashboard/ when dashboard/ exists (unless `OPENWA_SKIP_DASHBOARD_POSTINSTALL`
 *      is `1` or `true` for backend-only CI jobs): the dashboard carries its own lockfile and
 *      the root install would otherwise leave it without dependencies. We invoke `npm ci` directly
 *      via `process.execPath` and `npm_execpath` when `npm_execpath` points to `npm-cli.*`
 *      (avoiding `shell: true`, falling back to `npm` / `npm.cmd` when `npm_execpath` is absent
 *      or points to another package manager such as pnpm, yarn, or bun) with any
 *      `npm_config_allow_scripts`
 *      environment variable stripped so that npm 11 does not reject `allow-scripts=true` from user
 *      `.npmrc` with EALLOWSCRIPTS. A failure here MUST abort the install: the old inline hook
 *      swallowed spawnSync's exit status, so a red dashboard install still reported `npm install`
 *      success and the breakage surfaced only at build/run time.
 *   2. `node scripts/patch-wwebjs-newsletter-preview.js --best-effort` when present. The production
 *      Docker stage runs it again without best-effort, making dependency drift a build failure.
 *   3. `node scripts/patch-wwebjs-status.js --best-effort` when present: the status posting
 *      repairs, gated the same way as step 2.
 *   4. `node scripts/patch-wwebjs-ready-sync.js --best-effort` when present: the readiness
 *      marker, gated the same way.
 *   5. `node scripts/patch-wwebjs-call-log-event.js --best-effort` when present, so a CALL is
 *      announced as a message at all (whatsapp-web.js drops it: a call log has no isNewMsg).
 *   6. `node scripts/patch-wwebjs-call-state.js --best-effort` when present, forwarding the call
 *      model's scalar fields so a call's outcome reaches the client, not just its arrival.
 *   7. `node scripts/patch-wwebjs-contact-alt-wid.js --best-effort` when present, so one contact
 *      whose wid the page refuses to map cannot fail the whole address-book read.
 *   8. `node scripts/patch-wwebjs-message-secret.js --best-effort` when present, giving every chat
 *      send a messageSecret so community announcement members can react and reply to it.
 *   9. `node scripts/patch-wwebjs-media-id.js --best-effort` when present, stripping the media
 *      model's private id from the outgoing message so media sends work again, gated the same way.
 *  10. `node scripts/patch-wwebjs-group-invite.js --best-effort` when present, loading the lazy
 *      invite-link bundle so the group invite-code read, revoke and join reach their jobs.
 *  11. `node scripts/patch-wwebjs-send-error.js --best-effort` when present, making a failed send
 *      report what the page threw instead of `t: t`. It runs after the other Client.js patchers
 *      (steps 4, 5, 6 and 10), so theirs still meet the tree they were written for.
 *  12. `node scripts/patch-wwebjs-forward-bundle.js --best-effort` when present, loading the lazy
 *      forward bundle so a forward reaches its page function, gated the same way.
 *  13. `node scripts/patch-wwebjs-pushname-bundle.js --best-effort` when present, loading the lazy
 *      profile bundle so a display-name change reaches its page action, gated the same way.
 *  14. `node scripts/patch-wwebjs-text-status.js --best-effort` when present, moving the About-text
 *      read and write to WhatsApp Web's text status bridge, gated the same way.
 *  15. `node scripts/patch-wwebjs-invite-message.js --best-effort` when present, loading the lazy
 *      private-invite bundle and calling its send with one options object, so a participant who
 *      cannot be added directly is invited instead. It runs after every other Client.js patcher.
 *  16. `node scripts/patch-baileys-pairing.js --best-effort` when present, stopping the QR timer
 *      once `creds.me` is set, clearing prior timers, and guarding closed-socket refresh. Steps 16-23 are
 *      the Baileys patches. Every patcher runs whenever its script is present, whatever ENGINE_TYPE is set to.
 *  17. `node scripts/patch-baileys-status-ack.js --best-effort` when present, decoding and
 *      acknowledging the top-level `<status>` stanza, so its status is delivered and the server stops
 *      ending the stream over it.
 *  18. `node scripts/patch-baileys-event-buffer.js --best-effort` when present, so the library's
 *      event buffer keeps every group update, history sync lid to phone pair and RSVP it holds, hands a
 *      message over as it was sent when its edit arrives with it, and lets no receipt take back another.
 *  19. `node scripts/patch-baileys-sync-actions.js --best-effort` when present, so every chat action of the
 *      app-state sync, a deletion included, reaches the adapter with its date.
 *  20. `node scripts/patch-baileys-own-catalog.js --best-effort` when present, so the account's own
 *      catalog is read from the API WhatsApp Web reads it from.
 *  21. `node scripts/patch-baileys-receipts.js --best-effort` when present, so the receipts of several
 *      recipients in one stanza are reported, and a message is sent again only to somebody it went to.
 *  22. `node scripts/patch-baileys-channel-changes.js --best-effort` when present, so the edit and the
 *      deletion of a channel post, and a post the account made elsewhere, are read as what they are.
 *  23. `node scripts/patch-baileys-ai-mark.js --best-effort` when present, so a live message keeps the
 *      mark WhatsApp puts on what the AI agent of a business wrote.
 *  24. `node scripts/patch-wwebjs-puppeteer.js` when present. Browser teardown must use the
 *      connected getter required by Puppeteer 25; an unknown source shape aborts the install.
 *  25. `node scripts/patch-wwebjs-login-route.js --best-effort` when present, so a session not linked
 *      yet still gets a QR or pairing code on WhatsApp Web's /login/ page, gated the same way.
 *  26. `node scripts/patch-wwebjs-chat-removed.js --best-effort` when present, so a deleted chat is
 *      reported without whatsapp-web.js creating it again, gated the same way. It runs last of all
 *      Client.js patchers; its anchor (the onRemoveChatEvent handler) is one no other patcher touches.
 *  27. `node scripts/patch-wwebjs-message-order.js --best-effort` when present, so messages of the same
 *      second keep their order in a chat or channel history, gated the same way.
 *      This list is the order `planSteps` plans, which `scripts/postinstall.spec.js` pins
 *      against the patchers on disk.
 *
 * Structured with pure planning + injectable spawn, so the spec (scripts/postinstall.spec.js,
 * node:test) exercises every branch without a real npm run.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');

/**
 * Sanitize an environment object for child invocations.
 *
 * npm 11 rejects `--allow-scripts` in project-scoped installs (`npm ci`, `npm install`) when it
 * originates from the environment (`npm_config_allow_scripts`) rather than `.npmrc` or
 * `package.json`. When a root install is invoked with `allow-scripts=true` in `.npmrc`, npm
 * exports that setting to the lifecycle environment as `npm_config_allow_scripts`. Stripping it
 * prevents nested npm executions (`npm run dashboard:ci` -> `cd dashboard && npm ci`) from
 * failing with EALLOWSCRIPTS while preserving the user's `.npmrc` configuration.
 */
function sanitizeEnv(env = process.env) {
  const clean = { ...env };
  for (const key of Object.keys(clean)) {
    if (/^npm_config_allow[_-]scripts$/i.test(key)) {
      delete clean[key];
    }
  }
  return clean;
}

function shouldSkipDashboardInstall(env) {
  const raw = env.OPENWA_SKIP_DASHBOARD_POSTINSTALL;
  if (typeof raw !== 'string') return false;
  const normalized = raw.trim().toLowerCase();
  return normalized === '1' || normalized === 'true';
}

function dashboardInstallStep(root, cleanEnv, platform = process.platform) {
  const cwd = path.join(root, 'dashboard');
  if (cleanEnv.npm_execpath && /(?:^|[\\/])npm-cli\.[cm]?js$/i.test(cleanEnv.npm_execpath)) {
    return {
      name: 'dashboard dependencies (npm ci)',
      command: process.execPath,
      args: [cleanEnv.npm_execpath, 'ci'],
      options: { stdio: 'inherit', cwd, env: cleanEnv },
    };
  }
  if (platform === 'win32') {
    return {
      name: 'dashboard dependencies (npm ci)',
      command: 'npm.cmd',
      args: ['ci'],
      options: { stdio: 'inherit', shell: true, cwd, env: cleanEnv },
    };
  }
  return {
    name: 'dashboard dependencies (npm ci)',
    command: 'npm',
    args: ['ci'],
    options: { stdio: 'inherit', cwd, env: cleanEnv },
  };
}

/** The steps to run for a given repo root, in order. */
function planSteps(root, env = process.env, platform = process.platform) {
  const cleanEnv = sanitizeEnv(env);
  const steps = [];
  if (fs.existsSync(path.join(root, 'dashboard')) && !shouldSkipDashboardInstall(cleanEnv)) {
    steps.push(dashboardInstallStep(root, cleanEnv, platform));
  }
  const previewPatcher = path.join(root, 'scripts', 'patch-wwebjs-newsletter-preview.js');
  if (fs.existsSync(previewPatcher)) {
    steps.push({
      name: 'whatsapp-web.js newsletter preview backport (scripts/patch-wwebjs-newsletter-preview.js --best-effort)',
      command: process.execPath,
      args: [previewPatcher, '--best-effort'],
      options: { stdio: 'inherit', cwd: root, env: cleanEnv },
    });
  }
  const statusPatcher = path.join(root, 'scripts', 'patch-wwebjs-status.js');
  if (fs.existsSync(statusPatcher)) {
    steps.push({
      name: 'whatsapp-web.js status send repair (scripts/patch-wwebjs-status.js --best-effort)',
      command: process.execPath,
      args: [statusPatcher, '--best-effort'],
      options: { stdio: 'inherit', cwd: root, env: cleanEnv },
    });
  }
  const readySyncPatcher = path.join(root, 'scripts', 'patch-wwebjs-ready-sync.js');
  if (fs.existsSync(readySyncPatcher)) {
    steps.push({
      name: 'whatsapp-web.js ready-sync repair (scripts/patch-wwebjs-ready-sync.js --best-effort)',
      command: process.execPath,
      args: [readySyncPatcher, '--best-effort'],
      options: { stdio: 'inherit', cwd: root, env: cleanEnv },
    });
  }
  const callLogEventPatcher = path.join(root, 'scripts', 'patch-wwebjs-call-log-event.js');
  if (fs.existsSync(callLogEventPatcher)) {
    steps.push({
      name: 'whatsapp-web.js call-log message event (scripts/patch-wwebjs-call-log-event.js --best-effort)',
      command: process.execPath,
      args: [callLogEventPatcher, '--best-effort'],
      options: { stdio: 'inherit', cwd: root, env: cleanEnv },
    });
  }
  const callStatePatcher = path.join(root, 'scripts', 'patch-wwebjs-call-state.js');
  if (fs.existsSync(callStatePatcher)) {
    steps.push({
      name: 'whatsapp-web.js call state forwarding (scripts/patch-wwebjs-call-state.js --best-effort)',
      command: process.execPath,
      args: [callStatePatcher, '--best-effort'],
      options: { stdio: 'inherit', cwd: root, env: cleanEnv },
    });
  }
  const contactAltWidPatcher = path.join(root, 'scripts', 'patch-wwebjs-contact-alt-wid.js');
  if (fs.existsSync(contactAltWidPatcher)) {
    steps.push({
      name: 'whatsapp-web.js contact alternate-wid guard (scripts/patch-wwebjs-contact-alt-wid.js --best-effort)',
      command: process.execPath,
      args: [contactAltWidPatcher, '--best-effort'],
      options: { stdio: 'inherit', cwd: root, env: cleanEnv },
    });
  }
  const messageSecretPatcher = path.join(root, 'scripts', 'patch-wwebjs-message-secret.js');
  if (fs.existsSync(messageSecretPatcher)) {
    steps.push({
      name: 'whatsapp-web.js message secret on chat sends (scripts/patch-wwebjs-message-secret.js --best-effort)',
      command: process.execPath,
      args: [messageSecretPatcher, '--best-effort'],
      options: { stdio: 'inherit', cwd: root, env: cleanEnv },
    });
  }
  const mediaIdPatcher = path.join(root, 'scripts', 'patch-wwebjs-media-id.js');
  if (fs.existsSync(mediaIdPatcher)) {
    steps.push({
      name: 'whatsapp-web.js media send id repair (scripts/patch-wwebjs-media-id.js --best-effort)',
      command: process.execPath,
      args: [mediaIdPatcher, '--best-effort'],
      options: { stdio: 'inherit', cwd: root, env: cleanEnv },
    });
  }
  const groupInvitePatcher = path.join(root, 'scripts', 'patch-wwebjs-group-invite.js');
  if (fs.existsSync(groupInvitePatcher)) {
    steps.push({
      name: 'whatsapp-web.js group invite bundle loader (scripts/patch-wwebjs-group-invite.js --best-effort)',
      command: process.execPath,
      args: [groupInvitePatcher, '--best-effort'],
      options: { stdio: 'inherit', cwd: root, env: cleanEnv },
    });
  }
  const sendErrorPatcher = path.join(root, 'scripts', 'patch-wwebjs-send-error.js');
  if (fs.existsSync(sendErrorPatcher)) {
    steps.push({
      name: 'whatsapp-web.js send error capture (scripts/patch-wwebjs-send-error.js --best-effort)',
      command: process.execPath,
      args: [sendErrorPatcher, '--best-effort'],
      options: { stdio: 'inherit', cwd: root, env: cleanEnv },
    });
  }
  const forwardBundlePatcher = path.join(root, 'scripts', 'patch-wwebjs-forward-bundle.js');
  if (fs.existsSync(forwardBundlePatcher)) {
    steps.push({
      name: 'whatsapp-web.js forward bundle loader (scripts/patch-wwebjs-forward-bundle.js --best-effort)',
      command: process.execPath,
      args: [forwardBundlePatcher, '--best-effort'],
      options: { stdio: 'inherit', cwd: root, env: cleanEnv },
    });
  }
  const pushnameBundlePatcher = path.join(root, 'scripts', 'patch-wwebjs-pushname-bundle.js');
  if (fs.existsSync(pushnameBundlePatcher)) {
    steps.push({
      name: 'whatsapp-web.js profile bundle loader (scripts/patch-wwebjs-pushname-bundle.js --best-effort)',
      command: process.execPath,
      args: [pushnameBundlePatcher, '--best-effort'],
      options: { stdio: 'inherit', cwd: root, env: cleanEnv },
    });
  }
  const textStatusPatcher = path.join(root, 'scripts', 'patch-wwebjs-text-status.js');
  if (fs.existsSync(textStatusPatcher)) {
    steps.push({
      name: 'whatsapp-web.js About text bridge (scripts/patch-wwebjs-text-status.js --best-effort)',
      command: process.execPath,
      args: [textStatusPatcher, '--best-effort'],
      options: { stdio: 'inherit', cwd: root, env: cleanEnv },
    });
  }
  const inviteMessagePatcher = path.join(root, 'scripts', 'patch-wwebjs-invite-message.js');
  if (fs.existsSync(inviteMessagePatcher)) {
    steps.push({
      name: 'whatsapp-web.js private invite send (scripts/patch-wwebjs-invite-message.js --best-effort)',
      command: process.execPath,
      args: [inviteMessagePatcher, '--best-effort'],
      options: { stdio: 'inherit', cwd: root, env: cleanEnv },
    });
  }
  const baileysPairingPatcher = path.join(root, 'scripts', 'patch-baileys-pairing.js');
  if (fs.existsSync(baileysPairingPatcher)) {
    steps.push({
      name: 'Baileys pairing refresh (scripts/patch-baileys-pairing.js --best-effort)',
      command: process.execPath,
      args: [baileysPairingPatcher, '--best-effort'],
      options: { stdio: 'inherit', cwd: root, env: cleanEnv },
    });
  }
  const baileysStatusAckPatcher = path.join(root, 'scripts', 'patch-baileys-status-ack.js');
  if (fs.existsSync(baileysStatusAckPatcher)) {
    steps.push({
      name: 'Baileys status stanza ack (scripts/patch-baileys-status-ack.js --best-effort)',
      command: process.execPath,
      args: [baileysStatusAckPatcher, '--best-effort'],
      options: { stdio: 'inherit', cwd: root, env: cleanEnv },
    });
  }
  const baileysEventBufferPatcher = path.join(root, 'scripts', 'patch-baileys-event-buffer.js');
  if (fs.existsSync(baileysEventBufferPatcher)) {
    steps.push({
      name: 'Baileys event buffer merges (scripts/patch-baileys-event-buffer.js --best-effort)',
      command: process.execPath,
      args: [baileysEventBufferPatcher, '--best-effort'],
      options: { stdio: 'inherit', cwd: root, env: cleanEnv },
    });
  }
  const baileysSyncActionsPatcher = path.join(root, 'scripts', 'patch-baileys-sync-actions.js');
  if (fs.existsSync(baileysSyncActionsPatcher)) {
    steps.push({
      name: 'Baileys app-state sync actions (scripts/patch-baileys-sync-actions.js --best-effort)',
      command: process.execPath,
      args: [baileysSyncActionsPatcher, '--best-effort'],
      options: { stdio: 'inherit', cwd: root, env: cleanEnv },
    });
  }
  const baileysOwnCatalogPatcher = path.join(root, 'scripts', 'patch-baileys-own-catalog.js');
  if (fs.existsSync(baileysOwnCatalogPatcher)) {
    steps.push({
      name: 'Baileys own catalog reads (scripts/patch-baileys-own-catalog.js --best-effort)',
      command: process.execPath,
      args: [baileysOwnCatalogPatcher, '--best-effort'],
      options: { stdio: 'inherit', cwd: root, env: cleanEnv },
    });
  }
  const baileysReceiptsPatcher = path.join(root, 'scripts', 'patch-baileys-receipts.js');
  if (fs.existsSync(baileysReceiptsPatcher)) {
    steps.push({
      name: 'Baileys receipts (scripts/patch-baileys-receipts.js --best-effort)',
      command: process.execPath,
      args: [baileysReceiptsPatcher, '--best-effort'],
      options: { stdio: 'inherit', cwd: root, env: cleanEnv },
    });
  }
  const baileysChannelChangesPatcher = path.join(root, 'scripts', 'patch-baileys-channel-changes.js');
  if (fs.existsSync(baileysChannelChangesPatcher)) {
    steps.push({
      name: 'Baileys channel post changes (scripts/patch-baileys-channel-changes.js --best-effort)',
      command: process.execPath,
      args: [baileysChannelChangesPatcher, '--best-effort'],
      options: { stdio: 'inherit', cwd: root, env: cleanEnv },
    });
  }
  const baileysAiMarkPatcher = path.join(root, 'scripts', 'patch-baileys-ai-mark.js');
  if (fs.existsSync(baileysAiMarkPatcher)) {
    steps.push({
      name: 'Baileys AI agent mark (scripts/patch-baileys-ai-mark.js --best-effort)',
      command: process.execPath,
      args: [baileysAiMarkPatcher, '--best-effort'],
      options: { stdio: 'inherit', cwd: root, env: cleanEnv },
    });
  }
  const puppeteerPatcher = path.join(root, 'scripts', 'patch-wwebjs-puppeteer.js');
  if (fs.existsSync(puppeteerPatcher)) {
    steps.push({
      name: 'whatsapp-web.js Puppeteer compatibility (scripts/patch-wwebjs-puppeteer.js)',
      command: process.execPath,
      args: [puppeteerPatcher],
      options: { stdio: 'inherit', cwd: root, env: cleanEnv },
    });
  }
  const loginRoutePatcher = path.join(root, 'scripts', 'patch-wwebjs-login-route.js');
  if (fs.existsSync(loginRoutePatcher)) {
    steps.push({
      name: 'whatsapp-web.js /login/ route handling (scripts/patch-wwebjs-login-route.js --best-effort)',
      command: process.execPath,
      args: [loginRoutePatcher, '--best-effort'],
      options: { stdio: 'inherit', cwd: root, env: cleanEnv },
    });
  }
  const chatRemovedPatcher = path.join(root, 'scripts', 'patch-wwebjs-chat-removed.js');
  if (fs.existsSync(chatRemovedPatcher)) {
    steps.push({
      name: 'whatsapp-web.js removed chat report (scripts/patch-wwebjs-chat-removed.js --best-effort)',
      command: process.execPath,
      args: [chatRemovedPatcher, '--best-effort'],
      options: { stdio: 'inherit', cwd: root, env: cleanEnv },
    });
  }
  const messageOrderPatcher = path.join(root, 'scripts', 'patch-wwebjs-message-order.js');
  if (fs.existsSync(messageOrderPatcher)) {
    steps.push({
      name: 'whatsapp-web.js message order (scripts/patch-wwebjs-message-order.js --best-effort)',
      command: process.execPath,
      args: [messageOrderPatcher, '--best-effort'],
      options: { stdio: 'inherit', cwd: root, env: cleanEnv },
    });
  }
  return steps;
}

/** Human-readable failure cause from a spawnSync result. */
function failureReason(res) {
  if (res.error) return `failed to start — ${res.error.message}`;
  if (typeof res.status === 'number' && res.status !== 0) return `exit code ${res.status}`;
  if (res.signal) return `killed by ${res.signal}`;
  return null;
}

/**
 * Run the planned steps, stopping at the first failure. Returns the process exit code (0 = all
 * steps ran clean or were absent). `spawn` is injectable for tests.
 */
function run(root = ROOT, spawn = spawnSync, env = process.env) {
  const steps = planSteps(root, env);
  if (!steps.length) {
    console.log('postinstall: no dashboard/ or patch script present — nothing to do.');
    return 0;
  }
  for (const step of steps) {
    const res = spawn(step.command, step.args, step.options);
    const reason = failureReason(res ?? {});
    if (reason) {
      console.error(
        `postinstall: ${step.name} failed (${reason}). The install is INCOMPLETE — ` +
          'fix the error above and re-run `npm install`.',
      );
      return 1;
    }
  }
  return 0;
}

if (require.main === module) {
  process.exit(run());
}

module.exports = { sanitizeEnv, planSteps, failureReason, run, ROOT };
