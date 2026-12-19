export async function fetchExcelChunks(imageList, imageType, token, baseURL) {
  const chunkSize = 48;
  const imageChunks = [];
  for (let i = 0; i < imageList.length; i += chunkSize) {
    imageChunks.push(imageList.slice(i, i + chunkSize));
  }

  const workbooks = [];
  globalThis.__essDebug = globalThis.__essDebug || {};
  const dbg = (globalThis.__essDebug.chunks = []);

  for (let i = 0; i < imageChunks.length; i++) {
    const chunk = imageChunks[i];
    console.log(`Fetching chunk ${i + 1}...`, chunk);

    try {
      const response = await fetch(`${baseURL}ExportSelectedAlbum`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          imageName: chunk.join(";"),
          imageType: imageType,
        }),
      });

      if (!response.ok) {
        console.error(
          `❌ Export request failed for chunk ${i + 1}: ${response.status}`
        );
        dbg.push(`chunk ${i + 1}: HTTP ${response.status}`);
        continue;
      }

      const blob = await response.blob();
      const arrayBuffer = await blob.arrayBuffer();
      const data = new Uint8Array(arrayBuffer);
      const workbook = XLSX.read(data, {
        type: "array"
      });

      workbooks.push(workbook);
      dbg.push(
        `chunk ${i + 1}: ${blob.size} bytes, type=${blob.type}, sheets=[${workbook.SheetNames.join("|")}], rows=` +
          workbook.SheetNames.map((n) => XLSX.utils.sheet_to_json(workbook.Sheets[n]).length).join("|") +
          `, imgs=${chunk.length}, first=${chunk[0]}`
      );
    } catch (error) {
      console.error(`❌ Error fetching chunk ${i + 1}:`, error);
    }
  }

  return workbooks;
}

export function mergeExcelFiles(workbooks) {
  const finalWorkbook = XLSX.utils.book_new();

  workbooks.forEach((wb) => {
    wb.SheetNames.forEach((sheetName) => {
      const sheet = wb.Sheets[sheetName];
      if (!finalWorkbook.SheetNames.includes(sheetName)) {
        XLSX.utils.book_append_sheet(finalWorkbook, sheet, sheetName);
      } else {
        const existingSheet = finalWorkbook.Sheets[sheetName];
        const newData = XLSX.utils.sheet_to_json(sheet);
        XLSX.utils.sheet_add_json(existingSheet, newData, {
          origin: -1,
          skipHeader: true,
        });
      }
    });
  });

  return finalWorkbook;
}

export function downloadExcelFile(workbook, fileName = "Exported_Images.xlsx") {
  const excelData = XLSX.write(workbook, {
    bookType: "xlsx",
    type: "array"
  });
  const blob = new Blob([excelData], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });

  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}
export async function fetchStoreData(empIds, filterDate,updateStatusPanel) {
  const storeUrl = "https://ess-unilever.com/ess/api/map/getEmployeeStoreRpt";
  const token = getToken();
  if (!token) return;

  updateStatusPanel(`📦 Bắt đầu xuất dữ liệu Store cho ${empIds.length} nhân viên...`);

  const allData = [];
  for (let i = 0; i < empIds.length; i++) {
      const empId = empIds[i];
      updateStatusPanel(`🔍 Đang lấy dữ liệu Store cho nhân viên ${empId} (${i + 1}/${empIds.length})...`);
      try {
          const stores = await fetchAPI(storeUrl, { filterDate, employeeCode: empId }, token);
          stores.forEach(store => {
              allData.push({
                  EmployeeCode: empId,
                  StoreCode: store.storeCode,
                  StoreName: store.storeName,
                  StoreAddress: store.storeAddress,
                  StoreStatus: store.storeStatus,
                  StoreType: store.storeType,
                  Latitude: store.latitude,
                  Longitude: store.longitude,
                  CheckInTime1: formatDateTime(store.checkInTime1),
                  CheckInImage1: store.checkInImage1,
                  CheckInLatitude: store.checkInLatitude,
                  CheckInLongitude: store.checkInLongitude,
                  CheckInTime2:formatDateTime( store.checkInTime2),
                  CheckInImage2: store.checkInImage2,
                  CheckOutTime1: formatDateTime(store.checkOutTime1),
                  CheckOutImage1: store.checkOutImage1,
                  CheckOutLatitude: store.checkOutLatitude,
                  CheckOutLongitude: store.checkOutLongitude,
                  CheckOutTime2: formatDateTime(store.checkOutTime2),
                  CheckOutImage2: store.checkOutImage2,
                  StatusOrdinal: store.statusOrdinal
              });
          });
      } catch (error) {
          console.error(`Error for ${empId}:`, error);
          updateStatusPanel(`❌ Lỗi khi lấy dữ liệu cho ${empId}: ${error.message}`);
      }
      // Delay 1 giây giữa các request
      if (i < empIds.length - 1) {
          updateStatusPanel(`⏳ Đợi 1 giây trước khi xử lý nhân viên tiếp theo...`);
          await sleep(1000);
      }
  }

  updateStatusPanel(`📝 Đang xuất file Excel...`);
  exportToExcelV2(allData, "EmployeeStores", `Employee_Stores_${filterDate}.xlsx`);
  updateStatusPanel(`✅ Đã xuất file Employee_Stores_${filterDate}.xlsx thành công!`);
}

