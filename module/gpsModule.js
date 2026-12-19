// Hàm lấy token
function getToken() {
    const authData = JSON.parse(sessionStorage.getItem("web_authnResult"));
    if (!authData || !authData.access_token) {
        alert("Không tìm thấy token. Vui lòng đăng nhập lại trên ESS.");
        return null;
    }
    return authData.access_token;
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

// Logic cho Store (xóa từ khóa export)
async function fetchStoreData(empIds, filterDate) {
    const storeUrl = "https://ess-unilever.com/ess/api/map/getEmployeeStoreRpt";
    const token = getToken();
    if (!token) return;

    const allData = [];
    for (const empId of empIds) {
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
                    CheckInTime1: store.checkInTime1,
                    CheckInImage1: store.checkInImage1,
                    CheckInLatitude: store.checkInLatitude,
                    CheckInLongitude: store.checkInLongitude,
                    CheckInTime2: store.checkInTime2,
                    CheckInImage2: store.checkInImage2,
                    CheckOutTime1: store.checkOutTime1,
                    CheckOutImage1: store.checkOutImage1,
                    CheckOutLatitude: store.checkOutLatitude,
                    CheckOutLongitude: store.checkOutLongitude,
                    CheckOutTime2: store.checkOutTime2,
                    CheckOutImage2: store.checkOutImage2,
                    StatusOrdinal: store.statusOrdinal
                });
            });
        } catch (error) {
            console.error(`Error for ${empId}:`, error);
        }
    }

    exportToExcelV2(allData, "EmployeeStores", `Employee_Stores_${filterDate}.xlsx`);
    console.log("Đã xuất file Employee_Stores.xlsx");
}

// Logic cho Tracking (xóa từ khóa export)
async function fetchTrackingData(empIds, filterDate) {
    const storeUrl = "https://ess-unilever.com/ess/api/map/getEmployeeStoreRpt";
    const trackingUrl = "https://ess-unilever.com/ess/api/map/getEmployeeTrackings";
    const token = getToken();
    if (!token) return;

    const allData = [];
    for (const empId of empIds) {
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
                            CheckInTime1: store.checkInTime1,
                            CheckOutTime1: store.checkOutTime1,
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
                                CheckInTime1: store.checkInTime1,
                                CheckOutTime1: store.checkOutTime1,
                                TrackingLatitude: tracking.latitude,
                                TrackingLongitude: tracking.longitude,
                                TrackingTime: tracking.time,
                                TrackingColor: tracking.color,
                                TrackingOrdinal: tracking.ordinal
                            });
                        });
                    }
                } catch (error) {
                    console.error(`Error fetching tracking for ${empId} at ${storeCode}:`, error);
                }
            }
        } catch (error) {
            console.error(`Error fetching stores for ${empId}:`, error);
        }
    }

    exportToExcelV2(allData, "EmployeeTracking", `Employee_Tracking_${filterDate}.xlsx`);
    console.log("Đã xuất file Employee_Tracking.xlsx");
}

// Không cần gán window ở đây vì dùng import động trong startExport