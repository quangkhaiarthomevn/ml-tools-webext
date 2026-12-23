function initExport() {
  fetch(chrome.runtime.getURL("components/ExportScreen.html"))
    .then((response) => {
      if (!response.ok) {
        throw new Error(
          `Failed to fetch ExportScreen.html: ${response.status}`
        );
      }
      return response.text();
    })
    .then((html) => {
      document.getElementById("app").innerHTML = html;

      const exportExcelBtn = document.getElementById("exportExcelBtn");
      const exportImagesBtn = document.getElementById("exportImagesBtn");
      const fileUploadContainer = document.querySelector(".file-upload");
      const downloadValidImagesBtn = document.getElementById(
        "downloadValidImagesBtn"
      );
      const fileInput = document.getElementById("uploadFile");
      const fileName = document.getElementById("file-name");
      let selectedFileBase64 = null;
      let selectedFile = null;

      if (
        !exportExcelBtn ||
        !exportImagesBtn ||
        !fileUploadContainer ||
        !downloadValidImagesBtn ||
        !fileInput ||
        !fileName
      ) {
        console.error("One or more export elements not found:", {
          exportExcelBtn,
          exportImagesBtn,
          fileUploadContainer,
          downloadValidImagesBtn,
          fileInput,
          fileName,
        });
        document.getElementById("app").innerHTML = `
                    <div class="section">
                        <h1>Error</h1>
                        <p>Failed to load export interface. Please try again.</p>
                    </div>
                `;
        return;
      }

      const errorBox = document.getElementById("exportError");
      const showError = (msg) => {
        if (!errorBox) return;
        if (!msg) {
          errorBox.textContent = "";
          errorBox.classList.add("none");
        } else {
          errorBox.textContent = msg;
          errorBox.classList.remove("none");
        }
      };

      const handleFile = (file) => {
        if (!file) return;
        if (!file.name.toLowerCase().endsWith(".xlsx") && !file.name.toLowerCase().endsWith(".xls")) {
          showError("Định dạng không hợp lệ. Chỉ chấp nhận file Excel (.xlsx hoặc .xls).");
          return;
        }
        showError("");
        selectedFile = file;
        fileName.textContent = `✅ ${selectedFile.name}`;
        const reader = new FileReader();
        reader.readAsDataURL(selectedFile);
        reader.onload = () => (selectedFileBase64 = reader.result);
      };

      fileInput.addEventListener("change", (event) => {
        if (event.target.files.length > 0) handleFile(event.target.files[0]);
      });

      // Hỗ trợ kéo thả file Excel trực tiếp vào popup (tránh đóng popup trên Linux)
      fileUploadContainer.addEventListener("dragover", (e) => {
        e.preventDefault();
        fileUploadContainer.classList.add("drag-over");
      });
      fileUploadContainer.addEventListener("dragleave", () => {
        fileUploadContainer.classList.remove("drag-over");
      });
      fileUploadContainer.addEventListener("drop", (e) => {
        e.preventDefault();
        fileUploadContainer.classList.remove("drag-over");
        if (e.dataTransfer && e.dataTransfer.files.length > 0) {
          handleFile(e.dataTransfer.files[0]);
        }
      });

      downloadValidImagesBtn.addEventListener("click", () =>
        exportData("valid")
      );
      document
        .getElementById("backToFunctionsFromExport")
        .addEventListener("click", initFunctionSelection);

      function exportData(exportType) {
        showError("");
        const fromDate = document.getElementById("fromDate").value;
        const toDate = document.getElementById("toDate").value;
        const imageType = document.getElementById("imageType").value;
        const speedEl = document.getElementById("downloadSpeed");
        const speedMode = speedEl ? speedEl.value : "balanced";
        const saveModeEl = document.getElementById("saveMode");
        const useCustomFolder = !!(saveModeEl && saveModeEl.value === "folder");

        if (!fromDate || !toDate) {
          showError("Vui lòng chọn đầy đủ Từ ngày và Đến ngày.");
          return;
        }
        if (fromDate > toDate) {
          showError("Từ ngày không được lớn hơn Đến ngày.");
          return;
        }
        if (
          selectedFile &&
          !selectedFile.name.toLowerCase().endsWith(".xlsx") &&
          !selectedFile.name.toLowerCase().endsWith(".xls")
        ) {
          showError("Định dạng file không hợp lệ. Vui lòng chọn file Excel (.xlsx hoặc .xls).");
          return;
        }

        const exportButtonMap = {
          excel: exportExcelBtn,
          images: exportImagesBtn,
          valid: downloadValidImagesBtn,
        };
        const exportButton = exportButtonMap[exportType] || null;
        if (!exportButton) {
          console.error("❌ exportType không hợp lệ:", exportType);
          return;
        }

        exportButton.disabled = true;
        const updateStatusBtn = (status, flag = true) => {
          exportButton.textContent = status;
          exportButton.disabled = flag;
        };
        updateStatusBtn("Processing...", true);

        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
          const tabId = tabs[0].id;

          // Step 1: Inject a script to create the chrome-extension-ui container
          chrome.scripting.executeScript(
            {
              target: { tabId },
              func: () => {
                if (!document.getElementById("chrome-extension-ui")) {
                  const uiContainer = document.createElement("div");
                  uiContainer.id = "chrome-extension-ui";
                  document.body.appendChild(uiContainer);
                }
              },
            },
            () => {
              // Step 2: Inject ui-component.js to build the status panel
              chrome.scripting.executeScript(
                {
                  target: { tabId },
                  files: ["module/ui-component.js"],
                },
                () => {
                  // Step 3: Inject dependencies (bỏ aws-sdk.min.js 3.3MB không dùng ở Export) và startExport
                  chrome.scripting.executeScript(
                    {
                      target: { tabId },
                      files: [
                        "libs/xlsx.full.min.js",
                        "libs/jszip.min.js",
                        "libs/exceljs.min.js",
                      ],
                    },
                    () => {
                      chrome.scripting.executeScript(
                        {
                          target: { tabId },
                          func: startExport,
                          args: [
                            fromDate,
                            toDate,
                            imageType,
                            exportType,
                            selectedFileBase64,
                            speedMode,
                            useCustomFolder,
                          ],
                        },
                        () => {
                          updateStatusBtn("▶ Tải tất cả ảnh", false);
                        }
                      );
                    }
                  );
                }
              );
            }
          );
        });
      }

      function startExport(
        fromDate,
        toDate,
        imageType,
        exportType,
        selectedFileBase64,
        speedMode = "balanced",
        useCustomFolder = false
      ) {
        const allItems = [];
        let chosenDirHandle = null;
        (async () => {
          const baseURL = "https://ess-unilever.com/ess/api/AlbumMngt/";
          let pageSize = 48;
          let currentPage = 1;
          let totalRecords = 0;
          const imageList = [];
          const { base64ToFile } = await import(
            chrome.runtime.getURL("module/helperFunctions.js")
          );
          let selectedFile = selectedFileBase64
            ? base64ToFile(
                selectedFileBase64,
                "uploaded.xlsx",
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              )
            : null;

          const { exportToExcel, fetchExportedExcel } = await import(
            chrome.runtime.getURL("module/exportExcel.js")
          );
          const { downloadImages, askSaveDirectory } = await import(
            chrome.runtime.getURL("module/downloadImages.js")
          );
          const {
            readUserExcel,
            readExportedExcel,
            exportValidExcel,
            updateStatusPanel,
          } = await import(chrome.runtime.getURL("module/helperFunctions.js"));

          updateStatusPanel("📦 Bắt đầu export...");

          const authData = JSON.parse(
            sessionStorage.getItem("web_authnResult")
          );
          if (!authData || !authData.access_token) {
            alert(
              "❌ Không tìm thấy access token! Hãy quay lại trang ess và đăng nhập lại."
            );
            return;
          }

          const token = authData.access_token;

          // ESS yêu cầu userName trong body SearchQuery (thiếu -> HTTP 500 body rỗng).
          // Lấy từ sessionStorage / JWT; nếu không có thì hỏi người dùng và nhớ lại.
          const decodeJwt = (t) => {
            try {
              const b64 = t.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
              return JSON.parse(decodeURIComponent(escape(atob(b64))));
            } catch (e) { return {}; }
          };
          const jwt = decodeJwt(token);
          const looksLikeCode = (v) => typeof v === "string" && /^[A-Za-z]{2,}-[A-Za-z0-9-]+$/.test(v);
          const candidates = [
            authData.userName, authData.username, authData.user_name,
            authData.profile?.userName, authData.profile?.username,
            authData.user?.userName, authData.user?.username,
            jwt.userName, jwt.username, jwt.user_name, jwt.preferred_username,
            jwt.unique_name, jwt.name, jwt.sub,
          ];
          let userName = candidates.find(looksLikeCode) || "";
          if (!userName) {
            try { userName = localStorage.getItem("__essUserName") || ""; } catch (e) {}
          }
          if (!userName) {
            userName = (prompt("Nhập userName ESS của bạn (vd: EMP-PPT-02706):") || "").trim();
            if (!userName) { alert("❌ Thiếu userName, không thể gọi SearchQuery."); return; }
            try { localStorage.setItem("__essUserName", userName); } catch (e) {}
          }
          updateStatusPanel(`👤 userName: ${userName}`);
          // Web ESS gửi 00:00 giờ VN (UTC+7) dạng ISO UTC, vd 2026-12-17 -> 2026-12-16T17:00:00.000Z.
          // Ghi rõ +07:00 để chạy đúng kể cả khi máy Windows đặt sai múi giờ.
          const toIso = (d) => new Date(d + "T00:00:00+07:00").toISOString();

          // Tách khoảng [fromDate .. toDate] thành từng ngày riêng lẻ để phân trang nhẹ,
          // tránh lỗi SQL OFFSET quá sâu (500/timeout) và tránh trượt trang khi tải nhiều ngày (2-3 GB).
          const buildDayList = (startStr, endStr) => {
            const list = [];
            const cur = new Date(startStr + "T00:00:00+07:00");
            const end = new Date(endStr + "T00:00:00+07:00");
            if (isNaN(cur) || isNaN(end) || cur > end) return [startStr];
            while (cur <= end) {
              const y = cur.getUTCFullYear();
              const vn = new Date(cur.getTime() + 7 * 3600 * 1000);
              const ds = `${vn.getUTCFullYear()}-${String(vn.getUTCMonth() + 1).padStart(2, "0")}-${String(vn.getUTCDate()).padStart(2, "0")}`;
              list.push(ds);
              cur.setUTCDate(cur.getUTCDate() + 1);
              void y;
            }
            return list;
          };

          const dayList = buildDayList(fromDate, toDate);

          // Mặc định tự động lưu vào Downloads/ESS_Images/<ngày>/ (đã tắt bong bóng Download -> 0 cần bấm chọn thư mục).
          // Chỉ hỏi chọn thư mục riêng khi người dùng tick "Chọn thư mục lưu riêng" trong Tùy chọn nâng cao.
          chosenDirHandle = null;
          if (useCustomFolder && (exportType === "valid" || exportType === "images")) {
            let reuseOk = false;
            if (globalThis.__essDirHandle && typeof globalThis.__essDirHandle.queryPermission === "function") {
              try {
                reuseOk = (await globalThis.__essDirHandle.queryPermission({ mode: "readwrite" })) === "granted";
              } catch (e) { reuseOk = false; }
            }
            if (reuseOk) {
              chosenDirHandle = globalThis.__essDirHandle;
              updateStatusPanel(`📁 Dùng lại thư mục đã chọn: "${chosenDirHandle.name}"`);
            } else {
              chosenDirHandle = await askSaveDirectory(updateStatusPanel);
              if (chosenDirHandle) globalThis.__essDirHandle = chosenDirHandle;
            }
          }

          updateStatusPanel(`📅 Quét ${dayList.length} ngày: ${dayList[0]} → ${dayList[dayList.length - 1]} (tự động phân trang lấy đủ 100%)`);

          try {
            for (let di = 0; di < dayList.length; di++) {
              const dayStr = dayList[di];
              const dayIso = toIso(dayStr);
              currentPage = 1;
              let dayTotal = 0;
              let dayFetched = 0;

              do {
                while (globalThis.__essControl && globalThis.__essControl.paused && !globalThis.__essControl.cancelled) {
                  await new Promise((r) => setTimeout(r, 250));
                }
                if (globalThis.__essControl && globalThis.__essControl.cancelled) {
                  updateStatusPanel("🛑 Đã dừng lấy dữ liệu theo yêu cầu.");
                  return;
                }

                const dayPct = dayTotal > 0 ? Math.min(99, Math.round((dayFetched / dayTotal) * 100)) : 0;
                const overallPct = Math.min(99, Math.round(((di + dayPct / 100) / dayList.length) * 100));
                updateStatusPanel(
                  dayTotal > 0
                    ? `🔎 [${dayStr}] Trang ${currentPage} (${dayFetched}/${dayTotal}) — Tổng đã gom: ${imageList.length}`
                    : `🔎 [${dayStr}] Đang lấy trang ${currentPage}...`,
                  { progress: true, pct: overallPct }
                );

                // Gọi SearchQuery, đọc dạng text rồi mới parse; thử lại tối đa 4 lần với lỗi 5xx / body rỗng.
                let data = null;
                let lastErr = "";
                for (let attempt = 1; attempt <= 4 && !data; attempt++) {
                  if (currentPage === 1 && attempt === 3 && pageSize !== 8) {
                    pageSize = 8; // web dùng pageSize 8: thử lại với giá trị này
                    updateStatusPanel("↘️ Thử pageSize = 8 (giống web)...");
                  }
                  const response = await fetch(`${baseURL}SearchQuery/`, {
                    method: "POST",
                    headers: {
                      "Content-Type": "application/json",
                      Authorization: `Bearer ${token}`,
                    },
                    body: JSON.stringify({
                      page: currentPage,
                      pageSize: pageSize,
                      imageType: imageType,
                      fromDate: dayIso,
                      toDate: dayIso,
                      userName: userName,
                      assessmentResult: null,
                    }),
                  });
                  const text = await response.text();
                  let parsed = null;
                  try { parsed = text ? JSON.parse(text) : null; } catch (e) { /* không phải JSON */ }

                  if (response.ok && parsed) { data = parsed; break; }

                  lastErr = response.ok
                    ? `[${dayStr}] trang ${currentPage}: server trả body rỗng/không phải JSON (HTTP ${response.status})`
                    : `[${dayStr}] trang ${currentPage}: HTTP ${response.status}${parsed?.message ? " - " + parsed.message : text ? " - " + text.slice(0, 200) : ""}`;
                  if (response.status === 401 || response.status === 403) {
                    throw new Error(`${lastErr}. Token hết hạn — vào lại trang ESS, đăng nhập lại rồi thử lại.`);
                  }
                  updateStatusPanel(`⚠️ ${lastErr} — thử lại lần ${attempt}/4...`);
                  await new Promise((r) => setTimeout(r, 1500 * attempt));
                }
                if (!data) {
                  throw new Error(`${lastErr}. Thử thu hẹp khoảng ngày hoặc giảm pageSize.`);
                }

                if (currentPage === 1) {
                  dayTotal = Number(data.items?.[0]?.TotalRecords || data.totalCount || 0);
                  totalRecords += dayTotal;
                  updateStatusPanel(`🖼️ [${dayStr}] Có ${dayTotal} ảnh (tổng cộng dồn: ${totalRecords})`);
                }

                if (!globalThis.__essDebug && data.items && data.items[0]) {
                  globalThis.__essDebug = { searchItemKeys: Object.keys(data.items[0]), firstItem: data.items[0], imageType };
                }
                if (data.items && data.items.length > 0) {
                  allItems.push(...data.items);
                  const images = data.items.map((item) => item.ImageName);
                  imageList.push(...images);
                  dayFetched += data.items.length;
                }

                if (!data.items || data.items.length === 0) break; // hết dữ liệu của ngày này
                currentPage++;
              } while (dayFetched < dayTotal);
            }

            if (imageList.length > 0) {
              if (exportType === "excel") {
                await exportToExcel(imageList, imageType, token, baseURL);
                setTimeout(() =>
                  updateStatusPanel("✅ Xuất dữ liệu thành công!")
                );
              } else if (exportType === "images") {
                await downloadImages(
                  imageList,
                  token,
                  baseURL,
                  updateStatusPanel,
                  Object.fromEntries(allItems.map((it) => [it.ImageName, it.ImageUri])),
                  imageType,
                  speedMode,
                  chosenDirHandle
                );
                setTimeout(() =>
                  updateStatusPanel("✅ Xuất dữ liệu thành công!")
                );
              } else if (exportType === "valid") {
                await exportValidImages(
                  selectedFile,
                  imageList,
                  token,
                  baseURL,
                  readUserExcel,
                  fetchExportedExcel,
                  readExportedExcel,
                  exportValidExcel,
                  downloadImages,
                  updateStatusPanel
                );
              }
            } else {
              updateStatusPanel("❌ Không tìm thấy ảnh!");
            }
          } catch (error) {
            console.error("Error:", error);
            updateStatusPanel(`❌ Lỗi: ${error.message}`);
          }
        })();

        async function exportValidImages(
          file,
          imageList,
          token,
          baseURL,
          readUserExcel,
          fetchExportedExcel,
          readExportedExcel,
          exportValidExcel,
          downloadImages,
          updateStatusPanel
        ) {
          try {
            let essCodes = [];
            let filterByExcel = false;
            if (file) {
              essCodes = await readUserExcel(file);
              filterByExcel = true;
              updateStatusPanel(`📋 Lọc theo file Excel: ${essCodes.length} mã ESS CODE`);
            } else {
              updateStatusPanel("📋 Không chọn file Excel -> tải TẤT CẢ ảnh trong khoảng ngày đã chọn.");
            }

            // Lấy danh sách nhân viên trực tiếp từ ESS (/api/Employee/SearchData) để tự điền USERROLECODE & position
            // Cache 30 phút trong globalThis.__essEmpDir để không phải gọi lại nhiều lần trong cùng phiên.
            async function fetchEssEmployeeMap() {
              const CACHE_TTL = 30 * 60 * 1000;
              if (
                globalThis.__essEmpDir &&
                Date.now() - globalThis.__essEmpDir.ts < CACHE_TTL &&
                globalThis.__essEmpDir.map.size > 0
              ) {
                return globalThis.__essEmpDir.map;
              }
              const empUrl = "https://ess-unilever.com/ess/api/Employee/SearchData";
              const empMap = new Map();
              const shortPos = (roleName, roleCode) => {
                const rn = String(roleName || "").trim();
                if (rn.includes("-")) return rn.split("-")[0].trim();
                if (rn) return rn;
                const rc = String(roleCode || "").trim();
                return rc ? rc.split("-").pop() : "";
              };
              const addEmp = (e) => {
                if (!e || !e.employeeCode) return;
                const code = norm(e.employeeCode);
                const info = {
                  code,
                  name: String(e.employeeName || "").trim(),
                  roleCode: String(e.roleCode || "").trim(),
                  position: shortPos(e.roleName, e.roleCode),
                };
                if (!empMap.has(code)) empMap.set(code, info);
                const m = code.match(/(\d+)$/);
                if (m) {
                  const numKey = "#" + parseInt(m[1], 10);
                  if (!empMap.has(numKey)) empMap.set(numKey, info);
                }
                const nm = norm(e.employeeName).replace(/\s*\([^)]*\)\s*$/, "");
                if (nm && !empMap.has(nm)) empMap.set(nm, info);
              };

              // Thử entity: {} (lấy cả active & mới nghỉ); nếu lỗi thì fallback entity: { status: true }
              const queries = [{}, { status: true }];
              for (const entity of queries) {
                let page = 1;
                let total = 0;
                let fetched = 0;
                const empPageSize = 200;
                let ok = false;
                try {
                  do {
                    const res = await fetch(empUrl, {
                      method: "POST",
                      headers: {
                        "Content-Type": "application/json",
                        Authorization: `Bearer ${token}`,
                      },
                      body: JSON.stringify({
                        entity,
                        sortedColumns: {},
                        page,
                        pageSize: empPageSize,
                        hasPagging: 1,
                      }),
                    });
                    if (!res.ok) break;
                    const json = await res.json();
                    const items = Array.isArray(json.items) ? json.items : [];
                    if (page === 1) {
                      total = Number(items[0]?.totalRecords || json.totalCount || items.length);
                    }
                    items.forEach(addEmp);
                    fetched += items.length;
                    ok = true;
                    if (items.length === 0) break;
                    page++;
                  } while (fetched < total);
                } catch (err) {
                  console.warn("Không lấy được danh sách nhân viên ESS:", err);
                }
                if (ok && empMap.size > 0) break;
              }

              if (empMap.size > 0) {
                globalThis.__essEmpDir = { ts: Date.now(), map: empMap };
                updateStatusPanel(`👥 Đã tải Role nhân sự từ ESS thành công.`);
              }
              return empMap;
            }

            // ESS trả file Excel chi tiết rỗng, nên lọc trực tiếp từ kết quả SearchQuery
            const norm = (v) => String(v ?? "").trim().toUpperCase();
            const essEmpMap = await fetchEssEmployeeMap();
            const staff = filterByExcel ? (globalThis.__essStaff || new Map()) : new Map();
            // Mã nằm trong tên file: CI-12900-BHX-17284-... -> 12900 ; cửa hàng: STR-BHX-17284
            const parts = (n) => String(n || "").split("-");
            const roleOf = (pos) => {
              const p = norm(pos);
              if (!p) return "";
              if (p === "SA BPC" || p.startsWith("SIP")) return "ROLE-A-SIP";
              if (p.startsWith("SA")) return "ROLE-A-SA";
              if (p === "SR") return "ROLE-A-SR";
              if (p === "FC") return "ROLE-A-FC";
              return "";
            };
            // Khử trùng allItems theo ImageName (tránh trùng dòng khi phân trang 4.000+ ảnh có ảnh mới phát sinh)
            const seenNames = new Set();
            const uniqueItems = [];
            for (const it of allItems) {
              if (!it || !it.ImageName || seenNames.has(it.ImageName)) continue;
              seenNames.add(it.ImageName);
              uniqueItems.push(it);
            }

            // Lấy mã nhân viên đầy đủ từ ImageUri (vd: library\image\20261219/checkin/emp-ppt-07071/... -> EMP-PPT-07071)
            const empCodeFromUri = (uri) => {
              const segs = String(uri || "").split(/[\\/]+/);
              for (const sg of segs) {
                if (/^[A-Za-z]{2,}-[A-Za-z0-9]+-\d+$/i.test(sg)) return sg.toUpperCase();
              }
              return "";
            };

            const filteredImages = [];
            for (let idx = 0; idx < uniqueItems.length; idx++) {
              const it = uniqueItems[idx];
              const pp = parts(it.ImageName);
              const uriCode = empCodeFromUri(it.ImageUri);
              const numKey = pp[1] ? "#" + parseInt(pp[1], 10) : "";
              const creatorKey = norm(it.ImageCreator).replace(/\s*\([^)]*\)\s*$/, "");
              const essInfo =
                (uriCode && essEmpMap.get(uriCode)) ||
                (numKey && essEmpMap.get(numKey)) ||
                (creatorKey && essEmpMap.get(creatorKey)) ||
                null;

              let info = null;
              if (filterByExcel) {
                info =
                  (uriCode && staff.get(uriCode)) ||
                  (numKey && staff.get(numKey)) ||
                  (creatorKey && staff.get(creatorKey));
                if (!info) continue;
              } else {
                info = {
                  code: (essInfo && essInfo.code) || uriCode || (pp[1] ? String(pp[1]) : ""),
                  name: (essInfo && essInfo.name) || it.ImageCreator || it.ImageCreatorName || "",
                  position: (essInfo && essInfo.position) || "",
                  roleCode: (essInfo && essInfo.roleCode) || "",
                };
              }
              const typeMap = { CI: "CheckIn", CO: "CheckOut" };
              const finalPosition = info.position || (essInfo && essInfo.position) || "";
              const finalRoleCode =
                it.RoleCode ||
                info.roleCode ||
                (essInfo && essInfo.roleCode) ||
                roleOf(finalPosition);
              filteredImages.push({
                TYPEOFPHOTO: it.ImageType || typeMap[pp[0]] || "",
                NAMEOFPHOTO: it.ImageName,
                CREATEDUSERCODE: info.code,
                CREATEDUSERNAME: String(it.ImageCreator || it.ImageCreatorName || info.name).replace(/\s*\([^)]*\)\s*$/, "").toUpperCase(),
                USERROLECODE: finalRoleCode,
                CREATEDTIME: it.CreatedTimeStr,
                LASTUPDATEDTIME: it.ImageTimeStr,
                STORECODE: pp.length > 3 ? `STR-${pp[2]}-${pp[3]}` : "",
                STORENAME: it.StoreName,
                position: finalPosition,
              });
              // Nhường main thread mỗi 500 dòng để trình duyệt không bị khựng
              if (idx > 0 && idx % 500 === 0) {
                await new Promise((r) => setTimeout(r, 0));
              }
            }
            const apiImageList = uniqueItems;
            updateStatusPanel(`✅ Khớp ${filteredImages.length}/${uniqueItems.length} ảnh theo ESS CODE`);
            console.log("Mẫu ESS CODE trong Excel:", essCodes.slice(0, 5));
            console.log("Mẫu CREATEDUSERCODE từ ESS:", apiImageList.slice(0, 5).map((i) => i.ImageName + " / " + i.ImageCreator));
            if (filteredImages.length === 0) {
              const d = globalThis.__essDebug || {};
              const cols = apiImageList[0] ? Object.keys(apiImageList[0]).join(", ") : "(không có dòng nào)";
              console.log("ESS debug:", d, "cột:", cols);
              updateStatusPanel(`❌ Không có ảnh hợp lệ khớp ESS CODE (ESS: ${apiImageList.length} ảnh, Excel: ${essCodes.length} mã). Xem Console để debug.`);
              return;
            }
            const validFileName = "Valid Images.xlsx";
            console.log("Tên file Excel:", validFileName);
            await exportValidExcel(filteredImages, validFileName, chosenDirHandle);
            const validImageNames = filteredImages.map(
              (img) => img.NAMEOFPHOTO
            );
            const uriMap = Object.fromEntries(allItems.map((it) => [it.ImageName, it.ImageUri]));
            await downloadImages(
              validImageNames,
              token,
              baseURL,
              updateStatusPanel,
              uriMap,
              imageType,
              speedMode,
              chosenDirHandle
            );
          } catch (error) {
            console.error("Lỗi:", error);
            updateStatusPanel(`❌ Lỗi xảy ra: ${error.message}`);
          }
        }
      }
    })
    .catch((error) => {
      console.error("Error loading ExportScreen:", error);
      document.getElementById("app").innerHTML = `
                <div class="section">
                    <h1>Error</h1>
                    <p>Failed to load export screen: ${error.message}</p>
                </div>
            `;
    });
}

window.initExport = initExport;
