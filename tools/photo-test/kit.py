"""시험 사진 묶음을 박사 구글 드라이브(AI-WEP-시험사진/<묶음>/)에 넣는 처음 한 번 작업.

구글 드라이브 연결(rclone, scope=drive.file)은 rclone이 만든 파일만 볼 수 있어서, 박사가 드라이브에 직접 올린
사진은 이 작업에서 보이지 않는다. 그래서 사진은 이 작업(rclone)이 직접 드라이브에 넣는다.
사진은 공개 저장소에 그대로 올리지 않는다. 순서:

  1. prepare: 실행기(runner)가 새 열쇠 한 쌍을 만든다. 여는 열쇠는 박사 드라이브에만 두고,
     잠그는 열쇠(공개해도 되는 쪽)만 실행 기록에 찍는다.
  2. Claude가 그 잠그는 열쇠로 사진 묶음 ZIP을 잠가(RSA-OAEP + AES-256) 임시 가지 photo-kit-upload 에 올린다.
  3. load: 실행기가 잠긴 파일을 받아 드라이브의 여는 열쇠로 풀고, 사진을 드라이브 AI-WEP-시험사진/<묶음>/ 에 넣은 뒤
     여는 열쇠를 지운다. Claude는 임시 가지를 지운다.

환경 변수: RCLONE_CONFIG_PATH (rclone 설정 파일), KIT (묶음 이름, 예: 평판)
"""
import glob
import os
import subprocess
import sys
import tempfile
import zipfile

ROOT = "gdrive:AI-WEP-시험사진"
KEYDIR = f"{ROOT}/.받기열쇠"


def rc(*args, capture=False):
    cmd = ["rclone", "--config", os.environ["RCLONE_CONFIG_PATH"], *args]
    if capture:
        return subprocess.run(cmd, check=True, capture_output=True, text=True).stdout
    subprocess.run(cmd, check=True)


def sh(*args):
    subprocess.run(list(args), check=True)


def prepare():
    with tempfile.TemporaryDirectory() as d:
        priv, pub = os.path.join(d, "private.pem"), os.path.join(d, "public.pem")
        sh("openssl", "genpkey", "-algorithm", "RSA", "-pkeyopt", "rsa_keygen_bits:4096", "-out", priv)
        sh("openssl", "pkey", "-in", priv, "-pubout", "-out", pub)
        rc("copyto", priv, f"{KEYDIR}/private.pem")
        print("=== 잠그는 열쇠 (공개해도 되는 쪽) ===")
        print(open(pub).read())
        print("=== 끝 ===")


def load(kit, enc_dir):
    zenc, kenc = os.path.join(enc_dir, "kit.zip.enc"), os.path.join(enc_dir, "kit.key.enc")
    if not (os.path.exists(zenc) and os.path.exists(kenc)):
        sys.exit("잠긴 사진 묶음이 없습니다 (임시 가지 photo-kit-upload 확인).")
    with tempfile.TemporaryDirectory() as d:
        priv = os.path.join(d, "private.pem")
        rc("copyto", f"{KEYDIR}/private.pem", priv)
        key = os.path.join(d, "k.txt")
        sh("openssl", "pkeyutl", "-decrypt", "-inkey", priv, "-pkeyopt", "rsa_padding_mode:oaep",
           "-pkeyopt", "rsa_oaep_md:sha256", "-in", kenc, "-out", key)
        zpath = os.path.join(d, "kit.zip")
        sh("openssl", "enc", "-d", "-aes-256-cbc", "-pbkdf2", "-iter", "200000", "-in", zenc, "-out", zpath,
           "-pass", f"file:{key}")
        out = os.path.join(d, "kit")
        with zipfile.ZipFile(zpath) as z:
            z.extractall(out)
        files = [p for p in glob.glob(os.path.join(out, "*")) if os.path.isfile(p)]
        if not any(os.path.basename(p) == "truth.csv" for p in files):
            sys.exit("묶음에 truth.csv 가 없습니다.")
        rc("copy", out, f"{ROOT}/{kit}")
        print(f"드라이브 AI-WEP-시험사진/{kit}/ 에 파일 {len(files)}개 넣음 "
              f"(사진 {sum(p.lower().endswith(('.jpg', '.jpeg', '.png')) for p in files)}장)")
    rc("deletefile", f"{KEYDIR}/private.pem")
    print("여는 열쇠 지움")


if __name__ == "__main__":
    what = sys.argv[1]
    if what == "prepare":
        prepare()
    elif what == "load":
        load(os.environ.get("KIT", "평판"), sys.argv[2])
    else:
        sys.exit("prepare 또는 load")