export async function fetchTrackingData(empIds, filterDate,updateStatusPanel) {
  const storeUrl = "https://ess-unilever.com/ess/api/map/getEmployeeStoreRpt";
  const trackingUrl = "https://ess-unilever.com/ess/api/map/getEmployeeTrackings";
  const token = getToken();
  if (!token) return;

  updateStatusPanel(`📦 Bắt đầu xuất dữ liệu Tracking cho ${empIds.length} nhân viên...`);

  const allData = [];
  for (let i = 0; i < empIds.length; i++) {
      const empId = empIds[i];
      updateStatusPanel(`🔍 Đang lấy dữ liệu Tracking cho nhân viên ${empId} (${i + 1}/${empIds.length})...`);
      try {
          const stores = await fetchAPI(storeUrl, { filterDate, employeeCode: empId }, token);
          for (const store of stores) {
              const storeCode = store.storeCode;
              try {
                  const trackings = await fetchAPI(trackingUrl, { filterDate, employeeCode: empId, storeCode }, token);
                  if (trackings.length === 0) {
                      allData.push({
                          EmployeeCode: empId,
                          StoreCode: storeCode,
                          StoreName: store.storeName,
                          StoreAddress: store.storeAddress,
                          StoreStatus: store.storeStatus,
                          CheckInTime1: formatDateTime(store.checkInTime1),
                          CheckOutTime1: formatDateTime(store.checkOutTime1),
                          TrackingLatitude: null,
                          TrackingLongitude: null,
                          TrackingTime: null,
                          TrackingColor: null,
                          TrackingOrdinal: null
                      });
                  } else {
                      trackings.forEach(tracking => {
                          allData.push({
                              EmployeeCode: empId,
                              StoreCode: storeCode,
                              StoreName: store.storeName,
                              StoreAddress: store.storeAddress,
                              StoreStatus: store.storeStatus,
                              CheckInTime1: formatDateTime(store.checkInTime1),
                              CheckOutTime1: formatDateTime(store.checkOutTime1),
                              TrackingLatitude: tracking.latitude,
                              TrackingLongitude: tracking.longitude,
                              TrackingTime: formatDateTime(tracking.time),
                              TrackingColor: tracking.color,
                              TrackingOrdinal: tracking.ordinal
                          });
                      });
                  }
              } catch (error) {
                  console.error(`Error fetching tracking for ${empId} at ${storeCode}:`, error);
                  updateStatusPanel(`❌ Lỗi khi lấy tracking cho ${empId} tại ${storeCode}: ${error.message}`);
              }
          }
      } catch (error) {
          console.error(`Error fetching stores for ${empId}:`, error);
          updateStatusPanel(`❌ Lỗi khi lấy store cho ${empId}: ${error.message}`);
      }
      // Delay 1 giây giữa các request
      if (i < empIds.length - 1) {
          updateStatusPanel(`⏳ Đợi 1 giây trước khi xử lý nhân viên tiếp theo...`);
          await sleep(1000);
      }
  }

  updateStatusPanel(`📝 Đang xuất file Excel...`);
  exportToExcelV2(allData, "EmployeeTracking", `Employee_Tracking_${filterDate}.xlsx`);
  updateStatusPanel(`✅ Đã xuất file Employee_Tracking_${filterDate}.xlsx thành công!`);
}
function formatDateTime(dateTimeStr) {
  if (!dateTimeStr) return null; // Nếu null hoặc undefined, trả về null
  const date = new Date(dateTimeStr);
  
  const formatted = 
  `${String(date.getHours()).padStart(2, '0')}:` +
`${String(date.getMinutes()).padStart(2, '0')}:` +
  `${String(date.getSeconds()).padStart(2, '0')} ` +
                    `${String(date.getDate()).padStart(2, '0')}/` +
                    `${String(date.getMonth() + 1).padStart(2, '0')}/` +
                    `${date.getFullYear()}`;
  return formatted;
}

// Hàm chính để export Excel
export async function exportToExcel(imageList, imageType, token, baseURL) {
  const workbooks = await fetchExcelChunks(
    imageList,
    imageType,
    token,
    baseURL
  );
  if (workbooks.length > 0) {
    const finalWorkbook = mergeExcelFiles(workbooks);
    downloadExcelFile(finalWorkbook);
  } else {
    console.error("❌ No data available to export.");
  }
}
export async function fetchExportedExcel(imageList, imageType, token, baseURL) {
  const workbooks = await fetchExcelChunks(
    imageList,
    imageType,
    token,
    baseURL
  );

  if (workbooks.length > 0) {
    const finalWorkbook = mergeExcelFiles(workbooks);
    const excelData = XLSX.write(finalWorkbook, {
      bookType: "xlsx",
      type: "array",
    });

    return new Blob([excelData], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
  } else {
    console.error("❌ No data available to export.");
    return null;
  }
}



// Hàm lấy token
function getToken() {
  const authData = JSON.parse(sessionStorage.getItem("web_authnResult"));
  if (!authData || !authData.access_token) {
      alert("Không tìm thấy token. Vui lòng đăng nhập lại trên ESS.");
      return null;
  }
  return authData.access_token;
}
function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}
// Hàm gọi API chung
async function fetchAPI(url, payload, token) {
  const headers = {
      "Authorization": `Bearer ${token}`,
      "Content-Type": "application/json"
  };
  const response = await fetch(url, {
      method: "POST",
      headers: headers,
      body: JSON.stringify(payload)
  });
  if (!response.ok) {
      throw new Error(`Error fetching data: ${response.status}`);
  }
  return response.json();
}

// Hàm xuất Excel chung
function exportToExcelV2(data, sheetName, fileName) {
  const ws = XLSX.utils.json_to_sheet(data);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
  XLSX.writeFile(wb, fileName);
}

