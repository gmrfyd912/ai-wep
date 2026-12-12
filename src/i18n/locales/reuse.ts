/**
 * 같은 사진은 같은 결과 (사진 지문, 박사 승인 2026-12-12): 결과 화면 안내 + 관리자 "분석 시간" 화면의 다시 쓰기 칸.
 * 8개 언어를 이 파일에 모아 두고 각 언어 파일이 펼쳐 넣는다.
 */
export const reuseKo = {
  result_reused: "전에 분석한 사진과 같은 사진이라 저장된 결과를 바로 보여 드려요. 같은 사진은 언제나 같은 점수예요.",
  result_analysisInfo: "비드 인식 모델 {{model}} · 분석 버전 {{ver}}",
  result_samePhoto: "다른 교육생과 같은 사진이에요 ({{count}}명이 먼저 올림 · 처음 {{date}}). 평가 사진이라면 베꼈는지 확인해 보세요.",
  atm_reuseTitle: "같은 사진 결과 다시 쓰기",
  atm_reuseDesc: "같은 사진이 다시 들어오면 비드 인식을 다시 하지 않고 처음 결과를 그대로 보여 줘요. 점수가 언제나 같고, 비용을 아끼고, 분석이 바로 끝나요. 비드 인식 모델이나 분석 버전이 바뀌면 저절로 새로 분석해요.",
  atm_reuseSwitch: "다시 쓰기 켜기",
  atm_reuseOffNote: "끄면 같은 사진도 매번 새로 분석해요. 정확도를 시험할 때만 잠깐 꺼 두세요.",
  atm_reuseModel: "지금 비드 인식 모델: {{model}}",
  atm_reuseVersion: "지금 분석 버전: {{ver}}",
  atm_reuseCounts: "저장된 사진 {{photos}}장 · 다시 쓴 횟수 {{hits}}번 · 아낀 비드 인식 {{saved}}번",
  atm_reuseNotReady: "아직 준비 전이에요. Supabase에서 step56 SQL을 실행하면 시작돼요. 그전에는 지금처럼 매번 새로 분석해요.",
  atm_reuseExcluded: "저장된 결과를 다시 쓴 분석은 위 시간표와 평소 시간에서 빠져요.",
  atm_reuseFail: "바꾸지 못했어요. 인터넷을 확인하고 다시 해 주세요.",
};

export const reuseEn: typeof reuseKo = {
  result_reused: "This photo is the same as one analyzed before, so the saved result is shown right away. The same photo always gets the same score.",
  result_analysisInfo: "Bead detection model {{model}} · Analysis version {{ver}}",
  result_samePhoto: "Same photo as another trainee's ({{count}} uploaded it first · first on {{date}}). If this is an assessment photo, check whether it was copied.",
  atm_reuseTitle: "Reuse results for the same photo",
  atm_reuseDesc: "When the same photo comes in again, bead detection is not run again and the first result is shown as is. The score is always the same, it saves cost, and the analysis finishes right away. If the bead detection model or analysis version changes, the photo is analyzed fresh automatically.",
  atm_reuseSwitch: "Reuse on",
  atm_reuseOffNote: "When off, even the same photo is analyzed fresh every time. Turn it off only briefly when testing accuracy.",
  atm_reuseModel: "Current bead detection model: {{model}}",
  atm_reuseVersion: "Current analysis version: {{ver}}",
  atm_reuseCounts: "Saved photos {{photos}} · Times reused {{hits}} · Bead detections saved {{saved}}",
  atm_reuseNotReady: "Not ready yet. It starts once step56 SQL is run in Supabase. Until then, every photo is analyzed fresh as now.",
  atm_reuseExcluded: "Analyses that reused a saved result are left out of the time table above and the usual time.",
  atm_reuseFail: "Couldn't change it. Check the internet and try again.",
};

