/**
 * 로그인 "아이디·비밀번호 저장" (박사 요청 2026-11-30)
 * - 휴대폰(설치용 앱·Expo Go): 비밀번호는 휴대폰 암호 저장소(expo-secure-store, 안드로이드 Keystore)에만 둔다.
 * - 웹: 비밀번호는 저장하지 않는다(브라우저 비밀번호 저장 기능을 쓰면 됨). 아이디만 기억.
 * 로그아웃해도 지우지 않는다. 체크를 끄고 로그인하면 지운다.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

const ON_KEY = "aiwep.saveLogin";
const ID_KEY = "aiwep_login_id";
const PW_KEY = "aiwep_login_pw";

/** 이 기기에서 비밀번호까지 저장할 수 있는가 */
export const CAN_SAVE_PASSWORD = Platform.OS !== "web";

export type SavedLogin = { on: boolean; id: string; pw: string };

export async function loadSavedLogin(): Promise<SavedLogin> {
  const on = (await AsyncStorage.getItem(ON_KEY)) === "1";
  if (!on || !CAN_SAVE_PASSWORD) return { on, id: "", pw: "" };
  try {
    const [id, pw] = await Promise.all([SecureStore.getItemAsync(ID_KEY), SecureStore.getItemAsync(PW_KEY)]);
    return { on, id: id ?? "", pw: pw ?? "" };
  } catch {
    return { on, id: "", pw: "" };
  }
}

/** 로그인에 성공했을 때 부른다 */
export async function rememberLogin(on: boolean, id: string, pw: string): Promise<void> {
  await AsyncStorage.setItem(ON_KEY, on ? "1" : "0");
  if (!CAN_SAVE_PASSWORD) return;
  try {
    if (on) {
      await SecureStore.setItemAsync(ID_KEY, id);
      await SecureStore.setItemAsync(PW_KEY, pw);
    } else {
      await SecureStore.deleteItemAsync(ID_KEY);
      await SecureStore.deleteItemAsync(PW_KEY);
    }
  } catch {
    // 암호 저장소를 못 쓰는 기기면 저장하지 않는다
  }
}
