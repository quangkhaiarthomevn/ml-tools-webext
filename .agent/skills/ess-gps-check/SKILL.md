---
name: ess-gps-check
description: >-
  Use this skill when working on the GPS / Store location check feature
  ("Kiểm tra định vị" — scripts/checkgps.js, fetchStoreData, fetchTrackingData,
  or Employee_Stores / Employee_Tracking Excel exports).
---

# ESS GPS & Store Check Flow

## Key Files
- `scripts/checkgps.js`: Popup handler + injected `startExport(filterDate, exportType, selectedFileBase64)`.
- `module/exportExcel.js`: Active implementations of `fetchStoreData()` (lines 96–148) and `fetchTrackingData()` (lines 150–220).
- `components/CheckGPSScreen.html`: Date picker, Excel upload (`ESS CODE` column), two action buttons (`exportStore`, `exportGPSBtn`).
- **Ignore** `module/gpsModule.js`: obsolete duplicate, not imported anywhere.

## Execution Pipeline
1. Popup validates `.xlsx`/`.xls` file + single `Date`, injects `#chrome-extension-ui`, `module/ui-component.js`, `libs/xlsx.full.min.js`, then runs `startExport()`.
2. `startExport()` dynamically imports `fetchStoreData`, `fetchTrackingData` from `module/exportExcel.js` and `updateStatusPanel` from `module/helperFunctions.js`.
3. Parses `ESS CODE` column from sheet 0 -> `empIds`.
4. Reads `sessionStorage.web_authnResult.access_token` on the active `ess-unilever.com` tab.
5. Calls ESS map APIs sequentially with a **1-second sleep** between employees:
   - `store`: `POST https://ess-unilever.com/ess/api/map/getEmployeeStoreRpt` (`{ filterDate, employeeCode }`) -> `Employee_Stores_<date>.xlsx`.
   - `tracking`: `getEmployeeStoreRpt` then per-store `POST https://ess-unilever.com/ess/api/map/getEmployeeTrackings` (`{ filterDate, employeeCode, storeCode }`) -> `Employee_Tracking_<date>.xlsx`.

## Known Bugs to Fix When Touching This Flow
- `scripts/checkgps.js:87` injects `module/exportExcel.js` and `module/helperFunctions.js` via `chrome.scripting.executeScript({ files: [...] })` even though they use ES `export` syntax (throws `SyntaxError: Unexpected token 'export'` in classic script mode) AND then dynamically imports them again on lines 105–111. Remove those two from `files: [...]` and keep only `libs/xlsx.full.min.js`.
- `exportExcel.js` reads `row["ESS CODE"]` strictly (unlike `helperFunctions.js` which normalizes whitespace/case).
- Sequential 1s sleep per employee + nested per-store tracking calls can be slow for large rosters.

## Verification
- Reload extension, open logged-in `https://ess-unilever.com/`, upload a small 2–3 row `ESS CODE` Excel, run both "Tải dữ liệu Store" and "Tải dữ liệu định vị", confirm zero console SyntaxError and valid `.xlsx` downloads.
