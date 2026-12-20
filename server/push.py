"""휴대폰 알림(푸시) (설치용 앱 2단계, 박사 승인 2026-11-29).

- 앱이 로그인 뒤 Expo 알림 주소를 POST /push/token 으로 알려 준다 (언어도 함께). 로그아웃하면 지운다.
- 보내기는 Expo 알림 서버(https://exp.host)로. 키가 필요 없고, 안드로이드는 Expo 에 올린 Firebase 키로 간다.
- 종류: 돌발 OX 시작(live_ox) · 매일 문제 아직 안 풂(daily) · 같은 반 친구 진수식(launch).
  관리자 설정 app_settings 'push' 에서 종류별 켜기/끄기. 매일 문제 알림 시각은 예시 08:50 (한국 시간, 평일).
- 매일 문제 알림은 따로 예약 기능 없이, keep-awake 가 10분마다 /health 를 두드릴 때 시각이 지났고 오늘 안 보냈으면 보낸다.
"""
import threading
from datetime import datetime, timedelta, timezone

import requests
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

import accounts
import store

router = APIRouter()
KST = timezone(timedelta(hours=9))
EXPO_URL = "https://exp.host/--/api/v2/push/send"
KINDS = ("live_ox", "daily", "launch", "lesson_summary", "lesson_note", "purge_soon", "photo_done", "attend", "cert", "safety_open", "safety_close", "safety_handover", "safety_ppe",
         "notice", "notice_important", "notice_remind", "schedule_eve", "schedule_am", "cost_budget", "cost_spike", "cost_month",
         "feedback_new", "feedback_fixed", "feedback_answer", "feedback_status", "feedback_week", "ai_optout",
         "signup", "signup_wait")
SAME_SETTING = {"lesson_note": "lesson_summary", "notice_important": "notice", "notice_remind": "notice",
                "schedule_eve": "schedule", "schedule_am": "schedule",
                "feedback_new": "feedback", "feedback_fixed": "feedback", "feedback_answer": "feedback",
                "feedback_status": "feedback", "feedback_week": "feedback",
                "signup_wait": "signup"}   # 보충 설명 알림은 수업 요약 알림 설정을 따른다
DEFAULT = {"live_ox": True, "daily": False, "launch": True, "lesson_summary": True, "photo_done": True, "attend": True, "cert": True, "safety_open": True, "safety_close": True, "safety_handover": True, "safety_ppe": True, "notice": True, "schedule": True, "feedback": True, "signup": True, "daily_time": "08:50"}  # 시각은 예시. 매일 문제 알림은 기본 꺼짐(박사 확인 전)
LANGS = ("ko", "en", "vi", "th", "fil", "uz", "id", "es")

