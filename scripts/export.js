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

      fileUploadContainer.addEventListener("click", () => fileInput.click());
      fileInput.addEventListener("change", (event) => {
        if (event.target.files.length > 0) {
          selectedFile = event.target.files[0];
          fileName.textContent = selectedFile.name;
          const reader = new FileReader();
          reader.readAsDataURL(selectedFile);
          reader.onload = () => (selectedFileBase64 = reader.result);
        }
      });

      downloadValidImagesBtn.addEventListener("click", () =>
        exportData("valid")
      );
      document
        .getElementById("backToFunctionsFromExport")
        .addEventListener("click", initFunctionSelection);

      function exportData(exportType) {
        const fromDate = document.getElementById("fromDate").value;
        const toDate = document.getElementById("toDate").value;
        const imageType = document.getElementById("imageType").value;

        if (!selectedFile) {
          alert("Please upload an Excel file before exporting.");
          return;
        }
        if (!fromDate || !toDate) {
          alert("Please select both From Date and To Date");
          return;
        }
        if (
          !selectedFile.name.endsWith(".xlsx") &&
          !selectedFile.name.endsWith(".xls")
        ) {
          alert(
            "Invalid file format. Please upload an Excel file (.xlsx or .xls)."
          );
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
                          ],
                        },
                        () => {
                          updateStatusBtn("▶", false);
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
        selectedFileBase64
      ) {
        const allItems = [];
        (async () => {
          const baseURL = "https://ess-unilever.com/ess/api/AlbumMngt/";
          let pageSize = 48;
          let currentPage = 1;
          let totalRecords = 0;
          const imageList = [];
          const { base64ToFile } = await import(
            chrome.runtime.getURL("module/helperFunctions.js")
          );
          let selectedFile = base64ToFile(
            selectedFileBase64,
            "uploaded.xlsx",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          );

          const { exportToExcel, fetchExportedExcel } = await import(
            chrome.runtime.getURL("module/exportExcel.js")
          );
          const { downloadImages } = await import(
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
          // Web gửi ngày dạng ISO UTC của 00:00 giờ local, vd 2026-11-16 -> 2026-11-15T17:00:00.000Z
          const toIso = (d) => new Date(d + "T00:00:00").toISOString();
          const fromDateIso = toIso(fromDate);
          const toDateIso = toIso(toDate);

          try {
            do {
              if (globalThis.__essControl && globalThis.__essControl.cancelled) {
                updateStatusPanel("🛑 Đã dừng lấy dữ liệu theo yêu cầu.");
                return;
              }
              updateStatusPanel(`🔎 Đang lấy trang ${currentPage}...`, { progress: true });
              // Gọi SearchQuery, đọc dạng text rồi mới parse: tránh vỡ "Unexpected end of JSON input"
              // khi server trả body rỗng. Thử lại tối đa 3 lần với lỗi 5xx / body rỗng.
              let data = null;
              let lastErr = "";
              for (let attempt = 1; attempt <= 3 && !data; attempt++) {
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
                    fromDate: fromDateIso,
                    toDate: toDateIso,
                    userName: userName,
                    assessmentResult: null,
                  }),
                });
                const text = await response.text();
                let parsed = null;
                try { parsed = text ? JSON.parse(text) : null; } catch (e) { /* không phải JSON */ }

                if (response.ok && parsed) { data = parsed; break; }

                lastErr = response.ok
                  ? `trang ${currentPage}: server trả body rỗng/không phải JSON (HTTP ${response.status})`
                  : `trang ${currentPage}: HTTP ${response.status}${parsed?.message ? " - " + parsed.message : text ? " - " + text.slice(0, 200) : ""}`;
                if (response.status === 401 || response.status === 403) {
                  throw new Error(`${lastErr}. Token hết hạn — vào lại trang ESS, đăng nhập lại rồi thử lại.`);
                }
                updateStatusPanel(`⚠️ ${lastErr} — thử lại lần ${attempt}/3...`);
                await new Promise((r) => setTimeout(r, 1500 * attempt));
              }
              if (!data) {
                throw new Error(`${lastErr}. Thử thu hẹp khoảng ngày hoặc giảm pageSize.`);
              }

              if (currentPage === 1) {
                totalRecords = data.items?.[0]?.TotalRecords;
                  // totalRecords
                updateStatusPanel(`🖼️ Tổng số dòng: ${totalRecords}`);
              }

              if (currentPage === 1 && data.items && data.items[0]) {
                globalThis.__essDebug = { searchItemKeys: Object.keys(data.items[0]), firstItem: data.items[0], imageType };
              }
              if (data.items && data.items.length > 0) {
                allItems.push(...data.items);
                const images = data.items.map((item) => item.ImageName);
                imageList.push(...images);
              }

              if (!data.items || data.items.length === 0) break; // hết dữ liệu, tránh lặp vô hạn
              currentPage++;
            } while (imageList.length < totalRecords);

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
                  imageType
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
            const essCodes = await readUserExcel(file);
            updateStatusPanel(`🖼️ Tổng số ảnh cần xử lý: ${essCodes.length}`);
            const chunks = Math.ceil(essCodes.length / 48);
            updateStatusPanel(`🔄 Số chunk cần xử lý: ${chunks}`);

            // ESS trả file Excel chi tiết rỗng, nên lọc trực tiếp từ kết quả SearchQuery
            const norm = (v) => String(v ?? "").trim().toUpperCase();
            const lastNum = (v) => { const m = norm(v).match(/(\d+)$/); return m ? String(parseInt(m[1], 10)) : null; };
            const staff = globalThis.__essStaff || new Map();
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
            const filteredImages = [];
            for (let idx = 0; idx < allItems.length; idx++) {
              const it = allItems[idx];
              const pp = parts(it.ImageName);
              const info = staff.get("#" + parseInt(pp[1], 10)) || staff.get(norm(it.ImageCreator));
              if (!info) continue;
              const typeMap = { CI: "CheckIn", CO: "CheckOut" };
              filteredImages.push({
                TYPEOFPHOTO: it.ImageType || typeMap[pp[0]] || "",
                NAMEOFPHOTO: it.ImageName,
                CREATEDUSERCODE: info.code,
                CREATEDUSERNAME: String(it.ImageCreator || it.ImageCreatorName || info.name).replace(/\s*\([^)]*\)\s*$/, "").toUpperCase(),
                USERROLECODE: it.RoleCode || roleOf(info.position),
                CREATEDTIME: it.CreatedTimeStr,
                LASTUPDATEDTIME: it.ImageTimeStr,
                STORECODE: pp.length > 3 ? `STR-${pp[2]}-${pp[3]}` : "",
                STORENAME: it.StoreName,
                position: info.position,
              });
              // Nhường main thread mỗi 500 dòng để trình duyệt không bị khựng
              if (idx > 0 && idx % 500 === 0) {
                await new Promise((r) => setTimeout(r, 0));
              }
            }
            const apiImageList = allItems;
            updateStatusPanel(`✅ Khớp ${filteredImages.length}/${allItems.length} ảnh theo ESS CODE`);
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
            await exportValidExcel(filteredImages, validFileName);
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
              imageType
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