export const reuseVi: typeof reuseKo = {
  result_reused: "Ảnh này giống ảnh đã phân tích trước đây nên kết quả đã lưu được hiển thị ngay. Cùng một ảnh luôn có cùng một điểm.",
  result_analysisInfo: "Mô hình nhận diện đường hàn {{model}} · Phiên bản phân tích {{ver}}",
  result_samePhoto: "Ảnh giống ảnh của học viên khác ({{count}} người đã tải lên trước · lần đầu {{date}}). Nếu đây là ảnh đánh giá, hãy kiểm tra xem có bị sao chép không.",
  atm_reuseTitle: "Dùng lại kết quả cho cùng một ảnh",
  atm_reuseDesc: "Khi cùng một ảnh được gửi lại, hệ thống không nhận diện đường hàn lần nữa mà hiển thị nguyên kết quả đầu tiên. Điểm luôn giống nhau, tiết kiệm chi phí và phân tích xong ngay. Nếu mô hình nhận diện hoặc phiên bản phân tích thay đổi, ảnh sẽ tự động được phân tích lại.",
  atm_reuseSwitch: "Bật dùng lại",
  atm_reuseOffNote: "Khi tắt, cùng một ảnh cũng được phân tích lại mỗi lần. Chỉ tắt tạm khi kiểm tra độ chính xác.",
  atm_reuseModel: "Mô hình nhận diện hiện tại: {{model}}",
  atm_reuseVersion: "Phiên bản phân tích hiện tại: {{ver}}",
  atm_reuseCounts: "Ảnh đã lưu {{photos}} · Số lần dùng lại {{hits}} · Lần nhận diện tiết kiệm {{saved}}",
  atm_reuseNotReady: "Chưa sẵn sàng. Sẽ bắt đầu khi chạy SQL step56 trên Supabase. Trước đó, mỗi ảnh vẫn được phân tích mới như hiện nay.",
  atm_reuseExcluded: "Các lần phân tích dùng lại kết quả đã lưu không được tính vào bảng thời gian ở trên và thời gian thường lệ.",
  atm_reuseFail: "Không thay đổi được. Hãy kiểm tra Internet và thử lại.",
};

export const reuseTh: typeof reuseKo = {
  result_reused: "รูปนี้เหมือนกับรูปที่เคยวิเคราะห์แล้ว จึงแสดงผลที่บันทึกไว้ทันที รูปเดียวกันได้คะแนนเท่ากันเสมอ",
  result_analysisInfo: "โมเดลตรวจจับแนวเชื่อม {{model}} · เวอร์ชันการวิเคราะห์ {{ver}}",
  result_samePhoto: "รูปเดียวกับของผู้เข้าอบรมคนอื่น ({{count}} คนอัปโหลดก่อน · ครั้งแรก {{date}}) ถ้าเป็นรูปสำหรับการประเมิน โปรดตรวจสอบว่ามีการคัดลอกหรือไม่",
  atm_reuseTitle: "ใช้ผลเดิมซ้ำสำหรับรูปเดียวกัน",
  atm_reuseDesc: "เมื่อมีรูปเดียวกันส่งเข้ามาอีก จะไม่ตรวจจับแนวเชื่อมใหม่ แต่แสดงผลครั้งแรกตามเดิม คะแนนจึงเท่ากันเสมอ ประหยัดค่าใช้จ่าย และวิเคราะห์เสร็จทันที ถ้าโมเดลตรวจจับหรือเวอร์ชันการวิเคราะห์เปลี่ยน จะวิเคราะห์ใหม่ให้อัตโนมัติ",
  atm_reuseSwitch: "เปิดใช้ผลเดิมซ้ำ",
  atm_reuseOffNote: "ถ้าปิด รูปเดียวกันก็จะถูกวิเคราะห์ใหม่ทุกครั้ง ปิดไว้ชั่วคราวเฉพาะตอนทดสอบความแม่นยำ",
  atm_reuseModel: "โมเดลตรวจจับตอนนี้: {{model}}",
  atm_reuseVersion: "เวอร์ชันการวิเคราะห์ตอนนี้: {{ver}}",
  atm_reuseCounts: "รูปที่บันทึกไว้ {{photos}} รูป · ใช้ซ้ำ {{hits}} ครั้ง · ประหยัดการตรวจจับ {{saved}} ครั้ง",
  atm_reuseNotReady: "ยังไม่พร้อม จะเริ่มทำงานเมื่อรัน SQL step56 ใน Supabase ก่อนหน้านั้นทุกรูปจะถูกวิเคราะห์ใหม่เหมือนตอนนี้",
  atm_reuseExcluded: "การวิเคราะห์ที่ใช้ผลที่บันทึกไว้ซ้ำจะไม่ถูกนับในตารางเวลาด้านบนและเวลาปกติ",
  atm_reuseFail: "เปลี่ยนไม่ได้ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองอีกครั้ง",
};