# 알림 문구 (8개 언어). {name} = 친구 이름
TEXT = {
    # 가입 알림 (박사 2026-12-20 "1단계 만들어"): 누가 가입하든 시스템 관리자에게. {name} = "이름 · 역할 · 반"
    "signup": {
        "ko": ("새 가입자가 있어요", "{name}"),
        "en": ("New member joined", "{name}"),
        "vi": ("Có thành viên mới", "{name}"),
        "th": ("มีสมาชิกใหม่", "{name}"),
        "fil": ("May bagong miyembro", "{name}"),
        "uz": ("Yangi a'zo qo'shildi", "{name}"),
        "id": ("Ada anggota baru", "{name}"),
        "es": ("Nuevo miembro", "{name}"),
    },
    "signup_wait": {
        "ko": ("가입 승인 요청이 왔어요", "{name}"),
        "en": ("Signup waiting for approval", "{name}"),
        "vi": ("Có đăng ký chờ duyệt", "{name}"),
        "th": ("มีการสมัครรออนุมัติ", "{name}"),
        "fil": ("May sign-up na naghihintay ng pag-apruba", "{name}"),
        "uz": ("Tasdiqlashni kutayotgan ro'yxatdan o'tish", "{name}"),
        "id": ("Ada pendaftaran menunggu persetujuan", "{name}"),
        "es": ("Registro pendiente de aprobación", "{name}"),
    },
    # 관리자 비용 사용 화면: {name} = "80%"·"100%" / 평소의 몇 배 (시스템 관리자에게만, 설정과 상관없이 보냄)
    "cost_budget": {
        "ko": ("비용 예산 알림", "이번 달 비용이 예산의 {name}를 넘었어요. 비용 사용 화면에서 확인해 주세요."),
        "en": ("Cost budget alert", "This month's cost passed {name} of the budget. Check the Cost screen."),
        "vi": ("Cảnh báo ngân sách", "Chi phí tháng này đã vượt {name} ngân sách. Hãy xem màn hình Chi phí."),
        "th": ("แจ้งเตือนงบประมาณ", "ค่าใช้จ่ายเดือนนี้เกิน {name} ของงบแล้ว โปรดดูหน้าค่าใช้จ่าย"),
        "fil": ("Alerto sa badyet", "Lumampas na sa {name} ng badyet ang gastos ngayong buwan. Tingnan ang screen ng Gastos."),
        "uz": ("Byudjet ogohlantirishi", "Bu oy xarajati byudjetning {name} dan oshdi. Xarajatlar ekranini tekshiring."),
        "id": ("Peringatan anggaran", "Biaya bulan ini melewati {name} dari anggaran. Periksa layar Biaya."),
        "es": ("Alerta de presupuesto", "El costo de este mes superó el {name} del presupuesto. Revisa la pantalla de Costos."),
    },
    # 매달 1일 지난달 비용 요약: {name} = 그 사람 언어로 만든 요약 글 (costs.monthly_text). 켜기/끄기는 비용 사용 화면의 요금표·예산에서
    "cost_month": {
        "ko": ("지난달 비용 요약", "{name}"),
        "en": ("Last month's cost", "{name}"),
        "vi": ("Chi phí tháng trước", "{name}"),
        "th": ("สรุปค่าใช้จ่ายเดือนที่แล้ว", "{name}"),
        "fil": ("Gastos noong nakaraang buwan", "{name}"),
        "uz": ("O'tgan oy xarajati", "{name}"),
        "id": ("Biaya bulan lalu", "{name}"),
        "es": ("Costo del mes pasado", "{name}"),
    },
    "cost_spike": {
        "ko": ("비용이 갑자기 늘었어요", "오늘 쓴 금액이 평소의 약 {name}배예요. 비용 사용 화면에서 확인해 주세요."),
        "en": ("Cost jumped today", "Today's cost is about {name}x the usual. Check the Cost screen."),
        "vi": ("Chi phí tăng đột ngột", "Chi phí hôm nay gấp khoảng {name} lần bình thường. Hãy xem màn hình Chi phí."),
        "th": ("ค่าใช้จ่ายเพิ่มขึ้นกะทันหัน", "วันนี้ใช้ประมาณ {name} เท่าของปกติ โปรดดูหน้าค่าใช้จ่าย"),
        "fil": ("Biglang tumaas ang gastos", "Mga {name}x ng karaniwan ang gastos ngayong araw. Tingnan ang screen ng Gastos."),
        "uz": ("Xarajat keskin oshdi", "Bugungi xarajat odatdagidan taxminan {name} baravar ko'p. Xarajatlar ekranini tekshiring."),
        "id": ("Biaya melonjak hari ini", "Biaya hari ini sekitar {name}x dari biasanya. Periksa layar Biaya."),
        "es": ("El costo subió de golpe", "El costo de hoy es unas {name} veces lo habitual. Revisa la pantalla de Costos."),
    },
    # 문의하기 (feedback.py): {name} = 그 사람 언어로 번역된 글 제목 (언어별 dict) / 주간 요약 글
    "feedback_new": {
        "ko": ("새 문의가 왔어요", "{name}"),
        "en": ("New feedback post", "{name}"),
        "vi": ("Có góp ý mới", "{name}"),
        "th": ("มีเรื่องแจ้งใหม่", "{name}"),
        "fil": ("May bagong ulat", "{name}"),
        "uz": ("Yangi murojaat", "{name}"),
        "id": ("Ada laporan baru", "{name}"),
        "es": ("Nueva consulta", "{name}"),
    },
    "feedback_fixed": {
        "ko": ("고쳐졌어요", "'{name}' 문제가 고쳐졌어요. 눌러서 확인해 주세요."),
        "en": ("It's fixed", "'{name}' has been fixed. Tap to see."),
        "vi": ("Đã sửa xong", "Vấn đề '{name}' đã được sửa. Nhấn để xem."),
        "th": ("แก้ไขแล้ว", "ปัญหา '{name}' แก้ไขแล้ว แตะเพื่อดู"),
        "fil": ("Naayos na", "Naayos na ang '{name}'. I-tap para makita."),
        "uz": ("Tuzatildi", "'{name}' muammosi tuzatildi. Ko'rish uchun bosing."),
        "id": ("Sudah diperbaiki", "Masalah '{name}' sudah diperbaiki. Ketuk untuk melihat."),
        "es": ("Ya está arreglado", "Se arregló '{name}'. Toca para verlo."),
    },
    "feedback_answer": {
        "ko": ("문의에 답이 달렸어요", "'{name}' 글에 답이 달렸어요."),
        "en": ("Your post got a reply", "There's a reply on '{name}'."),
        "vi": ("Có câu trả lời", "Bài '{name}' đã có câu trả lời."),
        "th": ("มีคำตอบแล้ว", "เรื่อง '{name}' มีคำตอบแล้ว"),
        "fil": ("May sagot na", "May sagot na sa '{name}'."),
        "uz": ("Javob keldi", "'{name}' xabariga javob yozildi."),
        "id": ("Ada balasan", "Ada balasan untuk '{name}'."),
        "es": ("Hay una respuesta", "Respondieron a '{name}'."),
    },
    "feedback_status": {
        "ko": ("문의 상태가 바뀌었어요", "'{name}' 글의 상태가 바뀌었어요."),
        "en": ("Status changed", "The status of '{name}' changed."),
        "vi": ("Trạng thái đã đổi", "Trạng thái của '{name}' đã thay đổi."),
        "th": ("สถานะเปลี่ยนแล้ว", "สถานะของ '{name}' เปลี่ยนแล้ว"),
        "fil": ("Nagbago ang status", "Nagbago ang status ng '{name}'."),
        "uz": ("Holat o'zgardi", "'{name}' holati o'zgardi."),
        "id": ("Status berubah", "Status '{name}' berubah."),
        "es": ("Cambió el estado", "Cambió el estado de '{name}'."),
    },
    "feedback_week": {
        "ko": ("지난주 문의 요약", "{name}"),
        "en": ("Last week's feedback", "{name}"),
        "vi": ("Tóm tắt góp ý tuần trước", "{name}"),
        "th": ("สรุปเรื่องแจ้งสัปดาห์ที่แล้ว", "{name}"),
        "fil": ("Buod ng mga ulat noong nakaraang linggo", "{name}"),
        "uz": ("O'tgan hafta murojaatlari", "{name}"),
        "id": ("Ringkasan laporan minggu lalu", "{name}"),
        "es": ("Resumen de la semana pasada", "{name}"),
    },
    # 공지·일정 게시판 (새 기능 8번): {name} = 그 사람 언어로 번역된 공지 제목 / 일정 한 줄 (언어별 dict 로 넘김)
    "notice": {
        "ko": ("새 공지", "{name}"), "en": ("New notice", "{name}"), "vi": ("Thông báo mới", "{name}"),
        "th": ("ประกาศใหม่", "{name}"), "fil": ("Bagong anunsiyo", "{name}"), "uz": ("Yangi e'lon", "{name}"),
        "id": ("Pengumuman baru", "{name}"), "es": ("Nuevo aviso", "{name}"),
    },
    "notice_important": {
        "ko": ("중요 공지", "{name} · 읽고 [확인했어요]를 눌러 주세요."),
        "en": ("Important notice", "{name} · Read it and tap [I've read it]."),
        "vi": ("Thông báo quan trọng", "{name} · Hãy đọc và bấm [Tôi đã đọc]."),
        "th": ("ประกาศสำคัญ", "{name} · อ่านแล้วแตะ [อ่านแล้ว]"),
        "fil": ("Mahalagang anunsiyo", "{name} · Basahin at i-tap ang [Nabasa ko na]."),
        "uz": ("Muhim e'lon", "{name} · O'qing va [O'qidim] ni bosing."),
        "id": ("Pengumuman penting", "{name} · Baca dan ketuk [Sudah saya baca]."),
        "es": ("Aviso importante", "{name} · Léelo y toca [Ya lo leí]."),
    },
    "notice_remind": {
        "ko": ("공지를 확인해 주세요", "{name}"), "en": ("Please check this notice", "{name}"),
        "vi": ("Hãy xem thông báo này", "{name}"), "th": ("โปรดอ่านประกาศนี้", "{name}"),
        "fil": ("Pakitingnan ang anunsiyong ito", "{name}"), "uz": ("Iltimos, e'lonni o'qing", "{name}"),
        "id": ("Silakan baca pengumuman ini", "{name}"), "es": ("Revisa este aviso", "{name}"),
    },
    "schedule_eve": {
        "ko": ("내일 일정", "{name}"), "en": ("Tomorrow", "{name}"), "vi": ("Lịch ngày mai", "{name}"),
        "th": ("กำหนดการพรุ่งนี้", "{name}"), "fil": ("Iskedyul bukas", "{name}"), "uz": ("Ertangi reja", "{name}"),
        "id": ("Jadwal besok", "{name}"), "es": ("Mañana", "{name}"),
    },
    "schedule_am": {
        "ko": ("오늘 일정", "{name}"), "en": ("Today", "{name}"), "vi": ("Lịch hôm nay", "{name}"),
        "th": ("กำหนดการวันนี้", "{name}"), "fil": ("Iskedyul ngayon", "{name}"), "uz": ("Bugungi reja", "{name}"),
        "id": ("Jadwal hari ini", "{name}"), "es": ("Hoy", "{name}"),
    },
    # 안전 점검 (새 기능 7번): {name} = 반 이름. 교사와 그 주 당번에게
    "safety_open": {
        "ko": ("실습장 창문 열기", "{name}: 실습장 창문을 연 사진이 아직 없어요. 당번은 창문을 열고 사진을 올려 주세요."),
        "en": ("Open the workshop windows", "{name}: no photo of the open workshop windows yet. Duty trainees, open the windows and upload a photo."),
        "vi": ("Mở cửa sổ xưởng", "{name}: chưa có ảnh cửa sổ xưởng đã mở. Người trực hãy mở cửa sổ và tải ảnh lên."),
        "th": ("เปิดหน้าต่างโรงฝึก", "{name}: ยังไม่มีรูปหน้าต่างโรงฝึกที่เปิดแล้ว เวรประจำวันโปรดเปิดหน้าต่างและอัปโหลดรูป"),
        "fil": ("Buksan ang mga bintana", "{name}: wala pang litrato ng bukas na bintana ng workshop. Mga naka-duty, buksan ang bintana at mag-upload ng litrato."),
        "uz": ("Ustaxona derazalarini oching", "{name}: ochilgan derazalar surati hali yo'q. Navbatchilar derazalarni ochib, surat yuklang."),
        "id": ("Buka jendela bengkel", "{name}: belum ada foto jendela bengkel yang sudah dibuka. Petugas piket, buka jendela dan unggah foto."),
        "es": ("Abrir las ventanas del taller", "{name}: aún no hay foto de las ventanas abiertas. Los de turno, abran las ventanas y suban una foto."),
    },
    "safety_close": {
        "ko": ("실습장 닫기", "{name}: 실습장 닫기 사진이 아직 없어요. 창문을 닫고, 가스 밸브를 잠그고, 메인 전원을 내린 뒤 사진을 올려 주세요."),
        "en": ("Close the workshop", "{name}: no closing photo yet. Close the windows, shut the gas valves, turn off the main power and upload a photo."),
        "vi": ("Đóng xưởng", "{name}: chưa có ảnh đóng xưởng. Đóng cửa sổ, khóa van khí, tắt nguồn chính rồi tải ảnh lên."),
        "th": ("ปิดโรงฝึก", "{name}: ยังไม่มีรูปการปิดโรงฝึก ปิดหน้าต่าง ปิดวาล์วแก๊ส ปิดไฟหลัก แล้วอัปโหลดรูป"),
        "fil": ("Isara ang workshop", "{name}: wala pang litrato ng pagsasara. Isara ang bintana, ang gas valve, patayin ang main power, at mag-upload ng litrato."),
        "uz": ("Ustaxonani yoping", "{name}: yopish surati hali yo'q. Derazalarni yoping, gaz ventillarini berkiting, asosiy tokni o'chiring va surat yuklang."),
        "id": ("Tutup bengkel", "{name}: belum ada foto penutupan. Tutup jendela, tutup katup gas, matikan listrik utama, lalu unggah foto."),
        "es": ("Cerrar el taller", "{name}: aún no hay foto del cierre. Cierren ventanas y válvulas de gas, apaguen la corriente principal y suban una foto."),
    },
    "safety_handover": {
        "ko": ("당번 인수인계", "{name}: 오늘은 금요일, 당번 인수인계 날이에요. 다음 주 당번은 앱에서 [인수인계 받았어요]를 눌러 주세요."),
        "en": ("Duty handover", "{name}: it's Friday, duty handover day. Next week's duty, tap [Handover received] in the app."),
        "vi": ("Bàn giao trực", "{name}: hôm nay thứ Sáu, ngày bàn giao trực. Người trực tuần sau hãy bấm [Đã nhận bàn giao] trong ứng dụng."),
        "th": ("ส่งต่อเวร", "{name}: วันนี้วันศุกร์ วันส่งต่อเวร เวรสัปดาห์หน้าโปรดแตะ [รับส่งต่อแล้ว] ในแอป"),
        "fil": ("Pasahan ng duty", "{name}: Biyernes ngayon, araw ng pasahan ng duty. Ang naka-duty sa susunod na linggo, i-tap ang [Natanggap ko na]."),
        "uz": ("Navbatchilikni topshirish", "{name}: bugun juma, navbatchilikni topshirish kuni. Keyingi hafta navbatchilari ilovada [Qabul qildim] ni bossin."),
        "id": ("Serah terima piket", "{name}: hari ini Jumat, hari serah terima piket. Petugas minggu depan, ketuk [Sudah diterima] di aplikasi."),
        "es": ("Relevo de turno", "{name}: hoy es viernes, día de relevo. Los de turno la próxima semana, toquen [Relevo recibido] en la app."),
    },
    "safety_ppe": {
        "ko": ("보호구 점검", "오늘 보호구 점검을 아직 안 했어요. 눌러서 착용 순서대로 점검해요."),
        "en": ("Protective gear check", "You haven't done today's gear check. Tap and check your gear in order."),
        "vi": ("Kiểm tra đồ bảo hộ", "Bạn chưa kiểm tra đồ bảo hộ hôm nay. Chạm để kiểm tra theo thứ tự."),
        "th": ("ตรวจอุปกรณ์ป้องกัน", "วันนี้ยังไม่ได้ตรวจอุปกรณ์ป้องกัน แตะเพื่อตรวจตามลำดับ"),
        "fil": ("Pagsuri ng PPE", "Hindi mo pa nasusuri ang PPE ngayon. I-tap at suriin ayon sa pagkakasunod."),
        "uz": ("Himoya vositalarini tekshirish", "Bugun himoya vositalarini hali tekshirmadingiz. Bosing va tartib bilan tekshiring."),
        "id": ("Cek APD", "Kamu belum cek APD hari ini. Ketuk dan cek sesuai urutan."),
        "es": ("Revisión de EPP", "Aún no hiciste la revisión del equipo de hoy. Toca y revisa en orden."),
    },
    # 선급 시험 D-7·D-3·D-1 (응시자에게). {name} = "SB01 CS-FC-2G/3G · D-3"
    "cert": {
        "ko": ("선급 시험이 다가와요", "{name} 시험이 다가와요. 눌러서 준비 상태를 보세요."),
        "en": ("Your class test is coming", "{name} test is coming. Tap to see how ready you are."),
        "vi": ("Kỳ thi đăng kiểm sắp đến", "Kỳ thi {name} sắp đến. Chạm để xem mức độ sẵn sàng."),
        "th": ("สอบสถาบันจัดชั้นใกล้แล้ว", "สอบ {name} ใกล้แล้ว แตะเพื่อดูความพร้อม"),
        "fil": ("Malapit na ang class test", "Malapit na ang {name} test. I-tap para makita kung handa ka na."),
        "uz": ("Klassifikatsiya imtihoni yaqin", "{name} imtihoni yaqin. Tayyorligingizni ko'rish uchun bosing."),
        "id": ("Ujian kelas sudah dekat", "Ujian {name} sudah dekat. Ketuk untuk melihat kesiapanmu."),
        "es": ("Se acerca tu examen de clasificación", "Se acerca el examen {name}. Toca para ver qué tan listo estás."),
    },
    # 선생님이 [출석 받기]를 눌렀다 (그 반 교육생에게)
    "attend": {
        "ko": ("출석 체크", "선생님이 출석을 받고 있어요. 눌러서 칠판의 번호 4자리를 넣어요."),
        "en": ("Attendance check", "Your teacher is taking attendance. Tap and enter the 4-digit number on the board."),
        "vi": ("Điểm danh", "Giáo viên đang điểm danh. Chạm và nhập 4 số trên bảng."),
        "th": ("เช็คชื่อ", "ครูกำลังเช็คชื่อ แตะแล้วใส่ตัวเลข 4 หลักบนกระดาน"),
        "fil": ("Attendance", "Nagtatala ng attendance ang guro. I-tap at ilagay ang 4 na numero sa pisara."),
        "uz": ("Davomat", "O'qituvchi davomat olmoqda. Bosing va doskadagi 4 xonali raqamni kiriting."),
        "id": ("Absensi", "Guru sedang mengambil absensi. Ketuk dan masukkan 4 angka di papan."),
        "es": ("Asistencia", "Tu profesor está tomando asistencia. Toca e ingresa el número de 4 dígitos de la pizarra."),
    },
    # 보낼 사진함(약한 와이파이 대비)에 보관했던 사진의 분석이 끝났다 (본인에게만)
    "photo_done": {
        "ko": ("사진 분석이 끝났어요", "보관했던 실습 사진을 올렸어요. 눌러서 결과를 보세요."),
        "en": ("Photo analysis is done", "Your saved practice photo was uploaded. Tap to see the result."),
        "vi": ("Đã phân tích xong ảnh", "Ảnh thực hành đã lưu đã được tải lên. Chạm để xem kết quả."),
        "th": ("วิเคราะห์รูปเสร็จแล้ว", "อัปโหลดรูปฝึกที่เก็บไว้แล้ว แตะเพื่อดูผล"),
        "fil": ("Tapos na ang pagsusuri ng larawan", "Na-upload na ang na-save mong larawan ng pagsasanay. I-tap para makita ang resulta."),
        "uz": ("Rasm tahlili tugadi", "Saqlangan amaliyot rasmingiz yuklandi. Natijani ko'rish uchun bosing."),
        "id": ("Analisis foto selesai", "Foto latihan yang disimpan sudah diunggah. Ketuk untuk melihat hasilnya."),
        "es": ("El análisis de la foto terminó", "Tu foto de práctica guardada se subió. Toca para ver el resultado."),
    },
    "live_ox": {
        "ko": ("돌발 OX!", "지금 문제가 나왔어요. 눌러서 바로 풀어요."),
        "en": ("Pop OX quiz!", "A question is live now. Tap to answer."),
        "vi": ("Câu hỏi OX bất ngờ!", "Có câu hỏi ngay bây giờ. Chạm để trả lời."),
        "th": ("ควิซ OX ด่วน!", "มีคำถามแล้วตอนนี้ แตะเพื่อตอบเลย"),
        "fil": ("Biglaang OX quiz!", "May tanong na ngayon. I-tap para sumagot."),
        "uz": ("Kutilmagan OX savol!", "Hozir savol chiqdi. Javob berish uchun bosing."),
        "id": ("Kuis OX dadakan!", "Ada pertanyaan sekarang. Ketuk untuk menjawab."),
        "es": ("¡Pregunta OX sorpresa!", "Hay una pregunta ahora. Toca para responder."),
    },
    "daily": {
        "ko": ("오늘의 문제", "오늘 문제를 아직 안 풀었어요. 3문제만 풀어 볼까요?"),
        "en": ("Today's questions", "You haven't done today's questions yet. Just 3 to go!"),
        "vi": ("Câu hỏi hôm nay", "Bạn chưa làm câu hỏi hôm nay. Chỉ 3 câu thôi!"),
        "th": ("คำถามวันนี้", "ยังไม่ได้ทำคำถามวันนี้ แค่ 3 ข้อเอง!"),
        "fil": ("Mga tanong ngayon", "Hindi mo pa nasasagot ang mga tanong ngayon. 3 lang!"),
        "uz": ("Bugungi savollar", "Bugungi savollarni hali yechmadingiz. Atigi 3 ta!"),
        "id": ("Soal hari ini", "Kamu belum mengerjakan soal hari ini. Cuma 3 soal!"),
        "es": ("Preguntas de hoy", "Aún no hiciste las preguntas de hoy. ¡Solo 3!"),
    },
    "launch": {
        "ko": ("'웰디의 조선소' 진수식", "{name} 님의 배가 진수했어요! 축하해 주세요."),
        "en": ("Weldy's Shipyard: ship launch", "{name}'s ship was just launched! Send a cheer."),
        "vi": ("Xưởng đóng tàu của Weldy: lễ hạ thủy", "Tàu của {name} vừa hạ thủy! Hãy chúc mừng nhé."),
        "th": ("อู่ต่อเรือของ Weldy: พิธีปล่อยเรือ", "เรือของ {name} เพิ่งปล่อยลงน้ำ! ไปแสดงความยินดีกัน"),
        "fil": ("Shipyard ni Weldy: paglulunsad ng barko", "Inilunsad na ang barko ni {name}! Batiin natin."),
        "uz": ("Weldyning kemasozlik zavodi: kemani suvga tushirish", "{name}ning kemasi suvga tushirildi! Tabriklang."),
        "id": ("Galangan Kapal Weldy: peluncuran kapal", "Kapal {name} baru diluncurkan! Beri selamat."),
        "es": ("El astillero de Weldy: botadura", "¡El barco de {name} fue botado! Felicítalo."),
    },
    # {name} = 수업 주제
    "lesson_summary": {
        "ko": ("수업 요약 도착", "{name} 수업 요약이 왔어요. 눌러서 읽어 보세요."),
        "en": ("Class summary arrived", "The summary of \"{name}\" is here. Tap to read."),
        "vi": ("Đã có tóm tắt buổi học", "Tóm tắt buổi học \"{name}\" đã đến. Chạm để đọc."),
        "th": ("สรุปการสอนมาแล้ว", "สรุปคาบ \"{name}\" มาแล้ว แตะเพื่ออ่าน"),
        "fil": ("Dumating ang buod ng klase", "Narito na ang buod ng \"{name}\". I-tap para basahin."),
        "uz": ("Dars xulosasi keldi", "\"{name}\" darsining xulosasi keldi. O'qish uchun bosing."),
        "id": ("Ringkasan kelas tiba", "Ringkasan kelas \"{name}\" sudah ada. Ketuk untuk membaca."),
        "es": ("Llegó el resumen de la clase", "Ya está el resumen de \"{name}\". Toca para leerlo."),
    },
    # 관리자: 오늘 AI 학습 사진 사용에 동의하지 않은(끈) 사람 수 (하루 한 번 묶음, 설정과 상관없이 보냄). {name} = 사람 수
    "ai_optout": {
        "ko": ("AI 학습 동의 안 함", "오늘 AI 학습 사진 사용에 동의하지 않은 사람이 {name}명 있어요. 눌러서 명단을 확인하세요."),
        "en": ("AI training not allowed", "{name} people did not allow AI training photo use today. Tap to see the list."),
        "vi": ("Không đồng ý học AI", "Hôm nay có {name} người không đồng ý dùng ảnh cho AI học. Chạm để xem danh sách."),
        "th": ("ไม่ยินยอมให้ AI เรียนรู้", "วันนี้มี {name} คนไม่ยินยอมให้ใช้รูปฝึก AI แตะเพื่อดูรายชื่อ"),
        "fil": ("Hindi pumayag sa AI training", "{name} tao ang hindi pumayag na gamitin ang litrato sa AI training ngayon. I-tap para makita ang listahan."),
        "uz": ("AI o'qitishga rozilik yo'q", "Bugun {name} kishi rasmlarini AI o'qitishda ishlatishga rozilik bermadi. Ro'yxatni ko'rish uchun bosing."),
        "id": ("Tidak setuju pelatihan AI", "Hari ini {name} orang tidak setuju fotonya dipakai untuk pelatihan AI. Ketuk untuk melihat daftar."),
        "es": ("Sin permiso para IA", "Hoy {name} personas no permitieron usar sus fotos para entrenar la IA. Toca para ver la lista."),
    },
    # 수료 1년 뒤 자동 삭제 7일 전 (설정과 상관없이 보냄: 개인정보 안내)
    "purge_soon": {
        "ko": ("AI W.E.P 기록 삭제 안내", "수료 후 1년 동안 쓰지 않아 7일 뒤 계정과 기록이 지워져요. 남기려면 담당 선생님께 알려 주세요."),
        "en": ("AI W.E.P records will be deleted", "Your account and records will be deleted in 7 days because they were unused for 1 year after graduation. Tell your teacher to keep them."),
        "vi": ("Thông báo xóa dữ liệu AI W.E.P", "Tài khoản và dữ liệu sẽ bị xóa sau 7 ngày vì không dùng 1 năm sau khi hoàn thành khóa. Muốn giữ lại hãy báo giáo viên."),
        "th": ("แจ้งลบข้อมูล AI W.E.P", "บัญชีและข้อมูลจะถูกลบใน 7 วัน เพราะไม่ได้ใช้ 1 ปีหลังจบหลักสูตร ถ้าต้องการเก็บไว้ โปรดแจ้งครู"),
        "fil": ("Buburahin ang record sa AI W.E.P", "Buburahin ang account at mga record sa loob ng 7 araw dahil hindi ginamit nang 1 taon matapos ang kurso. Sabihan ang guro kung gusto mong itago."),
        "uz": ("AI W.E.P yozuvlari o'chiriladi", "Kurs tugagach 1 yil ishlatilmagani uchun hisob va yozuvlar 7 kundan keyin o'chiriladi. Saqlab qolish uchun o'qituvchiga ayting."),
        "id": ("Data AI W.E.P akan dihapus", "Akun dan catatan akan dihapus dalam 7 hari karena tidak dipakai 1 tahun setelah lulus. Beri tahu guru jika ingin menyimpannya."),
        "es": ("Se borrarán tus datos de AI W.E.P", "Tu cuenta y registros se borrarán en 7 días porque no se usaron durante 1 año tras terminar el curso. Avisa a tu profesor si quieres conservarlos."),
    },
    # {name} = 헷갈린 내용 (한국어 주제 이름)
    "lesson_note": {
        "ko": ("선생님의 보충 설명", "{name} 보충 설명이 왔어요. 눌러서 읽어 보세요."),
        "en": ("Extra explanation from your teacher", "Your teacher sent an extra explanation. Tap to read. ({name})"),
        "vi": ("Giải thích thêm từ giáo viên", "Giáo viên đã gửi phần giải thích thêm. Chạm để đọc. ({name})"),
        "th": ("คำอธิบายเพิ่มเติมจากครู", "ครูส่งคำอธิบายเพิ่มเติมมาแล้ว แตะเพื่ออ่าน ({name})"),
        "fil": ("Dagdag na paliwanag mula sa guro", "Nagpadala ang guro ng dagdag na paliwanag. I-tap para basahin. ({name})"),
        "uz": ("O'qituvchidan qo'shimcha tushuntirish", "O'qituvchi qo'shimcha tushuntirish yubordi. O'qish uchun bosing. ({name})"),
        "id": ("Penjelasan tambahan dari guru", "Guru mengirim penjelasan tambahan. Ketuk untuk membaca. ({name})"),
        "es": ("Explicación adicional del profesor", "El profesor envió una explicación adicional. Toca para leerla. ({name})"),
    },
}

