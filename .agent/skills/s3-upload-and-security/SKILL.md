---
name: s3-upload-and-security
description: >-
  Use this skill when auditing security, fixing bugs, or modifying the Check,
  Upload, Login, PPM content script, manifest permissions, or background.js
  service worker.
---

# S3 Upload, Check, Auth & Security Hardening

## Key Files
- `scripts/upload.js`: Maps Excel (`NAMEOFPHOTO`) to valid/invalid folders, uploads to S3, posts metadata to `http://127.0.0.1:5000/api/upload/*`.
- `scripts/check.js`: Uploads 2 Excel files (CICO + Info) + image folder in batches of 50 to S3, posts to `http://127.0.0.1:5000/upload_routes/check`.
- `scripts/login.js`: Posts credentials to `http://127.0.0.1:5000/auth/login`, saves `appAuthToken`/`appRefreshToken`/`appTokenExpires`.
- `scripts/ppmContentScript.js`: Runs on `https://ppm.arthomeapps.link/*`, forwards `localStorage.token` to `background.js` (`ppmAuthToken`), closes tab.
- `background.js` & `manifest.json`: Message routing, permissions, `web_accessible_resources`.

## Critical Security Issues (Address First)
1. **Hardcoded AWS credentials** in `scripts/upload.js:335-336` and `scripts/check.js:191-192` (bucket `arthome-app-ml-tools-s3-bucket`, `ap-southeast-1`). Must be revoked/rotated in AWS IAM and replaced with backend-issued S3 pre-signed URLs.
2. **Hardcoded JWT** in `scripts/upload.js:101-102` (overrides `chrome.storage.local.get("ppmAuthToken")`).
3. **Over-broad manifest exposure**: `host_permissions: ["http://*/*", "https://*/*"]` and `web_accessible_resources` exposing `scripts/*.js` to `<all_urls>`. Restrict to `https://ess-unilever.com/*` and `https://ppm.arthomeapps.link/*` (plus `http://127.0.0.1:5000/*` only if local dev is needed).
4. **Token logging & XSS**: Remove `console.log` of tokens in `background.js:22` and `ppmContentScript.js:12`; replace `innerHTML +=` in `helperFunctions.js:122` and `login.js:72` with `textContent` / DOM nodes.

## Known Functional Bugs
- `background.js:15-34`: Two `onMessage` listeners both handle `message.redirect` (sending `redirect: "login"` opens BOTH `ppm.arthomeapps.link` and `ess-unilever.com`). Also `saveToken` needs `return true` for async `sendResponse`.
- `popup.js:23`: `setTimeout(..., 100)` race condition loading 6 scripts; replace with static `<script>` tags in `popup.html` or `Promise.all` on `onload`.
- `scripts/upload.js:150`: `await uploadToS3([excelFile], "excel")[0]` evaluates `[0]` on the Promise (`undefined`); should be `(await uploadToS3([excelFile], "excel"))[0]`.
- `scripts/upload.js:361-379`: `renameFilesWithMetadata` indexes `mappingData[index]` instead of matching by filename, misaligning metadata when any file is missing from Excel.
- `scripts/check.js:129-137`: `Promise.all` pushes to `imageS3Keys`/`originalFilenames` in completion order, breaking 1:1 alignment with `uuids`. Assign by `i + index` instead.
- `scripts/check.js:160`: `fetch(..., { timeout: 600000 })` is ignored by browsers; use `AbortController`.
- `scripts/check.js:234`: Top-level `initCheck()` runs on popup startup before `CheckScreen.html` exists.