export const reuseFil: typeof reuseKo = {
  result_reused: "Pareho ang larawang ito sa isang na-analyze na dati, kaya agad ipinapakita ang naka-save na resulta. Laging pareho ang iskor ng iisang larawan.",
  result_analysisInfo: "Modelo ng pagtukoy ng bead {{model}} · Bersyon ng pagsusuri {{ver}}",
  result_samePhoto: "Kaparehong litrato ng ibang trainee ({{count}} ang unang nag-upload · una noong {{date}}). Kung litrato ito para sa pagtatasa, tingnan kung kinopya ito.",
  atm_reuseTitle: "Muling gamitin ang resulta ng iisang larawan",
  atm_reuseDesc: "Kapag pumasok ulit ang parehong larawan, hindi na uulitin ang pagtukoy ng bead at ipapakita ang unang resulta. Laging pareho ang iskor, nakakatipid sa gastos, at agad natatapos ang pagsusuri. Kapag nagbago ang modelo o bersyon ng pagsusuri, kusa itong susuriin muli.",
  atm_reuseSwitch: "I-on ang muling paggamit",
  atm_reuseOffNote: "Kapag naka-off, sinusuri muli ang parehong larawan sa bawat pagkakataon. Patayin lang sandali kapag sinusubok ang katumpakan.",
  atm_reuseModel: "Kasalukuyang modelo ng pagtukoy: {{model}}",
  atm_reuseVersion: "Kasalukuyang bersyon ng pagsusuri: {{ver}}",
  atm_reuseCounts: "Naka-save na larawan {{photos}} · Muling ginamit {{hits}} beses · Natipid na pagtukoy {{saved}}",
  atm_reuseNotReady: "Hindi pa handa. Magsisimula ito kapag pinatakbo ang step56 SQL sa Supabase. Bago iyon, sinusuri muli ang bawat larawan gaya ngayon.",
  atm_reuseExcluded: "Hindi kasama sa talaan ng oras sa itaas at sa karaniwang oras ang mga pagsusuring muling gumamit ng naka-save na resulta.",
  atm_reuseFail: "Hindi ito mabago. Tingnan ang internet at subukang muli.",
};

export const reuseUz: typeof reuseKo = {
  result_reused: "Bu rasm avval tahlil qilingan rasm bilan bir xil, shuning uchun saqlangan natija darhol ko'rsatiladi. Bir xil rasm doim bir xil ball oladi.",
  result_analysisInfo: "Chok aniqlash modeli {{model}} · Tahlil versiyasi {{ver}}",
  result_samePhoto: "Boshqa tinglovchining rasmi bilan bir xil ({{count}} kishi avval yuklagan · birinchi marta {{date}}). Agar bu baholash rasmi bo'lsa, ko'chirilgan-ko'chirilmaganini tekshiring.",
  atm_reuseTitle: "Bir xil rasm natijasini qayta ishlatish",
  atm_reuseDesc: "Bir xil rasm yana kelsa, chok qayta aniqlanmaydi va birinchi natija o'zgarishsiz ko'rsatiladi. Ball doim bir xil bo'ladi, xarajat tejaladi va tahlil darhol tugaydi. Aniqlash modeli yoki tahlil versiyasi o'zgarsa, rasm avtomatik ravishda qaytadan tahlil qilinadi.",
  atm_reuseSwitch: "Qayta ishlatishni yoqish",
  atm_reuseOffNote: "O'chirilsa, bir xil rasm ham har safar qaytadan tahlil qilinadi. Faqat aniqlikni sinayotganda qisqa vaqtga o'chiring.",
  atm_reuseModel: "Hozirgi aniqlash modeli: {{model}}",
  atm_reuseVersion: "Hozirgi tahlil versiyasi: {{ver}}",
  atm_reuseCounts: "Saqlangan rasmlar {{photos}} · Qayta ishlatilgan {{hits}} marta · Tejalgan aniqlash {{saved}}",
  atm_reuseNotReady: "Hali tayyor emas. Supabase'da step56 SQL ishga tushirilgach boshlanadi. Ungacha har bir rasm hozirgidek qaytadan tahlil qilinadi.",
  atm_reuseExcluded: "Saqlangan natijani qayta ishlatgan tahlillar yuqoridagi vaqt jadvali va odatdagi vaqtga kirmaydi.",
  atm_reuseFail: "O'zgartirib bo'lmadi. Internetni tekshirib, qayta urinib ko'ring.",
};