_http = requests.Session()
_daily_lock = threading.Lock()


def _err(status, code):
    raise HTTPException(status, {"code": code})


def settings():
    v = accounts._setting("push", DEFAULT)
    return {**DEFAULT, **(v or {})}


# ---- 기기 등록 ----

class TokenBody(BaseModel):
    token: str
    platform: str = "android"
    lang: str = "ko"


def _valid_token(t):
    return isinstance(t, str) and t.startswith(("ExponentPushToken[", "ExpoPushToken[")) and len(t) < 200


@router.post("/push/token")
def save_token(body: TokenBody, user=Depends(accounts.current_user)):
    if not _valid_token(body.token):
        _err(400, "bad_token")
    lang = body.lang if body.lang in LANGS else "ko"
    store.upsert("push_tokens", [{"token": body.token, "user_id": user["id"], "platform": body.platform[:10],
                                  "lang": lang, "updated_at": datetime.now(timezone.utc).isoformat()}], "token")
    return {"ok": True}


@router.post("/push/token/remove")
def remove_token(body: TokenBody, user=Depends(accounts.current_user)):
    if _valid_token(body.token):
        store.delete("push_tokens", {"token": f"eq.{body.token}", "user_id": f"eq.{user['id']}"})
    return {"ok": True}


# ---- 관리자 설정 ----

