function initCheckGPS() {
    fetch(chrome.runtime.getURL("components/CheckGPSScreen.html"))
        .then((response) => {
            if (!response.ok) {
                throw new Error(`Failed to fetch CheckGPSScreen.html: ${response.status}`);
            }
            return response.text();
        })
        .then((html) => {
            document.getElementById("app").innerHTML = html;

            const exportStoreBtn = document.getElementById("exportStore");
            const exportGPSBtn = document.getElementById("exportGPSBtn");
            const fileInput = document.getElementById("uploadFile");
            const fileName = document.getElementById("file-name");
            const fileUploadContainer = document.querySelector(".file-upload");
            let selectedFile = null;
            let selectedFileBase64 = null;

            if (!exportStoreBtn || !exportGPSBtn || !fileInput || !fileName || !fileUploadContainer) {
                console.error("One or more elements not found.");
                document.getElementById("app").innerHTML = `
                    <div class="section">
                        <h1>Error</h1>
                        <p>Failed to load interface. Please try again.</p>
                    </div>`;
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

            exportStoreBtn.addEventListener("click", () => exportData("store"));
            exportGPSBtn.addEventListener("click", () => exportData("tracking"));
            document.getElementById("backToFunctionsFromExport").addEventListener("click", initFunctionSelection);

            async function exportData(exportType) {
                const date = document.getElementById("Date").value;
                const button = exportType === "store" ? exportStoreBtn : exportGPSBtn;

                if (!selectedFile) {
                    alert("Vui lòng upload file Excel trước khi xuất dữ liệu.");
                    return;
                }
                if (!date) {
                    alert("Vui lòng chọn ngày.");
                    return;
                }
                if (!selectedFile.name.endsWith(".xlsx") && !selectedFile.name.endsWith(".xls")) {
                    alert("Định dạng file không hợp lệ. Vui lòng upload file Excel (.xlsx hoặc .xls).");
                    return;
                }

                button.disabled = true;
                button.textContent = "Đang xử lý...";

                chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
                    const tabId = tabs[0].id;

                    // Step 1: Tạo container cho status panel
                    chrome.scripting.executeScript({
                        target: { tabId },
                        func: () => {
                            if (!document.getElementById("chrome-extension-ui")) {
                                const uiContainer = document.createElement("div");
                                uiContainer.id = "chrome-extension-ui";
                                document.body.appendChild(uiContainer);
                            }
                        },
                    }, () => {
                        // Step 2: Inject ui-component.js để hiển thị status panel
                        chrome.scripting.executeScript({
                            target: { tabId },
                            files: ["module/ui-component.js"],
                        }, () => {
                            // Step 3: Inject dependencies và chạy startExport
                            chrome.scripting.executeScript({
                                target: { tabId },
                                files: ["libs/xlsx.full.min.js", "module/exportExcel.js","module/helperFunctions.js"],
                            }, () => {
                                chrome.scripting.executeScript({
                                    target: { tabId },
                                    func: startExport,
                                    args: [date, exportType, selectedFileBase64],
                                }, () => {
                                    button.disabled = false;
                                    button.textContent = exportType === "store" ? "Tải dữ liệu Store" : "Tải dữ liệu định vị";
                                });
                            });
                        });
                    });
                });
            }

            function startExport(filterDate, exportType, selectedFileBase64) {
                (async () => {
                    const { fetchStoreData, fetchTrackingData } = await import(
                        chrome.runtime.getURL("module/exportExcel.js")
                    );
                    const {
                   
                        updateStatusPanel
                      } = await import(chrome.runtime.getURL("module/helperFunctions.js"));
                    function base64ToBinary(base64String) {
                        const base64Data = base64String.split(',')[1];
                        if (!base64Data) {
                            throw new Error("Không thể đọc dữ liệu base64 từ file Excel.");
                        }
                        const binaryString = atob(base64Data);
                        const data = new Uint8Array(binaryString.length);
                        for (let i = 0; i < binaryString.length; i++) {
                            data[i] = binaryString.charCodeAt(i);
                        }
                        return data;
                    }

                    // Đọc file Excel
                    const binaryData = base64ToBinary(selectedFileBase64);
                    const workbook = XLSX.read(binaryData, { type: "array" });
                    const sheet = workbook.Sheets[workbook.SheetNames[0]];
                    const jsonData = XLSX.utils.sheet_to_json(sheet);
                    const empIds = jsonData.map(row => row["ESS CODE"]).filter(code => code);

                    if (!empIds.length) {
                        alert("Không tìm thấy cột 'ESS CODE' hoặc danh sách trống.");
                        return;
                    }

                    // Gọi hàm tương ứng với status panel
                    if (exportType === "store") {
                        await fetchStoreData(empIds, filterDate, updateStatusPanel);
                    } else if (exportType === "tracking") {
                        await fetchTrackingData(empIds, filterDate, updateStatusPanel);
                    }
                })();
            }
        })
        .catch((error) => {
            console.error("Error loading CheckGPSScreen:", error);
            document.getElementById("app").innerHTML = `
                <div class="section">
                    <h1>Error</h1>
                    <p>Failed to load screen: ${error.message}</p>
                </div>`;
        });
}

window.initCheckGPS = initCheckGPS;