export const reuseId: typeof reuseKo = {
  result_reused: "Foto ini sama dengan foto yang pernah dianalisis, jadi hasil yang tersimpan langsung ditampilkan. Foto yang sama selalu mendapat skor yang sama.",
  result_analysisInfo: "Model deteksi manik las {{model}} · Versi analisis {{ver}}",
  result_samePhoto: "Foto yang sama dengan milik peserta lain ({{count}} orang mengunggah lebih dulu · pertama {{date}}). Jika ini foto penilaian, periksa apakah foto ini disalin.",
  atm_reuseTitle: "Pakai ulang hasil untuk foto yang sama",
  atm_reuseDesc: "Jika foto yang sama masuk lagi, deteksi manik las tidak dijalankan ulang dan hasil pertama ditampilkan apa adanya. Skor selalu sama, biaya hemat, dan analisis langsung selesai. Jika model deteksi atau versi analisis berubah, foto otomatis dianalisis ulang.",
  atm_reuseSwitch: "Nyalakan pakai ulang",
  atm_reuseOffNote: "Jika dimatikan, foto yang sama pun dianalisis ulang setiap kali. Matikan sebentar saja saat menguji akurasi.",
  atm_reuseModel: "Model deteksi saat ini: {{model}}",
  atm_reuseVersion: "Versi analisis saat ini: {{ver}}",
  atm_reuseCounts: "Foto tersimpan {{photos}} · Dipakai ulang {{hits}} kali · Deteksi yang dihemat {{saved}}",
  atm_reuseNotReady: "Belum siap. Akan mulai setelah SQL step56 dijalankan di Supabase. Sebelum itu, setiap foto tetap dianalisis ulang seperti sekarang.",
  atm_reuseExcluded: "Analisis yang memakai ulang hasil tersimpan tidak dihitung dalam tabel waktu di atas dan waktu biasa.",
  atm_reuseFail: "Tidak bisa diubah. Periksa internet lalu coba lagi.",
};

export const reuseEs: typeof reuseKo = {
  result_reused: "Esta foto es igual a una analizada antes, así que se muestra al instante el resultado guardado. La misma foto siempre obtiene la misma puntuación.",
  result_analysisInfo: "Modelo de detección del cordón {{model}} · Versión de análisis {{ver}}",
  result_samePhoto: "Misma foto que la de otro alumno ({{count}} la subió antes · primera vez el {{date}}). Si es una foto de evaluación, compruebe si fue copiada.",
  atm_reuseTitle: "Reutilizar el resultado de la misma foto",
  atm_reuseDesc: "Cuando vuelve a llegar la misma foto, no se repite la detección del cordón y se muestra el primer resultado tal cual. La puntuación siempre es la misma, se ahorra costo y el análisis termina al instante. Si cambia el modelo de detección o la versión de análisis, la foto se analiza de nuevo automáticamente.",
  atm_reuseSwitch: "Reutilizar activado",
  atm_reuseOffNote: "Si se desactiva, incluso la misma foto se analiza de nuevo cada vez. Desactívelo solo un momento al probar la precisión.",
  atm_reuseModel: "Modelo de detección actual: {{model}}",
  atm_reuseVersion: "Versión de análisis actual: {{ver}}",
  atm_reuseCounts: "Fotos guardadas {{photos}} · Veces reutilizado {{hits}} · Detecciones ahorradas {{saved}}",
  atm_reuseNotReady: "Aún no está listo. Empieza cuando se ejecute el SQL step56 en Supabase. Hasta entonces, cada foto se analiza de nuevo como ahora.",
  atm_reuseExcluded: "Los análisis que reutilizaron un resultado guardado no se cuentan en la tabla de tiempos de arriba ni en el tiempo habitual.",
  atm_reuseFail: "No se pudo cambiar. Revise internet e inténtelo de nuevo.",
};