class PushSettings(BaseModel):
    live_ox: bool = True
    daily: bool = False
    launch: bool = True
    lesson_summary: bool = True
    photo_done: bool = True
    signup: bool = True
    daily_time: str = "08:50"


def _need_admin(user=Depends(accounts.current_user)):
    if user["role"] != "admin":
        _err(403, "forbidden")
    return user


def _clean_time(s):
    try:
        h, m = (int(x) for x in (s or "").split(":"))
        if 0 <= h < 24 and 0 <= m < 60:
            return f"{h:02d}:{m:02d}"
    except ValueError:
        pass
    _err(400, "bad_time")


@router.get("/manage/push")
def get_push(user=Depends(_need_admin)):
    devices = store.select("push_tokens", {"select": "token"})
    return {**settings(), "devices": len(devices)}


@router.put("/manage/push")
def put_push(body: PushSettings, user=Depends(_need_admin)):
    value = {"live_ox": body.live_ox, "daily": body.daily, "launch": body.launch,
             "lesson_summary": body.lesson_summary, "photo_done": body.photo_done, "signup": body.signup,
             "daily_time": _clean_time(body.daily_time)}
    now = datetime.now(timezone.utc).isoformat()
    if store.select("app_settings", {"key": "eq.push", "select": "key"}):
        store.patch("app_settings", {"key": "eq.push"}, {"value": value, "updated_at": now})
    else:
        store.insert_rows("app_settings", {"key": "push", "value": value}, returning=False)
    return value


