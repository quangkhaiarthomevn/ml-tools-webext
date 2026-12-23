# ESS Unilever API & Data Contract

## Auth & Identity (in ESS tab)
- Token: `JSON.parse(sessionStorage.getItem("web_authnResult")).access_token`
- Required `userName` in `SearchQuery` body (missing causes HTTP 500 empty body); matches `/^[A-Za-z]{2,}-[A-Za-z0-9-]+$/` (e.g. `EMP-PPT-02706`).

## Endpoints (`baseURL = "https://ess-unilever.com/ess/api/AlbumMngt/"`)
1. **`POST SearchQuery/`**
   - Body: `{ page, pageSize, imageType, fromDate, toDate, userName, assessmentResult: null }`
   - Response: `{ items: [{ TotalRecords, ImageName, ImageUri, ImageType, ImageCreator, ImageCreatorName, RoleCode, CreatedTimeStr, ImageTimeStr, StoreName, ... }] }`
2. **`GET ../Files/GetImageNoPrefix?img=<encoded>`**
   - `ImageUri` variants probed: `mixed` (`a\b\c/d/...`), `raw`, forward-slashed `a/b/c/d/...`, with and without `Authorization: Bearer <token>`.
   - Validated via magic bytes (`ffd8ff` JPEG, `89504e47` PNG, `47494638` GIF, `52494646..57454250` WEBP).
3. **`POST GetListImage`** (ZIP fallback)
   - Official web payload: `{ imageType, imageNames: ["CI-..."], ids: [null, ...] }` (placed first in `shapes`).
4. **`POST ExportSelectedAlbum`** (legacy, currently returns empty rows on ESS)
   - Body: `{ imageName: chunk.join(";"), imageType }`
5. **`POST ../Employee/SearchData`** (auto-populates `USERROLECODE` & `position` without needing user Excel)
   - Body: `{ entity: {} | { status: true }, sortedColumns: {}, page, pageSize: 200, hasPagging: 1 }`
   - Response: `{ items: [{ employeeCode, employeeName, roleCode, roleName, totalRecords }], totalCount }`

## Filename & Excel Mapping
- `ImageName` format: `<CI|CO>-<empNum>-<channel>-<storeNum>-...`
  - `TYPEOFPHOTO`: `CI` -> `CheckIn`, `CO` -> `CheckOut`
  - `STORECODE`: `STR-${pp[2]}-${pp[3]}`
  - Employee match: `staff.get("#" + parseInt(pp[1], 10)) || staff.get(norm(it.ImageCreator))`
- Role fallback (`roleOf(position)`):
  - `SA BPC` or `SIP*` -> `ROLE-A-SIP`
  - `SA*` -> `ROLE-A-SA`
  - `SR` -> `ROLE-A-SR`
  - `FC` -> `ROLE-A-FC`
- `Valid Images.xlsx` columns:
  `TYPEOFPHOTO`, `NAMEOFPHOTO`, `CREATEDUSERCODE`, `CREATEDUSERNAME`, `USERROLECODE`, `CREATEDTIME`, `LASTUPDATEDTIME`, `STORECODE`, `STORENAME`, `position`.
