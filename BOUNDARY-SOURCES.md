# Nguồn ranh giới tỉnh/thành Việt Nam (chi tiết cao)

Ứng dụng ưu tiên đọc file **GeoJSON** tại `geoBoundaries-VNM-ADM1.geojson` (hoặc TopoJSON). Để đường biên **chi tiết hơn** (bờ biển sát thực tế, ít “gãy”), có thể dùng một trong các nguồn dưới đây.

---

## 1. GADM (chi tiết cao, khuyến nghị)

- **Trang chọn nước & định dạng:** https://gadm.org/download_country.html  
  Chọn **Vietnam** → chọn **GeoJSON** (hoặc Shapefile) → tải.
- **Tải trực tiếp GeoPackage (22 MB, đủ ADM0–ADM2):**  
  https://geodata.ucdavis.edu/gadm/gadm4.1/gpkg/gadm41_VNM.gpkg  
  (Dùng QGIS hoặc [mapshaper](https://mapshaper.org/) để mở, export layer **ADM 1** ra GeoJSON.)
- **Tên tỉnh trong GADM:** property `NAME_1` hoặc `VARNAME_1`. Ứng dụng đã hỗ trợ đọc các property này.

**Cách dùng với app:** Export layer ADM1 từ file gpkg/shp ra file **GeoJSON**, đặt tên `geoBoundaries-VNM-ADM1.geojson` (hoặc đặt tên khác và cấu hình đường dẫn nếu bạn sửa code). Đặt file vào thư mục gốc project (cùng cấp với `src/`).

---

## 2. OpenStreetMap (Geofabrik) – chi tiết nhất, cần xử lý

- **Shapefile (631 MB):** https://download.geofabrik.de/asia/vietnam-latest-free.shp.zip  
  Trong zip có các layer; ranh giới hành chính thường nằm trong file dạng `gis_osm_*_free_1.shp`. Cần mở bằng QGIS, chọn layer admin (admin_level = 4 cho tỉnh), export ra GeoJSON.
- **PBF (304 MB, dữ liệu thô):** https://download.geofabrik.de/asia/vietnam-latest.osm.pbf  
  Dùng công cụ như ogr2ogr, osmium, QGIS + plugin để trích xuất boundary relations admin_level=4 rồi chuyển sang GeoJSON.

OSM thường có đường bờ biển rất chi tiết; sau khi có GeoJSON từng tỉnh, đặt tên/format tương thích với app (feature có `NAME_1` hoặc `shapeName`/`name`) để app đọc được.

---

## 3. geoBoundaries (đang dùng)

- **Full resolution GeoJSON:** https://github.com/wmgeolab/geoBoundaries/raw/9469f09/releaseData/gbOpen/VNM/ADM1/geoBoundaries-VNM-ADM1.geojson  
- **Full resolution TopoJSON:** https://github.com/wmgeolab/geoBoundaries/raw/9469f09/releaseData/gbOpen/VNM/ADM1/geoBoundaries-VNM-ADM1.topojson  
- **Metadata (API):** https://www.geoboundaries.org/api/current/gbOpen/VNM/ADM1/

Đây là nguồn mặc định; nếu cần chi tiết hơn nữa thì chuyển sang GADM hoặc OSM như trên.

---

## Tóm tắt

| Nguồn        | Độ chi tiết | Dung lượng | Cách dùng với app                          |
|-------------|-------------|------------|--------------------------------------------|
| geoBoundaries | Trung bình  | ~700 KB   | Tải GeoJSON, đặt tên `geoBoundaries-VNM-ADM1.geojson` |
| GADM        | Cao         | ~22 MB (gpkg) | Tải gpkg → export ADM1 ra GeoJSON → đặt tên như trên |
| OSM Geofabrik | Rất cao    | 300–600 MB | Trích boundary ADM1 → GeoJSON → đặt tên tương thích   |

Sau khi có file GeoJSON mới, đặt vào thư mục gốc project và khởi động lại server.