@router.post("/manage/push/test")
def test_push(user=Depends(_need_admin)):
    """관리자 본인 휴대폰으로 시험 알림 (설정과 상관없이)."""
    n = _send([user["id"]], "daily", force=True)
    return {"sent": n}


# ---- 보내기 ----

def _messages(rows, kind, name, data):
    out = []
    for r in rows:
        lang = r.get("lang") or "ko"
        title, body = TEXT[kind].get(lang) or TEXT[kind]["ko"]
        nm = (name.get(lang) or name.get("ko") or "") if isinstance(name, dict) else name   # 언어마다 다른 이름(공지 제목 번역)
        out.append({"to": r["token"], "title": title, "body": body.format(name=nm), "sound": "default",
                    "channelId": "default", "priority": "high", "data": {"kind": kind, **(data or {})}})
    return out


def _send(user_ids, kind, name="", data=None, force=False):
    """지금 보내고 보낸 수를 돌려준다. 실패해도 예외를 내지 않는다."""
    if kind not in KINDS or not user_ids:
        return 0
    if not force and not settings().get(SAME_SETTING.get(kind, kind)):
        return 0
    ids = sorted({str(u) for u in user_ids})
    rows = []
    for i in range(0, len(ids), 100):
        rows += store.select("push_tokens", {"user_id": f"in.({','.join(ids[i:i + 100])})",
                                             "select": "token,lang"})
    msgs = _messages(rows, kind, name, data)
    sent = 0
    for i in range(0, len(msgs), 100):
        part = msgs[i:i + 100]
        try:
            r = _http.post(EXPO_URL, json=part, timeout=15,
                           headers={"Accept": "application/json", "Content-Type": "application/json"})
            tickets = (r.json() or {}).get("data") or []
        except Exception as e:  # noqa: BLE001
            print("[push] 보내기 실패", str(e)[:150], flush=True)
            continue
        for m, t in zip(part, tickets):
            if t.get("status") == "ok":
                sent += 1
            elif (t.get("details") or {}).get("error") == "DeviceNotRegistered":
                try:
                    store.delete("push_tokens", {"token": f"eq.{m['to']}"})  # 앱을 지운 휴대폰
                except Exception:  # noqa: BLE001
                    pass
    return sent


