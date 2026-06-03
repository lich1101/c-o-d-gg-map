export function MapWorkspace() {
  return (
    <div className="page-stack">
      <section className="hero-card compact-hero">
        <div>
          <div className="hero-kicker">Module bản đồ</div>
          <h1>Tìm tọa độ Google theo luồng dễ hiểu</h1>
          <p>
            Màn hình bản đồ được tách riêng theo đúng nghiệp vụ người dùng: chọn từ khóa, xác định vùng, cấu hình quét và kiểm tra dữ liệu đầu ra.
          </p>
        </div>
        <div className="warning-card">
          <strong>Ghi chú migration</strong>
          <span>Engine crawler bản đồ đang được tách dần sang service SaaS mới. Trong lượt này tôi đã chuẩn hóa luồng UI và quyền hệ thống trước.</span>
        </div>
      </section>

      <section className="card-grid card-grid-2">
        <div className="panel-card">
          <div className="section-heading">Bước 1. Nhập từ khóa</div>
          <div className="field-block">
            <span>Từ khóa địa điểm</span>
            <input placeholder="Ví dụ: quán nướng, spa, nhà thuốc" readOnly />
          </div>
          <div className="tip-list">
            <div>Ưu tiên dùng một từ khóa chính cho một lần chạy để dữ liệu nhất quán.</div>
            <div>Không trộn nhiều nhu cầu tìm kiếm khác nhau trong cùng một job.</div>
          </div>
        </div>

        <div className="panel-card">
          <div className="section-heading">Bước 2. Chọn cách xác định vùng</div>
          <div className="mode-card-list">
            <div className="mode-card active"><strong>Vẽ vùng trực tiếp</strong><span>Phù hợp khi cần khoanh vùng quét chính xác theo bản đồ.</span></div>
            <div className="mode-card"><strong>Địa danh hành chính</strong><span>Chọn tỉnh/phường hoặc địa danh có ranh giới rõ ràng.</span></div>
            <div className="mode-card"><strong>Tâm + bán kính</strong><span>Dùng khi đã có tọa độ tâm và muốn quét theo bán kính cố định.</span></div>
          </div>
        </div>
      </section>

      <section className="card-grid card-grid-3">
        <div className="panel-card">
          <div className="section-heading">Hướng dẫn vẽ vùng</div>
          <div className="check-list">
            <div>1. Tìm khu vực trên bản đồ.</div>
            <div>2. Bấm bắt đầu vẽ.</div>
            <div>3. Click từng điểm bao quanh vùng cần quét.</div>
            <div>4. Double click để kết thúc polygon.</div>
          </div>
        </div>
        <div className="panel-card">
          <div className="section-heading">Tham số quét</div>
          <div className="check-list">
            <div>Giới hạn số lượng kết quả.</div>
            <div>Kích cỡ ô quét theo zoom.</div>
            <div>Bật/tắt lấy điểm ngoài vùng.</div>
            <div>Mở trình duyệt để xử lý CAPTCHA khi cần.</div>
          </div>
        </div>
        <div className="panel-card">
          <div className="section-heading">Quy tắc vận hành</div>
          <div className="check-list">
            <div>Mỗi tài khoản chỉ chạy 1 tiến trình cùng lúc.</div>
            <div>Không chạy đồng thời nhiều vùng trên cùng một user.</div>
            <div>Hoàn tất một lượt quét rồi mới đổi từ khóa hoặc đổi vùng.</div>
          </div>
        </div>
      </section>
    </div>
  );
}
