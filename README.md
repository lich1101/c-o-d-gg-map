# GG Map Scraper (Web UI)

Du an tao giao dien web de nhap tu khoa va so luong, tu dong cuon danh sach Google Maps, mo tung dia diem va trich xuat thong tin. Ho tro xuat Excel/CSV va hien thi ket qua tren ban do.

## Yeu cau
- Node.js 18+

## Cai dat
```bash
cd "/Users/macbook/Desktop/cào  dữ liệu gg.map"
npm install
```

## Chay
```bash
npm start
```

Mo trinh duyet: `http://localhost:3000`

## Dang nhap
Mac dinh:
- Tai khoan: `admin`
- Mat khau: `123456`

## Cau hinh .env
Tao file `.env` (da co san `.env.example`):
```bash
APP_USER=admin
APP_PASS=123456
API_KEY=your_api_key_here
PORT=3000
# (Tuy chon) API key 2captcha de tu dong giai CAPTCHA
TWOCAPTCHA_API_KEY=your_2captcha_api_key
```

Co the doi nhanh bang bien moi truong:
```bash
APP_USER=youruser APP_PASS=yourpass API_KEY=yourapikey npm start
```

Neu khong set `API_KEY`, he thong tu tao va in ra trong terminal.

## Su dung
- Nhap tu khoa
- Nhap so luong can lay
- (Tuy chon) Nhap toa do tam + ban kinh (km)
- Co the click vao ban do de chon toa do tam
- Co the tim vi tri bang o tim kiem va bam \"Lay vi tri hien tai\"
- Co nut \"Zoom ket qua\" va \"Xoa toa do tam\" tren ban do
- Chon mo trinh duyet neu can giai CAPTCHA
- (Tuy chon) Nhap 2Captcha API Key de tu dong giai CAPTCHA
- Bam Bat dau

### Tu dong giai CAPTCHA voi 2Captcha
- Dang ky tai [2captcha.com](https://2captcha.com)
- Lay API key tai [Dashboard](https://2captcha.com/enterpage)
- Nhap key vao o \"2Captcha API Key\" hoac dat `TWOCAPTCHA_API_KEY` trong .env

## Ket qua
File du lieu duoc luu trong thu muc `output/`:
- `places-YYYYMMDD-HHMMSS.xlsx`
- `places-YYYYMMDD-HHMMSS.csv`

## API
Lay du lieu dang co (can dang nhap hoac dung API key):
```bash
curl -H "x-api-key: YOUR_API_KEY" http://localhost:3000/api/places
```

Bat dau scrape (co the truyen captchaApiKey):
```bash
curl -X POST -H "Content-Type: application/json" -H "x-api-key: YOUR_API_KEY" \
  -d '{"keyword":"quan bia Ha Noi","limit":10,"captchaApiKey":"YOUR_2CAPTCHA_KEY"}' \
  http://localhost:3000/api/start
```

## Luu y
- Google Maps co the thay doi giao dien bat ky luc nao, khi do can cap nhat selector.
- Neu bi CAPTCHA, hay giai tren trinh duyet mo ra, sau do quay lai UI.