def send(user_ids, kind, name="", data=None):
    """뒤에서 보낸다 (요청을 기다리게 하지 않음)."""
    def work():
        try:
            _send(user_ids, kind, name, data)
        except Exception as e:  # noqa: BLE001
            print("[push] 오류", str(e)[:150], flush=True)
    threading.Thread(target=work, daemon=True).start()


# ---- 가입 알림 ----

ROLE_NAMES = {
    "student": {"ko": "교육생", "en": "Trainee", "vi": "Học viên", "th": "ผู้ฝึกอบรม", "fil": "Trainee", "uz": "Tinglovchi", "id": "Peserta", "es": "Aprendiz"},
    "teacher": {"ko": "교사", "en": "Teacher", "vi": "Giáo viên", "th": "ครู", "fil": "Guro", "uz": "O'qituvchi", "id": "Guru", "es": "Profesor"},
    "staff": {"ko": "행정 관리자", "en": "Office admin", "vi": "Quản lý hành chính", "th": "ผู้ดูแลธุรการ", "fil": "Admin ng opisina", "uz": "Ma'muriy xodim", "id": "Admin kantor", "es": "Administrativo"},
}


def signup_alert(user_id, name, role, course_ids, pending):
    """누가 가입하든 시스템 관리자 휴대폰으로 (박사 2026-12-20). 실패해도 가입은 된다."""
    try:
        import inbox
        to = inbox.admins()
        if not to:
            return
        courses = []
        if course_ids:
            courses = [c["name"] for c in store.select("courses", {"id": f"in.({','.join(course_ids)})", "select": "name"})]
        names = {}
        for lang in LANGS:
            parts = [name, (ROLE_NAMES.get(role) or {}).get(lang) or role] + ([", ".join(courses)] if courses else [])
            names[lang] = " · ".join(p for p in parts if p)
        send(to, "signup_wait" if pending else "signup", names, {"id": str(user_id), "pending": bool(pending)})
    except Exception as e:  # noqa: BLE001
        print("[push] 가입 알림 실패", str(e)[:150], flush=True)


# ---- 매일 문제 알림 (평일, 정한 시각 이후 한 번) ----

def _daily_targets(day):
    """활동 중인 교육생 중 오늘 매일 문제를 하나도 안 푼 사람 (알림 받는 기기가 있는 사람만)."""
    tokens = store.select("push_tokens", {"select": "user_id"})
    uids = sorted({r["user_id"] for r in tokens})
    if not uids:
        return []
    users = []
    for i in range(0, len(uids), 100):
        users += store.select("users", {"id": f"in.({','.join(uids[i:i + 100])})", "role": "eq.student",
                                        "status": "eq.active", "select": "id"})
    ids = [u["id"] for u in users]
    done = set()
    for i in range(0, len(ids), 100):
        done |= {r["user_id"] for r in store.select("daily_answers", {
            "user_id": f"in.({','.join(ids[i:i + 100])})", "day": f"eq.{day.isoformat()}", "select": "user_id"})}
    return [u for u in ids if u not in done]


def maybe_daily(now=None):
    """/health 에서 부른다. 평일 정한 시각이 지났고 오늘 안 보냈으면 뒤에서 보낸다."""
    now = (now or datetime.now(timezone.utc)).astimezone(KST)
    if now.weekday() >= 5:
        return
    try:
        st = settings()
        if not st.get("daily") or now.strftime("%H:%M") < st.get("daily_time", "08:50"):
            return
        day = now.date()
        if accounts._setting("push_daily_sent", {}).get("day") == day.isoformat():
            return
    except Exception:  # noqa: BLE001
        return
    if not _daily_lock.acquire(blocking=False):
        return

    def work():
        try:
            value = {"day": day.isoformat()}
            if store.select("app_settings", {"key": "eq.push_daily_sent", "select": "key"}):
                store.patch("app_settings", {"key": "eq.push_daily_sent"}, {"value": value})
            else:
                store.insert_rows("app_settings", {"key": "push_daily_sent", "value": value}, returning=False)
            n = _send(_daily_targets(day), "daily")
            print(f"[push] 매일 문제 알림 {n}개", flush=True)
        except Exception as e:  # noqa: BLE001
            print("[push] 매일 문제 알림 실패", str(e)[:150], flush=True)
        finally:
            _daily_lock.release()
    threading.Thread(target=work, daemon=True).start()
