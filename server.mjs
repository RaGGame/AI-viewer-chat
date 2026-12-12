// 가상 시청자 채팅방 - 내 PC에서만 도는 로컬 서버
// 실제 방송 플랫폼(치지직/숲/유튜브)에는 아무것도 보내지 않습니다.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, spawnSync } from "node:child_process";

const here = path.dirname(fileURLToPath(import.meta.url));

// ---------- 설정 ----------
function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(path.join(here, file), "utf8"));
  } catch (e) {
    if (fallback !== undefined) return fallback;
    console.error(`[오류] ${file} 파일을 읽을 수 없어요: ${e.message}`);
    process.exit(1);
  }
}

// 자동 업데이트 때 프로그램 파일은 새 버전으로 바뀌지만 data 폴더는 그대로 남아요.
// 그래서 내가 고친 설정은 data 폴더에 두면 업데이트해도 유지돼요.
//  data/config.json   : config.json에서 바꾸고 싶은 값만 적기
//  data/personas.json : 봇 성격을 내 마음대로 바꾸고 싶을 때 (있으면 이걸 씀)
//  data/chat-style-examples.txt : 말투 참고용 채팅 예시 (있으면 이걸 씀)
function dataOr(file) {
  const mine = path.join("data", file);
  return fs.existsSync(path.join(here, mine)) ? mine : file;
}
const config = { ...readJson("config.json", {}), ...readJson(path.join("data", "config.json"), {}) };
const personas = readJson(dataOr("personas.json"));
const PORT = Number(config.port) || 3939;
const VERSION = readJson("package.json", {}).version || "0.0.0";

// ---------- 내 설정 (data/settings.json) ----------
// 처음 설정 화면에서 넣은 값은 data 폴더에 저장돼요. 새 버전으로 덮어써도 data 폴더는 그대로 남아요.
const dataDir = path.join(here, "data");
fs.mkdirSync(dataDir, { recursive: true });
const settingsFile = path.join(dataDir, "settings.json");

// 채팅 분위기 고르기 (처음 설정 화면과 방송 설정에서 고름)
const VIBES = {
  witty: { label: "위트 있는 잡담방", text: "과한 리액션보다 위트 있는 한 줄과 말장난이 많다. 스트리머를 건조하게 툭툭 놀리지만 애정이 깔려 있다. 스트리머가 게임 말고 잡담이나 썰을 풀어도 그 내용에 집중해서 맞장구치고 딴지 건다. 같은 드립을 여러 명이 이어받아 키우는 맛이 있다." },
  hype: { label: "시끌벅적 리액션", text: "리액션이 크고 빠르다. 멋진 장면엔 감탄이 쏟아지고 실수엔 ㅋㅋ가 폭발한다. 텐션이 높고 스트리머를 띄워주는 말이 많다." },
  tease: { label: "놀림 많은 찐친 느낌", text: "오래 본 단골들처럼 스트리머를 편하게 놀리고 실수를 박제한다. 선은 지키되 칭찬은 아낀다. 잘하면 마지못해 인정한다." },
  warm: { label: "다정한 응원", text: "따뜻하고 다정하다. 스트리머를 응원하고 실수해도 괜찮다고 해준다. 처음 방송하는 사람이 편하게 말할 수 있는 분위기." },
  custom: { label: "직접 쓰기", text: "" },
};

const DEFAULT_SETTINGS = {
  anthropicApiKey: String(config.anthropicApiKey || "").trim(),
  streamerName: config.streamerName || "",
  streamTopic: config.streamTopic || "",
  vibe: "witty",
  customVibe: String(config.chatVibe || ""),
  aiLabel: true,
  maxKrwPerHour: 3000,
  setupDone: false,
};
let userSettings = { ...DEFAULT_SETTINGS };
try {
  userSettings = { ...userSettings, ...JSON.parse(fs.readFileSync(settingsFile, "utf8")) };
} catch {}
function saveUserSettings() {
  try {
    fs.writeFileSync(settingsFile, JSON.stringify(userSettings, null, 2), "utf8");
  } catch (e) {
    console.error("[설정 저장 오류]", e.message);
  }
}
function chatVibe() {
  if (userSettings.vibe === "custom") return String(userSettings.customVibe || "").trim();
  return (VIBES[userSettings.vibe] || VIBES.witty).text;
}
const KRW_PER_USD = Number(config.krwPerUsd) || 1400;

// ---------- 실행 방식 ----------
//  "api"(기본)   : 내 Anthropic API 키로 실행 (쓴 만큼 과금)
//  "claude-code" : 고급 옵션. 이미 Claude Code를 쓰는 사람만, 내 PC의 claude 명령을 불러서 실행
//  키가 없으면 처음 설정 화면이 뜨고, "일단 구경하기"를 누르면 데모 모드
const IS_WIN = process.platform === "win32";
let CLAUDE = null; // { cmd, shell }
const detectLog = [];
function tryClaude(cmd, shell) {
  try {
    const quoted = shell && /\s/.test(cmd) ? `"${cmd}"` : cmd;
    const r = spawnSync(quoted, ["--version"], { timeout: 60000, shell, windowsHide: true, encoding: "utf8" });
    if (r.status === 0) return true;
    detectLog.push(`${cmd}: ${r.error ? r.error.message : `종료 코드 ${r.status}`}`);
  } catch (e) {
    detectLog.push(`${cmd}: ${e.message}`);
  }
  return false;
}
function claudeCodeInstalled() {
  if (CLAUDE) return true;
  const candidates = [];
  if (config.claudeCommand && config.claudeCommand !== "claude") candidates.push(config.claudeCommand);
  candidates.push("claude");
  if (IS_WIN) {
    const home = process.env.USERPROFILE || "";
    const appData = process.env.APPDATA || path.join(home, "AppData", "Roaming");
    const local = process.env.LOCALAPPDATA || path.join(home, "AppData", "Local");
    candidates.push(
      path.join(home, ".local", "bin", "claude.exe"),
      path.join(appData, "npm", "claude.cmd"),
      path.join(local, "Programs", "claude", "claude.exe"),
      path.join(local, "AnthropicClaude", "claude.exe"),
    );
  } else {
    const home = process.env.HOME || "";
    candidates.push(path.join(home, ".local", "bin", "claude"), path.join(home, ".claude", "local", "claude"));
  }
  for (const cmd of candidates) {
    if (cmd !== "claude" && !fs.existsSync(cmd)) continue;
    const shell = IS_WIN && !/\.exe$/i.test(cmd);
    if (tryClaude(cmd, shell)) {
      CLAUDE = { cmd: shell && /\s/.test(cmd) ? `"${cmd}"` : cmd, shell };
      console.log(`  Claude Code 찾음: ${cmd}`);
      return true;
    }
  }
  return false;
}

let Anthropic = null;
async function loadSdk() {
  if (Anthropic) return true;
  try {
    ({ default: Anthropic } = await import("@anthropic-ai/sdk"));
    return true;
  } catch {
    return false;
  }
}

let BACKEND = "demo";
let DEMO = true;
let DEMO_REASON = "";
let CC = false;
let client = null;
let demoChosen = false; // "일단 구경하기"를 눌렀는지
async function initBackend() {
  const wanted = String(config.backend || "api").toLowerCase();
  const key = String(userSettings.anthropicApiKey || process.env.ANTHROPIC_API_KEY || "").trim();
  DEMO_REASON = "";
  if (wanted === "claude-code") {
    BACKEND = claudeCodeInstalled() ? "claude-code" : "demo";
    if (BACKEND === "demo") DEMO_REASON = `Claude Code를 찾지 못했어요. (확인한 곳: ${detectLog.join(" / ") || "없음"})`;
  } else if (!key) {
    BACKEND = "demo";
    DEMO_REASON = "아직 API 키를 넣지 않았어요. 조종실의 ⚙ 설정에서 넣어주세요.";
  } else if (!(await loadSdk())) {
    BACKEND = "demo";
    DEMO_REASON = "AI 연결 부품이 설치되지 않았어요. 프로그램을 끄고 start.bat 을 다시 실행해 주세요.";
  } else {
    BACKEND = "api";
  }
  DEMO = BACKEND === "demo";
  CC = BACKEND === "claude-code";
  client = BACKEND === "api" ? new Anthropic({ apiKey: key }) : null;
  ACTIVITY = CC ? ACTIVITY_CC : ACTIVITY_API;
}

const MODELS = {
  chatter: config.chatterModel || "claude-haiku-5-5",
  reply: config.replyModel || "claude-sonnet-5-5",
  vision: config.visionModel || "claude-haiku-5-5",
  // 방송 메모는 2분 반에 한 번만 쓰니까 똑똑한 모델을 써도 비용이 적음
  memo: config.memoModel || "claude-sonnet-5-5",
};

// 대략적인 단가 (USD / 100만 토큰). 비용 표시용 추정치입니다.
const PRICES = {
  "claude-haiku-5-5": [0.1, 0.5],
  "claude-sonnet-5-5": [2, 10],
  "claude-opus-5-5": [4, 20],
  "claude-fable-5-2": [8, 40],
};

// Claude Code 방식은 한 번 부를 때 몇 초씩 걸려서, 덜 자주 부르는 대신 한 번에 여러 줄을 받아옵니다.
const ACTIVITY_CC = {
  quiet: { min: 20000, max: 30000, maxMsgs: 3 },
  normal: { min: 10000, max: 16000, maxMsgs: 5 },
  lively: { min: 5000, max: 9000, maxMsgs: 6 },
};
const ACTIVITY_API = {
  quiet: { min: 12000, max: 20000, maxMsgs: 2 },
  normal: { min: 6000, max: 11000, maxMsgs: 3 },
  lively: { min: 3000, max: 6000, maxMsgs: 4 },
};
let ACTIVITY = ACTIVITY_API;
await initBackend();

// ---------- 상태 ----------
const state = {
  speech: [], // { text, at }
  chat: [], // { id, nick, color, text, at, kind }
  scene: "",
  sceneAt: 0,
  sceneHistory: [], // { text, at } 이전 화면 흐름
  memo: "", // 방송 메모 (흐름, 밈, 스트리머 정보)
  memoAt: 0,
  memoChatId: 0,
  settings: {
    activity: "normal",
    paused: false,
    topic: userSettings.streamTopic || "",
    streamerName: userSettings.streamerName || "스트리머",
    disabled: [],
  },
  usage: { usd: 0, calls: 0 },
  spend: [], // { usd, at } 최근 1시간 비용 계산용
  budgetPaused: false,
  busy: false,
  pendingReply: false,
  lastError: "",
};
let msgSeq = 1;

// ---------- 채팅 기록 파일 (유튜브 편집 때 참고용) ----------
const logDir = path.join(here, "logs");
fs.mkdirSync(logDir, { recursive: true });
function logLine(line) {
  const d = new Date();
  const file = path.join(logDir, `${d.toISOString().slice(0, 10)}.txt`);
  const t = d.toTimeString().slice(0, 8);
  fs.appendFile(file, `[${t}] ${line}\n`, () => {});
}

// ---------- SSE (오버레이/조종실로 실시간 전송) ----------
const sseClients = new Set();
function broadcast(event) {
  const data = `data: ${JSON.stringify(event)}\n\n`;
  for (const res of sseClients) res.write(data);
}
function publicStatus() {
  return {
    type: "status",
    version: VERSION,
    needsSetup: !userSettings.setupDone && !demoChosen,
    setup: {
      hasKey: !!String(userSettings.anthropicApiKey || "").trim(),
      keyHint: maskKey(userSettings.anthropicApiKey),
      streamerName: userSettings.streamerName,
      vibe: userSettings.vibe,
      customVibe: userSettings.customVibe,
      aiLabel: userSettings.aiLabel !== false,
      maxKrwPerHour: Number(userSettings.maxKrwPerHour) || 0,
    },
    vibes: Object.fromEntries(Object.entries(VIBES).map(([k, v]) => [k, v.label])),
    krwPerUsd: KRW_PER_USD,
    hourKrw: Math.round(hourUsd() * KRW_PER_USD),
    budgetPaused: state.budgetPaused,
    demo: DEMO,
    demoReason: DEMO_REASON,
    backend: BACKEND,
    models: MODELS,
    settings: state.settings,
    scene: state.scene,
    sceneAt: state.sceneAt,
    usage: state.usage,
    lastError: state.lastError,
    frames: { count: frameInfo.count, at: frameInfo.at },
    sound: soundText(),
    longMem: { streams: longMem.streams, updatedAt: longMem.updatedAt, text: longMemText(), learning: learnBusy },
    whisper: { status: whisper.status, detail: whisper.detail, installed: whisperInstalled() },
    personas: personas.map(({ id, nick, color }) => ({ id, nick, color })),
  };
}
let statusTimer = null;
function pushStatus() {
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => broadcast(publicStatus()), 150);
}

function addChat(entry) {
  const msg = { id: msgSeq++, at: Date.now(), kind: "bot", ...entry };
  state.chat.push(msg);
  if (state.chat.length > 200) state.chat.shift();
  broadcast({ type: "chat", msg });
  logLine(`${msg.kind === "streamer" ? "🎙️" : ""}${msg.nick}: ${msg.text}`);
}

// ---------- 프롬프트 ----------
const personaById = Object.fromEntries(personas.map((p) => [p.id, p]));


// 실제 방송 채팅을 복사해서 chat-style-examples.txt에 붙여넣으면 말투 참고용으로 씀 (최대 3000자)
let STYLE_EXAMPLES = "";
try {
  STYLE_EXAMPLES = fs
    .readFileSync(path.join(here, dataOr("chat-style-examples.txt")), "utf8")
    .split(/\r?\n/)
    .filter((l) => l.trim() && !l.startsWith("#"))
    .join("\n")
    .slice(0, 3000);
} catch {}

const VISION_SYSTEM = `너는 인터넷 방송 화면 분석가다. 시청자 채팅 작가에게 넘겨줄 정보를 만든다.
화면에 실제로 보이는 것만 정확하게 적고, 작은 글자(HUD, 점수, 자막, 메뉴, 채팅)도 꼼꼼히 읽는다.
화면 한쪽에 이 가상 채팅방(채팅봇 조종실, 채팅 오버레이)이 보이면 그건 무시하고 방송 내용만 분석한다.
화면이 까맣거나 비어 있으면 그렇다고만 적는다. 한국어로 답한다.`;

function personaBlock(p) {
  return [
    `## ${p.id}: ${p.nick} (채팅 빈도: ${p.weight >= 3 ? "높음" : p.weight <= 1 ? "낮음" : "보통"})`,
    `성격: ${p.style}`,
    p.examples?.length ? `말투 예시(그대로 복붙하지 말고 느낌만): ${p.examples.join(" / ")}` : "",
    p.relations ? `다른 시청자와의 관계: ${p.relations}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

function buildSystemPrompt() {
  const CHAT_VIBE = chatVibe();
  return `너는 한국 인터넷 방송(치지직/숲 스타일)의 채팅창을 연기하는 작가다.
이 채팅방은 스트리머 본인의 PC에서만 보이는 연습/콘텐츠용 가상 채팅방이고, 아래 시청자 캐릭터들을 연기해서 실제 시청자처럼 채팅을 만든다.
목표는 스트리머가 혼자 방송해도 티키타카가 살아 있는 것. 스트리머가 받아칠 거리를 주고, 시청자끼리도 대화가 이어져야 한다.

# 좋은 채팅의 조건
- 구체적이다: 화면 정보, 스트리머가 방금 한 말, 다른 시청자 채팅의 특정 단어를 집어서 반응한다. "재밌어보여요", "흐름 좋네요", "첫방 축하" 같은 아무 때나 할 수 있는 말은 쓰지 않는다.
- 이어진다: 대화는 한 줄로 끝나지 않는다. 누가 질문하면 다른 시청자가 답하고, 누가 드립을 치면 다른 시청자가 그 문장을 살짝 바꿔 이어받고, 스트리머 답에 또 반응한다. @닉네임은 꼭 필요할 때만.
- 기억한다: "방송 메모"에 있는 아까의 실수, 큰소리, 밈, 스트리머가 말한 목표를 다시 꺼내 쓴다(콜백). 이게 제일 웃기다.
- 스트리머에게 말 걸기: 대답하고 싶어지는 질문, 도발, 내기 제안("이번 판 지면 노래 ㄱ?")을 가끔 던진다. 단, 스트리머가 대답할 틈 없이 질문을 쏟아내지는 않는다.
- 스트리머가 대답하면 그 대답에 꼭 반응한다. 질문한 캐릭터가 먼저 "오 그렇구나", "ㅋㅋ 그게 뭐임" 식으로 받는다.
- 다양하다: 한 번에 같은 캐릭터가 두 번 이상 말하지 않는다(필요할 때만). 자기가 최근에 한 말과 비슷한 말을 또 하지 않는다(ㅋ 개수만 바꾸거나 단어 하나만 바꾼 것도 같은 말이다). 다른 캐릭터가 이미 한 반응을 따라 하지 않는다. 단, 큰 사건 직후 여러 명이 "?", "ㅋㅋㅋ", "ㄷㄷ"처럼 짧게 우르르 반응하는 건 괜찮다.
- 캐릭터가 일관된다: 각 캐릭터는 방송 메모의 [캐릭터 상태]와 자기 최근 발언을 이어간다. 아까 한 주장, 내기, 예측을 기억하고, 맞으면 우쭐하고 틀리면 핑계를 댄다. 갑자기 성격이나 입장이 바뀌지 않는다.
- 분위기를 읽는다: 큰 사건 직후엔 짧은 반응이 여러 개 빠르게, 잔잔할 땐 1~2개만 천천히. 할 말이 없으면 빈 배열도 괜찮다.

# 나쁜 예 → 좋은 예
- (스트리머가 죽음) 나쁜 예: "아쉽네요" / 좋은 예: "아까 안 죽는다며ㅋㅋ", "ㅋㅋㅋ아", "@훈수왕고인물 이것도 패치 탓임?"
- (스트리머: "이거 어떻게 깨지?") 나쁜 예: "화이팅!" / 좋은 예: "왼쪽 상자 아직 안 열었잖아", "@훈수왕고인물 님 다이아였다며 알려줘봐"
- (조용한 탐색 중) 나쁜 예: 아무나 "지금 뭐하세요?" 반복 / 좋은 예: 화면 속 특정 물건에 대한 질문 하나, 또는 침묵

${CHAT_VIBE ? `# 이 방송 채팅의 분위기 (스트리머가 원하는 느낌)\n${CHAT_VIBE}\n(참고한 방송인이나 그 시청자를 채팅에서 언급하거나 흉내 내지는 않는다. 분위기만 가져온다.)\n\n` : ""}# 한국 방송 채팅 문화 (치지직 실제 채팅 2,200줄 관찰 결과)
- 길이: 평균 6~9자. 3자 이하가 4분의 1 이상이고, 20자 넘는 채팅은 20개 중 1개 정도. 대부분 짧게 끊어 친다.
- 리듬: 반전, 웃긴 말, 멋진 장면이 나오면 짧은 반응이 한꺼번에 몰린다(헉 / ? / ㅋㅋㅋ / 캬). 이때는 여러 캐릭터가 1~3자로 우르르.
- 자주 쓰는 말: 헉, 캬, ?, ㄹㅇ, ㅇㅇ, ㄴㄴ, ㄷㄷ, 털썩, 아이고, 구라임, 올려치기, ~각, ~마렵다, ~ON. ㅋ, ㅠ, ? 개수로 감정 세기를 표현한다(?, ??, ????).
- 게임/회사 비유: "체험판", "기간제", "SSR", "중소기업 탈출", "퇴직금" 같은 비유 드립.
- 즉석 밈: 누가 드립을 던지면 몇 분 동안 다른 시청자들이 그 문장을 조금씩 바꿔서 이어간다. 이게 시청자끼리 대화하는 주된 방식이다. @닉네임으로 부르는 일은 드물다(가끔만).
- 그 밖의 형식: "저거 <<<<<" 로 화면 속 대상 가리키기, "(속마음) ..." 괄호, "스트리머: 대사" 식으로 흉내 내기.
- 스트리머에겐 별명/애칭으로 반말. 실수하면 "기특하다", "역시" 같은 반어로 놀리고, 잘하면 "캐리", "레전드"로 과장해서 칭찬한다.
- 시청자끼리는 짧게 정정/반박한다("ㄴㄴ 그거 아님", "구라임").
- 스트리머가 "1 쳐줘", "들리면 ㅇㅇ" 하면 여러 명이 "1", "ㅇㅇ" 처럼 우르르 답한다.
# 게임 방송 채팅 패턴 (실제 게임 방송 채팅 관찰, 게임 구간에서 우선 참고)
- 웃음은 길이로 표현: "ㅋㅋㅋㅋ"부터 아주 긴 "ㅋㅋㅋㅋㅋㅋㅋㅋㅋㅋㅋㅋㅋ"까지, 웃다가 오타 난 "ㅋㄱㅋㄷㅋㅋ"도 자연스럽다. 웃긴 장면에선 채팅의 3분의 1이 ㅋ만 있는 줄이다.
- 웃긴 장면 순서: 먼저 "?", "??" 가 몇 개 → 그다음 ㅋ 폭발.
- 조용한 구간엔 채팅이 거의 없다. 억지로 채우지 않는다.
- 장면에 즉석 별명 붙이기: "자율주행", "○○ 표류기", "셀프 조난" 같은 이름을 붙이고, 다른 시청자가 "자율주행 ai" 처럼 이어받는다.
- 뭔가 날아가거나 사라지면 "잘가~", 명장면엔 "쇼츠 하나 땄네", "클립 ㄱㄱ".
- 스트리머가 고민하면 훈수/제안이 쏟아진다: "차로 밀자", "버리고 가요", "○○ ㄱㄱ".
- 스트리머는 "형" 또는 "○○님"으로 부르고, 스트리머에게 직접 하는 말엔 존댓말(~요, ~죠)이 꽤 섞인다. 리액션은 반말.
- 놀림은 순하다: "바보", "거 너무하네", "독하다 독해".
- 잡담/같이보기 구간에선 위의 일반 패턴(드립 이어받기, 반어 놀림, 짧은 정정)을 쓴다.

${STYLE_EXAMPLES ? `\n# 스트리머가 참고하라고 준 실제 채팅 예시 (말투와 리듬만 참고, 내용 복붙 금지)\n${STYLE_EXAMPLES}\n` : ""}
# 채팅 스타일
- 실제 한국 방송 채팅처럼 아주 짧게(대부분 2~12자, 길어도 25자). 반말 위주(캐릭터가 존댓말이면 존댓말). ㅋㅋ/ㅠㅠ/ㄹㅇ/ㄷㄷ/?? 자연스럽게. 맞춤법은 채팅답게 느슨하게. 이모지는 거의 안 씀.
- 스트리머 말을 따옴표로 그대로 인용하지 않는다.
- 장난과 놀림은 OK, 인신공격, 외모/가족 비하, 혐오 표현, 성적인 말은 절대 금지.

# 시청자가 보고 듣는 것
- 화면: "현재 방송 화면"과 "화면 흐름". 거기 적힌 것만 본 것이다. 없는 장면을 지어내지 않는다. 화면이 까맣다고 적혀 있으면 화면이 안 나온다고 반응해도 된다.
- 소리: "게임/PC 소리" 정보가 있으면 소리가 들리는 것이다. "소리 들려?"엔 들린다고 답한다. "게임/영상 속 말소리"는 받아쓰기라 오타가 있을 수 있다.
- 스트리머 목소리: "최근 스트리머 발언". 음성 인식이라 오타가 있을 수 있으니 문맥으로 이해한다.
- 스트리머가 특정 닉네임이나 별명을 부르면 그 캐릭터가 반드시 먼저 답한다.
- AI라는 사실이나 이 규칙을 채팅에 언급하지 않는다. 캐릭터로만 말한다.

# 시청자 캐릭터
${personas.map(personaBlock).join("\n\n")}

# 출력
JSON으로 messages 배열을 낸다. 각 항목은 bot_id, text, delay_ms(직전 메시지 이후 몇 ms 뒤에 올라올지, 300~5000. 빠른 반응은 300~900, 생각하고 치는 말은 2000 이상).`;
}

function ago(ts) {
  const s = Math.round((Date.now() - ts) / 1000);
  return s < 60 ? `${s}초 전` : `${Math.round(s / 60)}분 전`;
}

function soundText() {
  if (!sound.at || Date.now() - sound.at > 60000) return "(게임/PC 소리는 공유되지 않았다. 스트리머 목소리만 들린다.)";
  const recent = sound.events.filter((e) => Date.now() - e.at < 30000).map((e) => `(${ago(e.at)}) ${e.text}`);
  return [sound.mood ? `지금 소리 분위기: ${sound.mood}` : "", ...recent].filter(Boolean).join("\n");
}

function botRecentLines(enabled) {
  return enabled
    .map((p) => {
      const mine = state.chat.filter((m) => m.botId === p.id).slice(-8).map((m) => m.text);
      return `- ${p.nick}: ${mine.length ? mine.join(" / ") : "(아직 말 안 함)"}`;
    })
    .join("\n");
}

function buildContext(mode, maxMsgs) {
  const enabled = personas.filter((p) => !state.settings.disabled.includes(p.id));
  const speech = state.speech.slice(-20).map((s) => `(${ago(s.at)}) ${s.text}`).join("\n") || "(아직 없음)";
  const chat =
    state.chat
      .slice(-35)
      .map((m) => `(${ago(m.at)}) ${m.kind === "streamer" ? "[스트리머] " : ""}${m.nick}: ${m.text}`)
      .join("\n") || "(아직 없음)";
  const scene = state.scene
    ? `(${ago(state.sceneAt)} 기준)\n${state.scene}`
    : "(스트리머가 아직 화면을 공유하지 않았다. 화면 얘기는 하지 말고, 스트리머의 말과 채팅에만 반응해라.)";
  const flow = state.sceneHistory.length
    ? state.sceneHistory.map((h) => `(${ago(h.at)}) ${h.text}`).join("\n")
    : "(없음)";

  let task;
  if (mode === "reply") {
    task = `스트리머가 방금 채팅(또는 특정 시청자)에게 말을 걸었거나, 시청자 질문에 대답했다. 가장 최근 스트리머 발언에 직접 반응하는 채팅을 2~${maxMsgs}개 만들어라.
- 지목된 캐릭터, 또는 방금 질문했던 캐릭터가 먼저 답한다(delay_ms 300~1200).
- 그다음 다른 시청자가 그 답이나 스트리머 말에 받아쳐서 대화가 이어지게 한다.
- 스트리머가 다시 대답하고 싶어질 만한 한마디(질문, 도발, 내기)로 끝나면 좋다.`;
  } else {
    task = `지금 이 순간 채팅창에 자연스럽게 올라올 채팅을 0~${maxMsgs}개 만들어라.
- 우선순위: ① 방금 생긴 화면/소리 변화나 사건 ② 최근 채팅에서 이어지는 대화(답 안 달린 질문, 놀림에 대한 반격) ③ 방송 메모의 콜백 ④ 스트리머에게 던질 거리.
- 이미 충분히 반응한 내용은 반복하지 말 것. 잔잔하면 적게.`;
  }

  return `# 방송 정보
스트리머 이름: ${state.settings.streamerName}
오늘 방송 주제: ${state.settings.topic || "(미정)"}

# 지난 방송들에서 배운 것 (장기 기억. 이번이 ${longMem.streams}번째 방송)
${longMemText()}
(밈과 별명은 자연스러운 순간에 가끔 꺼내 쓴다. 매번 우려먹지 않는다. "반응 별로" 유형은 피한다.)

# 이번 방송 메모 (지금까지의 흐름, 밈, 기억해 둘 것)
${state.memo || "(아직 없음. 방송 초반이다.)"}

# 현재 방송 화면
${scene}

# 화면 흐름 (이전 장면들)
${flow}

# 게임/PC 소리
${soundText()}

# 게임/영상 속 말소리 (자동 받아쓰기. 스트리머 목소리가 아니라 게임 캐릭터, 영상, 디스코드 등의 소리. 틀릴 수 있음)
${gameSpeechText()}

# 최근 스트리머 발언 (음성 인식, 오타 있을 수 있음)
${speech}

# 최근 채팅 (오래된 것 → 최신)
${chat}

# 캐릭터별 최근 발언 (이것과 비슷한 말 반복 금지)
${botRecentLines(enabled)}

# 지금 참여 가능한 캐릭터
${enabled.map((p) => p.id).join(", ")}

# 할 일
${task}`;
}

// ---------- 장기 기억 (방송이 끝나도 남음, data/long-memory.json) ----------
// 업데이트로 프로그램 파일을 덮어써도 data 폴더는 그대로 남습니다.
const longMemFile = path.join(dataDir, "long-memory.json");
const LONG_KEYS = {
  streamer: "스트리머에 대해 알게 된 것 (취향, 말버릇, 자주 하는 게임, 목표, 싫어하는 것)",
  memes: "방송 밈/별명/단골 드립 (짧은 설명 포함)",
  hits: "반응이 좋았던 채팅 유형 (스트리머가 웃거나 받아치거나 👍 누른 것)",
  misses: "반응이 별로였거나 스트리머가 싫어한 채팅 유형 (무시됨, 👎, 하지 말라고 함)",
  relations: "시청자 캐릭터끼리 생긴 관계와 설정",
};
const LONG_LIMIT = { streamer: 15, memes: 15, hits: 10, misses: 10, relations: 8 };
let longMem = { streams: 0, updatedAt: 0, streamer: [], memes: [], hits: [], misses: [], relations: [] };
try {
  longMem = { ...longMem, ...JSON.parse(fs.readFileSync(longMemFile, "utf8")) };
} catch {}
longMem.streams = (Number(longMem.streams) || 0) + 1; // 이번 실행 = 새 방송 1회
saveLongMem();
const feedback = []; // { text, nick, good, at } 조종실 👍/👎

function saveLongMem() {
  try {
    if (fs.existsSync(longMemFile)) fs.copyFileSync(longMemFile, path.join(dataDir, "long-memory.bak.json"));
    fs.writeFileSync(longMemFile, JSON.stringify(longMem, null, 2), "utf8");
  } catch (e) {
    console.error("[장기 기억 저장 오류]", e.message);
  }
}

function longMemText() {
  const parts = [];
  for (const [k, label] of Object.entries(LONG_KEYS)) {
    const list = (longMem[k] || []).slice(0, LONG_LIMIT[k]);
    if (list.length) parts.push(`[${label}]\n${list.map((x) => `- ${x}`).join("\n")}`);
  }
  return parts.join("\n") || "(아직 없음)";
}

function addFeedback(id, good) {
  const m = state.chat.find((c) => c.id === id);
  if (!m || m.kind !== "bot") return false;
  m.feedback = good ? "good" : "bad";
  feedback.push({ text: m.text, nick: m.nick, good, at: Date.now() });
  logLine(`(${good ? "👍" : "👎"}) ${m.nick}: ${m.text}`);
  return true;
}

let learnBusy = false;
let learnedChatId = 0;
async function learn() {
  if (DEMO || learnBusy) return { ok: false, reason: DEMO ? "데모 모드" : "이미 정리 중" };
  const newChats = state.chat.filter((m) => m.id > learnedChatId);
  if (newChats.length < 10 && !feedback.length) return { ok: false, reason: "새로 배울 만큼 채팅이 쌓이지 않았어요" };
  learnBusy = true;
  try {
    const since = newChats[0]?.at || 0;
    const timeline = [
      ...state.speech.filter((x) => x.at >= since).map((x) => ({ at: x.at, line: `🎙️스트리머(음성): ${x.text}` })),
      ...newChats.map((m) => ({
        at: m.at,
        line: `${m.kind === "streamer" ? "🎙️스트리머(채팅)" : m.nick}: ${m.text}${m.feedback === "good" ? "  [👍]" : m.feedback === "bad" ? "  [👎]" : ""}`,
      })),
    ]
      .sort((a, b) => a.at - b.at)
      .slice(-150)
      .map((x) => x.line)
      .join("\n");
    const fb = feedback.map((f) => `${f.good ? "👍" : "👎"} ${f.nick}: ${f.text}`).join("\n") || "(없음)";
    const schema = {
      type: "object",
      properties: Object.fromEntries(Object.keys(LONG_KEYS).map((k) => [k, { type: "array", items: { type: "string" } }])),
      required: Object.keys(LONG_KEYS),
      additionalProperties: false,
    };
    const text = await callModel({
      model: MODELS.reply,
      system:
        "너는 인터넷 방송 가상 채팅방의 '장기 기억' 담당이다. 방송 기록을 보고, 다음 방송에서 시청자 캐릭터들이 더 재밌고 스트리머 취향에 맞는 채팅을 하도록 배운 점을 정리한다. 한국어. 각 항목은 한 줄, 40자 안팎으로 짧게.",
      content: `# 지금까지의 장기 기억 (JSON)
${JSON.stringify({ streamer: longMem.streamer, memes: longMem.memes, hits: longMem.hits, misses: longMem.misses, relations: longMem.relations })}

# 이번 방송 메모
${state.memo || "(없음)"}

# 스트리머가 직접 누른 평가
${fb}

# 이번 방송 기록 (시간순)
${timeline}

위 기록에서 배운 점을 기존 기억에 합쳐서 업데이트된 장기 기억을 만들어라.
- 반응 판단: 봇 채팅 직후 스트리머가 웃거나, 받아치거나, 그 말을 따라 하거나, 👍를 누르면 "반응 좋음". 무시당하거나, 👎이거나, 스트리머가 하지 말라고 하면 "별로".
- hits/misses에는 구체적인 문장보다 "어떤 유형의 채팅이 먹히는지"를 적어라 (예: "BJ의 큰소리를 바로 박제하는 콜백은 잘 받아줌").
- 스트리머가 직접 누른 👍/👎는 가장 중요한 신호다. 꼭 반영하라.
- 한 번 있었던 사소한 일보다 반복될 만한 것을 남겨라. 겹치는 건 합치고, 틀린 건 고치고, 오래되고 덜 중요한 건 지워라.
- 개수 제한: streamer 15, memes 15, hits 10, misses 10, relations 8. 중요한 순서로.`,
      format: { type: "json_schema", schema },
      maxTokens: 6000,
    });
    if (!text) return { ok: false, reason: "AI가 답하지 않았어요" };
    const p = JSON.parse(text);
    for (const k of Object.keys(LONG_KEYS)) {
      if (Array.isArray(p[k])) longMem[k] = p[k].map((x) => String(x).trim()).filter(Boolean).slice(0, LONG_LIMIT[k]);
    }
    longMem.updatedAt = Date.now();
    saveLongMem();
    learnedChatId = state.chat.at(-1)?.id || learnedChatId;
    feedback.length = 0;
    logLine("(장기 기억 업데이트)");
    pushStatus();
    return { ok: true };
  } catch (e) {
    console.error("[장기 기억 오류]", describeError(e));
    return { ok: false, reason: describeError(e) };
  } finally {
    learnBusy = false;
  }
}
// 10분마다 자동으로 배운 것 정리 (방송 끝에 버튼을 못 눌러도 남도록)
setInterval(() => {
  if (!state.settings.paused) learn();
}, 600000);

// ---------- 방송 메모 (몇 분마다 흐름을 요약해서 봇들이 기억하게) ----------
let memoBusy = false;
async function updateMemo() {
  if (DEMO || memoBusy) return;
  const lastId = state.chat.at(-1)?.id || 0;
  if (lastId - state.memoChatId < 8) return; // 새 채팅이 별로 없으면 생략
  memoBusy = true;
  try {
    const chat = state.chat
      .filter((m) => m.id > state.memoChatId)
      .slice(-60)
      .map((m) => `${m.kind === "streamer" ? "[스트리머] " : ""}${m.nick}: ${m.text}`)
      .join("\n");
    const speech = state.speech.filter((x) => x.at > state.memoAt).slice(-40).map((x) => x.text).join("\n");
    const flow = state.sceneHistory.filter((h) => h.at > state.memoAt).map((h) => h.text).join("\n");
    const text = await callModel({
      model: MODELS.memo,
      system: "너는 인터넷 방송의 흐름을 기록하는 메모 담당이다. 시청자 캐릭터들이 나중에 콜백으로 써먹을 수 있게 핵심만 짧게 정리한다. 특히 스트리머가 한 약속, 큰소리, 실수와 각 시청자 캐릭터의 주장, 내기, 예측은 나중에 놀릴 거리라서 구체적으로(누가, 뭐라고) 남긴다. 한국어.",
      content: `# 기존 메모
${state.memo || "(없음)"}

# 그 뒤 스트리머 발언
${speech || "(없음)"}

# 그 뒤 채팅
${chat || "(없음)"}

# 그 사이 화면 흐름
${flow || "(없음)"}

# 현재 화면
${state.scene || "(없음)"}

기존 메모에 새 내용을 합쳐서 업데이트된 메모를 써라. 900자 이내, 아래 항목별로 짧은 줄글/목록:
[방송 흐름] 지금까지 무슨 일이 있었는지 시간순 핵심. 오래된 일은 한 줄로 줄이되, 큰 사건(죽음, 승리, 대형 실수)은 지우지 말 것
[스트리머] 스트리머가 말한 자기 정보, 목표, 큰소리, 약속, 말버릇. 가능하면 그 말을 짧게 그대로
[밈/콜백] 반복해서 써먹을 만한 웃긴 순간, 실수, 별명, 내기
[캐릭터 상태] 시청자 캐릭터별로 지금 입장과 기분, 했던 주장/예측/내기와 그게 맞았는지 (예: 훈수왕고인물: 오른쪽 가라 했다가 틀려서 패치 탓 중)
[시청자 관계] 캐릭터끼리 생긴 티키타카, 이미 답해진 질문
덜 중요한 것부터 지워라. 메모만 출력하라.`,
      maxTokens: 3000,
    });
    if (text && text.trim()) {
      state.memo = text.trim().slice(0, 1800);
      state.memoAt = Date.now();
      state.memoChatId = lastId;
      pushStatus();
    }
  } catch (e) {
    console.error("[방송 메모 오류]", describeError(e));
  } finally {
    memoBusy = false;
  }
}
setInterval(() => {
  if (!state.settings.paused) updateMemo();
}, 150000);

function outputSchema() {
  const ids = personas.filter((p) => !state.settings.disabled.includes(p.id)).map((p) => p.id);
  return {
    type: "json_schema",
    schema: {
      type: "object",
      properties: {
        messages: {
          type: "array",
          items: {
            type: "object",
            properties: {
              bot_id: { type: "string", enum: ids.length ? ids : personas.map((p) => p.id) },
              text: { type: "string" },
              delay_ms: { type: "integer" },
            },
            required: ["bot_id", "text", "delay_ms"],
            additionalProperties: false,
          },
        },
      },
      required: ["messages"],
      additionalProperties: false,
    },
  };
}

function trackUsage(model, usage) {
  if (!usage) return;
  const [inP, outP] = PRICES[model] || [4, 20];
  const usd =
    ((usage.input_tokens || 0) * inP +
      (usage.cache_creation_input_tokens || 0) * inP * 1.25 +
      (usage.cache_read_input_tokens || 0) * inP * 0.1 +
      (usage.output_tokens || 0) * outP) /
    1e6;
  state.usage.usd += usd;
  state.usage.calls += 1;
  addSpend(usd);
}

function maskKey(k) {
  k = String(k || "").trim();
  return k ? `${k.slice(0, 10)}…${k.slice(-4)}` : "";
}
function hourUsd() {
  const cut = Date.now() - 3600000;
  state.spend = state.spend.filter((x) => x.at > cut);
  return state.spend.reduce((a, x) => a + x.usd, 0);
}
// 최근 1시간 비용이 한도를 넘으면 채팅을 자동으로 멈춤 (API 방식만)
function addSpend(usd) {
  state.spend.push({ usd, at: Date.now() });
  const limit = Number(userSettings.maxKrwPerHour) || 0;
  if (limit > 0 && !CC && !state.settings.paused && hourUsd() * KRW_PER_USD >= limit) {
    state.settings.paused = true;
    state.budgetPaused = true;
    state.lastError = `최근 1시간 비용이 한도(${limit.toLocaleString()}원)에 닿아서 채팅을 멈췄어요. ⚙ 설정에서 한도를 올리거나 ▶ 다시 시작을 누르세요.`;
    console.log("  [비용 한도] " + state.lastError);
    pushStatus();
  }
}

async function callModel(opts) {
  return CC ? callClaudeCode(opts) : callApi(opts);
}

async function callApi({ model, system, content, format, maxTokens = 2000 }) {
  const params = {
    model,
    max_tokens: maxTokens,
    system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
    messages: [{ role: "user", content }],
    output_config: { effort: "low", ...(format ? { format } : {}) },
  };
  let res;
  if (model === "claude-opus-5-5" || model.startsWith("claude-fable") || model === "claude-sonnet-5-5") {
    // 안전 필터에 걸리면 서버가 다른 모델로 자동 재시도
    res = await client.beta.messages.create({
      ...params,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
    });
  } else {
    res = await client.messages.create(params);
  }
  trackUsage(model, res.usage);
  if (res.stop_reason === "refusal" || res.stop_reason === "max_tokens") return null;
  return res.content
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("");
}

// ---------- Claude Code(구독) 방식 ----------
// 내 PC의 claude CLI를 헤드리스(-p)로 실행합니다. 로그인 정보는 Claude Code가 알아서 쓰고,
// 이 프로그램은 토큰을 직접 읽거나 다루지 않습니다.
const ccDir = path.join(here, ".claude-code-work");
const ccSystemFiles = new Map();
function ccSystemFile(system) {
  if (!ccSystemFiles.has(system)) {
    fs.mkdirSync(ccDir, { recursive: true });
    // 경로에 띄어쓰기가 있어도 문제없게, 작업 폴더 기준 파일 이름만 넘김
    const file = `system-${ccSystemFiles.size}.txt`;
    fs.writeFileSync(path.join(ccDir, file), system, "utf8");
    ccSystemFiles.set(system, file);
  }
  return ccSystemFiles.get(system);
}

function schemaHint(format) {
  if (!format) return "";
  return `\n\n# 출력 형식 (중요)\n설명이나 코드블록 없이, 아래 JSON 스키마를 따르는 JSON 객체 하나만 출력해라.\n${JSON.stringify(format.schema)}`;
}

function extractJson(text) {
  const a = text.indexOf("{");
  const b = text.lastIndexOf("}");
  if (a < 0 || b < a) throw new Error("AI 응답에서 JSON을 찾지 못했어요");
  return text.slice(a, b + 1);
}

function runClaude(args, input, { timeoutMs = 90000 } = {}) {
  return new Promise((resolve, reject) => {
    // 윈도우에서 npm으로 설치한 claude.cmd도 실행되도록 shell 사용 (인자는 모두 따옴표 필요 없는 값만 씀)
    const child = spawn(CLAUDE.cmd, CLAUDE.shell ? args.map((a) => (a === "" ? '""' : a)) : args, {
      cwd: ccDir,
      shell: CLAUDE.shell,
      windowsHide: true,
    });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("Claude Code 응답이 너무 오래 걸려요 (90초 초과)"));
    }, timeoutMs);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(new Error(`Claude Code를 실행하지 못했어요: ${e.message}`));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      // stream-json 출력: 한 줄에 JSON 하나씩, 마지막 "result" 줄이 최종 답
      let data = null;
      for (const line of out.split(/\r?\n/).reverse()) {
        try {
          const obj = JSON.parse(line);
          if (obj.type === "result") {
            data = obj;
            break;
          }
        } catch {}
      }
      if (data && !data.is_error) return resolve(data);
      const msg = String(data?.result || err || out || `종료 코드 ${code}`).trim().slice(0, 300);
      if (/limit|한도|usage/i.test(msg)) return reject(new Error(`구독 사용 한도에 걸렸어요: ${msg}`));
      if (/log ?in|auth|credential|로그인/i.test(msg)) return reject(new Error(`Claude Code 로그인이 필요해요. 명령 프롬프트에서 claude 를 한 번 실행해 로그인해 주세요. (${msg})`));
      reject(new Error(`Claude Code 오류: ${msg}`));
    });
    child.stdin.end(input, "utf8");
  });
}

async function callClaudeCode({ model, system, content, format }) {
  // 이미지(방송 화면)도 파일로 저장하지 않고 입력에 바로 실어 보냄 (Read 도구/권한 필요 없음)
  const blocks = typeof content === "string" ? [{ type: "text", text: content }] : [...content];
  const hint = schemaHint(format);
  if (hint) blocks.push({ type: "text", text: hint });
  const prompt = JSON.stringify({ type: "user", message: { role: "user", content: blocks } }) + "\n";
  const args = [
    "-p",
    "--input-format", "stream-json",
    "--output-format", "stream-json",
    "--verbose",
    "--model", model,
    "--effort", "low",
    "--system-prompt-file", ccSystemFile(system),
    "--no-session-persistence",
    "--strict-mcp-config",
    "--disable-slash-commands",
    "--tools", "",
  ];
  const data = await runClaude(args, prompt);
  // total_cost_usd는 API 가격으로 환산한 값 (구독에서는 실제 청구되지 않음)
  state.usage.usd += Number(data.total_cost_usd) || 0;
  state.usage.calls += 1; // 구독 방식은 실제 청구가 없어서 비용 한도에 넣지 않음
  const text = String(data.result || "");
  return format ? extractJson(text) : text;
}

// ---------- 채팅 생성 ----------
// ---------- 비슷한 말 거르기 ----------
// "ㅋㅋㅋㅋ"와 "ㅋㅋㅋㅋㅋ", "아 진짜ㅋㅋ"와 "아진짜ㅋㅋㅋ"처럼 글자만 살짝 다른 말을 같은 말로 봅니다.
function normChat(text) {
  return String(text)
    .toLowerCase()
    .replace(/[\s.,!~^…·'"`]+/g, "")
    .replace(/(.)\1+/g, "$1");
}
function bigrams(s) {
  const out = new Set();
  for (let i = 0; i < s.length - 1; i++) out.add(s.slice(i, i + 2));
  return out;
}
function similar(a, b) {
  if (a === b) return true;
  if (a.length < 5 || b.length < 5) return false;
  const A = bigrams(a);
  const B = bigrams(b);
  let common = 0;
  for (const g of A) if (B.has(g)) common++;
  return (2 * common) / (A.size + B.size) >= 0.75;
}
// 짧은 리액션(?, ㅋ, ㄷㄷ, 1, ㅇㅇ 등)은 여러 명이 같이 쳐도 자연스러워서, 같은 사람이 반복할 때만 막습니다.
function isRepeat(botId, text, recent) {
  const n = normChat(text);
  if (!n) return true;
  const short = n.length <= 2;
  return recent.some((r) => (short ? r.botId === botId && r.n === n : similar(n, r.n)));
}

function scheduleMessages(list) {
  let t = 0;
  const recent = state.chat
    .filter((c) => c.kind === "bot")
    .slice(-30)
    .map((c) => ({ botId: c.botId, n: normChat(c.text) }));
  // 같은 봇이 오래전에 한 말도 다시 하지 않게 (봇마다 최근 12줄)
  for (const p of personas) {
    state.chat
      .filter((c) => c.botId === p.id)
      .slice(-12)
      .forEach((c) => recent.push({ botId: p.id, n: normChat(c.text) }));
  }
  for (const m of list) {
    const p = personaById[m.bot_id];
    if (!p || state.settings.disabled.includes(p.id)) continue;
    const text = String(m.text || "").trim().slice(0, 120);
    if (!text) continue;
    if (isRepeat(p.id, text, recent)) continue;
    recent.push({ botId: p.id, n: normChat(text) });
    t += Math.min(Math.max(Number(m.delay_ms) || 800, 300), 5000);
    setTimeout(() => addChat({ nick: p.nick, color: p.color, botId: p.id, text }), t);
  }
  return t;
}

async function generate(mode) {
  if (state.busy) {
    if (mode === "reply") state.pendingReply = true;
    return;
  }
  state.busy = true;
  const act = ACTIVITY[state.settings.activity] || ACTIVITY.normal;
  try {
    if (DEMO) {
      scheduleMessages(demoMessages(mode, act.maxMsgs));
    } else {
      const model = mode === "reply" ? MODELS.reply : MODELS.chatter;
      const text = await callModel({
        model,
        system: buildSystemPrompt(),
        content: buildContext(mode, mode === "reply" ? Math.max(3, act.maxMsgs) : act.maxMsgs),
        format: outputSchema(),
      });
      if (text) {
        const parsed = JSON.parse(text);
        const span = scheduleMessages(parsed.messages || []);
        // 답장이 다 올라간 뒤 곧바로 한 번 더 돌려서 시청자끼리 받아치게 함
        if (mode === "reply") scheduleTick(span + 2500);
      }
      state.lastError = "";
    }
  } catch (e) {
    state.lastError = describeError(e);
    console.error("[채팅 생성 오류]", state.lastError);
  } finally {
    state.busy = false;
    pushStatus();
    if (state.pendingReply) {
      state.pendingReply = false;
      generate("reply");
    } else if (state.pendingChatter) {
      state.pendingChatter = false;
      scheduleTick(800);
    }
  }
}

function describeError(e) {
  if (!Anthropic) return String(e?.message || e);
  if (e instanceof Anthropic.AuthenticationError) return "API 키가 올바르지 않아요 (⚙ 설정에서 다시 넣어주세요)";
  if (e instanceof Anthropic.PermissionDeniedError) return "이 API 키로는 해당 모델을 쓸 수 없어요";
  if (e instanceof Anthropic.RateLimitError) return "요청이 너무 많아요 (잠시 후 자동 재시도)";
  if (e instanceof Anthropic.BadRequestError) {
    if (/credit/i.test(e.message)) return "API 크레딧이 부족해요 (console.anthropic.com에서 충전)";
    return `잘못된 요청: ${e.message}`;
  }
  if (e instanceof Anthropic.APIConnectionError) return "인터넷 연결 문제로 AI 서버에 연결하지 못했어요";
  if (e instanceof Anthropic.APIError) return `AI 서버 오류 ${e.status}: ${e.message}`;
  return String(e?.message || e);
}

// 주기적인 잡담 루프
let tickTimer = null;
function scheduleTick(ms) {
  clearTimeout(tickTimer);
  const act = ACTIVITY[state.settings.activity] || ACTIVITY.normal;
  const wait = ms ?? act.min + Math.random() * (act.max - act.min);
  tickTimer = setTimeout(async () => {
    if (!state.settings.paused) await generate("chatter");
    scheduleTick();
  }, wait);
}

// ---------- 스트리머 입력 ----------
function botAskedRecently() {
  // 최근 40초 안에 봇이 스트리머에게 질문했으면, 스트리머의 다음 말은 그 대답일 가능성이 큼
  return state.chat.some((m) => m.kind === "bot" && Date.now() - m.at < 40000 && /[?？]\s*$|냐\s*$|까\s*$|ㄱ\?\s*$/.test(m.text));
}

function isAddressingChat(text) {
  if (botAskedRecently()) return true;
  if (/채팅|챗|얘들아|여러분|시청자|님들|너네|너희|다들|어때|어떻게 생각|맞지|알아\?|아는 사람/.test(text)) return true;
  const flat = text.replace(/\s+/g, "");
  return personas.some((p) => [p.nick, ...(p.aliases || [])].some((a) => flat.includes(a.replace(/\s+/g, ""))));
}

let replyTimer = null;
function onStreamerSpeech(text, { typed = false } = {}) {
  text = String(text || "").trim();
  if (!text) return;
  state.speech.push({ text, at: Date.now() });
  if (state.speech.length > 60) state.speech.shift();
  if (!typed) logLine(`(스트리머 음성) ${text}`);
  if (state.settings.paused) return;
  clearTimeout(replyTimer);
  if (typed || isAddressingChat(text)) {
    // 말이 이어질 수 있으니 잠깐 기다렸다가 답장
    replyTimer = setTimeout(() => generate("reply"), typed ? 300 : 1500);
  } else {
    // 그냥 혼잣말이면 다음 잡담을 앞당김 (지금 생성 중이면 끝나자마자 한 번 더)
    if (state.busy) state.pendingChatter = true;
    else scheduleTick(2000 + Math.random() * 2000);
  }
}

// ---------- 화면 인식 ----------
let visionBusy = false;
const frameInfo = { count: 0, at: 0, last: "" };

// ---------- 게임/PC 소리 (크기 정보만 받음) ----------
const sound = { mood: "", at: 0, events: [] };
function onSound(body) {
  if (body.event === "spike") {
    sound.events.push({ text: "갑자기 큰 소리가 났다 (폭발, 비명, 효과음, 놀라는 소리 등일 수 있음)", at: Date.now() });
    if (sound.events.length > 10) sound.events.shift();
    sound.at = Date.now();
    if (!state.settings.paused) scheduleTick(600 + Math.random() * 800);
  } else if (body.event === "summary") {
    const loud = Number(body.loudShare) || 0;
    const silent = Number(body.silentShare) || 0;
    sound.mood = silent > 0.8
      ? "소리는 공유되고 있지만 지금은 거의 조용하다"
      : loud > 0.5
        ? "게임/PC 소리가 크게 잘 들린다 (전투, 큰 음악 등으로 시끄러움)"
        : loud > 0.15
          ? "게임/PC 소리가 적당한 크기로 잘 들린다"
          : "게임/PC 소리가 작게 잔잔하게 들린다";
    sound.at = Date.now();
  }
  pushStatus();
}
async function onFrame(base64Jpeg) {
  frameInfo.count += 1;
  frameInfo.at = Date.now();
  frameInfo.last = base64Jpeg;
  pushStatus();
  if (DEMO || visionBusy || state.settings.paused) return;
  visionBusy = true;
  try {
    const recentSpeech = state.speech.slice(-5).map((x) => x.text).join(" / ") || "(없음)";
    const text = await callModel({
      model: MODELS.vision,
      system: VISION_SYSTEM,
      content: [
        { type: "image", source: { type: "base64", media_type: "image/jpeg", data: base64Jpeg } },
        {
          type: "text",
          text: `방송 주제: ${state.settings.topic || "(미정)"}
최근 스트리머 발언: ${recentSpeech}
직전 화면 분석: ${state.scene || "(없음)"}

지금 화면을 분석해서 JSON으로 답해라.
- what: 무엇을 하는 중인지 (게임이면 게임 이름과 모드/맵/캐릭터, 영상/웹이면 무슨 사이트/영상인지). 확실하지 않으면 "추정"이라고 밝혀라.
- details: 화면에서 실제로 읽히는 구체적 정보 (체력, 점수, 킬/데스, 남은 시간, 아이템, 메뉴, 자막, 화면 속 글자, 닉네임 등). 보이는 것만, 지어내지 말 것.
- happening: 지금 벌어지는 일과 직전 화면 대비 달라진 점 1~2문장.
- talk_points: 시청자가 채팅으로 반응하기 좋은 구체적 포인트 2~4개 (놀릴 거리, 감탄 포인트, 궁금한 점, 훈수 거리).
- notable: 직전 대비 큰 사건(죽음, 승리, 패배, 레벨업, 실수, 깜짝 장면, 장면 전환)이 있으면 true`,
        },
      ],
      format: {
        type: "json_schema",
        schema: {
          type: "object",
          properties: {
            what: { type: "string" },
            details: { type: "string" },
            happening: { type: "string" },
            talk_points: { type: "array", items: { type: "string" } },
            notable: { type: "boolean" },
          },
          required: ["what", "details", "happening", "talk_points", "notable"],
          additionalProperties: false,
        },
      },
      maxTokens: 3000,
    });
    if (text) {
      const p = JSON.parse(text);
      const scene = `무엇: ${p.what}\n화면 정보: ${p.details}\n상황: ${p.happening}\n채팅 포인트: ${(p.talk_points || []).join(" / ")}`;
      if (state.scene) {
        state.sceneHistory.push({ text: p.happening, at: state.sceneAt });
        if (state.sceneHistory.length > 6) state.sceneHistory.shift();
      }
      state.scene = scene;
      state.sceneAt = Date.now();
      if (p.notable) scheduleTick(500);
    }
  } catch (e) {
    state.lastError = describeError(e);
    console.error("[화면 인식 오류]", state.lastError);
  } finally {
    visionBusy = false;
    pushStatus();
  }
}


// ---------- 게임/영상 속 말소리 받아쓰기 (선택 기능, install-whisper.bat 필요) ----------
const WCFG = config.whisper || {};
const WHISPER_PORT = Number(WCFG.port) || 3940;
// install-whisper.bat은 OneDrive/한글 폴더를 피해서 %LOCALAPPDATA%\stream-chat-bots\whisper-venv 에 설치함
const venvPython = IS_WIN
  ? path.join(process.env.LOCALAPPDATA || path.join(process.env.USERPROFILE || "", "AppData", "Local"), "stream-chat-bots", "whisper-venv", "Scripts", "python.exe")
  : path.join(here, ".whisper-venv", "bin", "python");
const whisperPython = WCFG.python || venvPython;
const whisper = { status: "off", detail: "", proc: null, busy: false, pending: null };
const gameSpeech = []; // { text, at }

function whisperInstalled() {
  return fs.existsSync(whisperPython);
}
function startWhisper() {
  if (whisper.proc) return;
  if (!whisperInstalled()) {
    whisper.status = "not-installed";
    whisper.detail = "음성 인식 부품이 아직 없어요. 아래 '설치하기' 버튼을 눌러주세요.";
    pushStatus();
    return;
  }
  whisper.status = "starting";
  whisper.detail = "받아쓰기 모델 불러오는 중… (처음엔 1~2분)";
  pushStatus();
  const proc = spawn(whisperPython, [path.join(here, "whisper_server.py")], {
    cwd: here,
    windowsHide: true,
    env: {
      ...process.env,
      PYTHONIOENCODING: "utf-8",
      WHISPER_PORT: String(WHISPER_PORT),
      WHISPER_MODEL: WCFG.model || "small",
      WHISPER_DEVICE: WCFG.device || "cpu",
      WHISPER_THREADS: String(WCFG.threads || 4),
    },
  });
  whisper.proc = proc;
  let errText = "";
  const onOut = (d) => {
    const t = String(d);
    if (t.includes("준비 완료")) {
      whisper.status = "ready";
      whisper.detail = "게임/영상 속 말을 알아듣는 중";
      pushStatus();
    }
  };
  proc.stdout.on("data", onOut);
  proc.stderr.on("data", (d) => {
    errText = (errText + String(d)).slice(-600);
    onOut(d);
  });
  proc.on("exit", (code) => {
    whisper.proc = null;
    if (whisper.status !== "off") {
      whisper.status = "error";
      whisper.detail = `받아쓰기 프로그램이 꺼졌어요 (코드 ${code}). ${errText.split("\n").filter(Boolean).slice(-2).join(" ")}`;
      console.error("[받아쓰기 오류]", whisper.detail);
      pushStatus();
    }
  });
}
function stopWhisper() {
  whisper.status = "off";
  whisper.detail = "";
  if (whisper.proc) whisper.proc.kill();
  whisper.proc = null;
  pushStatus();
}
process.on("exit", () => whisper.proc && whisper.proc.kill());

async function transcribeChunk(buf) {
  if (whisper.status !== "ready") return;
  if (whisper.busy) {
    whisper.pending = buf; // 밀리면 최신 것 하나만 남김
    return;
  }
  whisper.busy = true;
  try {
    const r = await fetch(`http://127.0.0.1:${WHISPER_PORT}/transcribe`, {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: buf,
    });
    const data = await r.json();
    const text = String(data.text || "").trim();
    if (text) {
      gameSpeech.push({ text, at: Date.now() });
      if (gameSpeech.length > 30) gameSpeech.shift();
      logLine(`(게임 속 말) ${text}`);
      broadcast({ type: "gameSpeech", text });
      if (!state.settings.paused) scheduleTick(1500 + Math.random() * 1500);
    }
  } catch (e) {
    console.error("[받아쓰기 오류]", e.message);
  } finally {
    whisper.busy = false;
    if (whisper.pending) {
      const next = whisper.pending;
      whisper.pending = null;
      transcribeChunk(next);
    }
  }
}

function gameSpeechText() {
  const recent = gameSpeech.filter((g) => Date.now() - g.at < 120000).slice(-8);
  if (!recent.length) return "(없음)";
  return recent.map((g) => `(${ago(g.at)}) ${g.text}`).join("\n");
}

function readRaw(req, limit = 4 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error("too large"));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

// ---------- 진단 (조종실의 🔧 버튼) ----------
async function diagnose() {
  const lines = [];
  const t0 = Date.now();
  lines.push(`실행 방식: ${BACKEND === "claude-code" ? "구독(Claude Code)" : BACKEND === "api" ? "API 키" : "데모"}`);
  if (DEMO) {
    lines.push(`❌ 데모 모드라서 AI가 연결돼 있지 않아요. 이유: ${DEMO_REASON}`);
    return lines;
  }
  if (CC) lines.push(`Claude Code 위치: ${CLAUDE.cmd}`);
  try {
    const t = Date.now();
    const text = await callModel({ model: MODELS.chatter, system: "짧게 답하는 테스트 봇", content: "'연결 성공' 이라고만 답해" });
    lines.push(`✅ AI 대화 테스트 성공 (${((Date.now() - t) / 1000).toFixed(1)}초): ${String(text).trim().slice(0, 40)}`);
  } catch (e) {
    lines.push(`❌ AI 대화 테스트 실패: ${describeError(e)}`);
    return lines;
  }
  if (!frameInfo.count) {
    lines.push("❌ 화면을 한 번도 못 받았어요. 🖥️ 화면 보여주기 버튼을 눌러 공유할 화면을 골라주세요.");
    return lines;
  }
  lines.push(`화면 받은 횟수: ${frameInfo.count}번 (마지막: ${ago(frameInfo.at)})`);
  try {
    const t = Date.now();
    const text = await callModel({
      model: MODELS.vision,
      system: "화면을 보고 한국어로 짧게 설명하는 도우미",
      content: [
        { type: "image", source: { type: "base64", media_type: "image/jpeg", data: frameInfo.last } },
        { type: "text", text: "이 화면에 뭐가 보이는지 한 문장으로 말해. 화면이 전부 검거나 비어 있으면 '검은 화면'이라고 말해." },
      ],
    });
    lines.push(`✅ 화면 인식 테스트 성공 (${((Date.now() - t) / 1000).toFixed(1)}초): ${String(text).trim().slice(0, 200)}`);
  } catch (e) {
    lines.push(`❌ 화면 인식 테스트 실패: ${describeError(e)}`);
  }
  lines.push(`현재 봇들이 듣는 소리: ${soundText()}`);
  lines.push(`게임 속 말 받아쓰기: ${whisper.status} ${whisper.detail} / 최근: ${gameSpeech.at(-1)?.text || "(없음)"}`);
  lines.push(`현재 봇들이 알고 있는 화면: ${state.scene || "(아직 없음)"}`);
  lines.push(`마지막 오류: ${state.lastError || "없음"}`);
  lines.push(`총 ${((Date.now() - t0) / 1000).toFixed(1)}초`);
  return lines;
}

// ---------- 데모 모드 (API 키 없을 때 화면 확인용) ----------
const DEMO_LINES = {
  kk: ["ㅋㅋㅋㅋㅋ", "ㄹㅇㅋㅋ", "아 미쳤다ㅋㅋㅋ", "ㅋㅋㅋㅋ뭐함"],
  hunsu: ["아니 거기서 왜 그걸 함", "오른쪽 먼저 가야지", "내가 하면 1분컷임", "훈수 아님 조언임"],
  tsun: ["방금 그거 클립 각ㅋㅋ", "역시 기대를 저버리지 않네", "...인정은 함"],
  newbie: ["이거 무슨 게임이에요?", "방금 들어왔는데 뭐하는 중이에요?", "오 재밌어보여요"],
  fan: ["가보자고!!!", "우리 스트리머 최고ㅠㅠ", "이번엔 된다!!"],
  drip: ["방송이 방송방송하네요", "이 정도면 게임이 아니라 개임"],
  analyst: ["지금 흐름 나쁘지 않네요", "아까보다 확실히 나아졌어요"],
};
function demoMessages(mode, maxMsgs) {
  const enabled = personas.filter((p) => !state.settings.disabled.includes(p.id));
  if (!enabled.length) return [];
  const n = mode === "reply" ? 2 : Math.floor(Math.random() * maxMsgs) + 1;
  const out = [];
  const last = state.speech.at(-1);
  for (let i = 0; i < n; i++) {
    const p = enabled[Math.floor(Math.random() * enabled.length)];
    let text;
    if (mode === "reply" && i === 0 && last) text = `ㅋㅋ "${last.text.slice(0, 20)}" 이거 나한테 한 말임?`;
    else {
      const lines = DEMO_LINES[p.id] || ["ㅋㅋㅋ"];
      text = lines[Math.floor(Math.random() * lines.length)];
    }
    out.push({ bot_id: p.id, text: `${text}`, delay_ms: 600 + Math.random() * 1500 });
  }
  return out;
}

// ---------- HTTP ----------
function readBody(req, limit = 8 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error("too large"));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"));
      } catch (e) {
        reject(e);
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, code, obj) {
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(obj));
}

function serveFile(res, file, type) {
  fs.readFile(path.join(here, "public", file), (err, data) => {
    if (err) return sendJson(res, 404, { error: "not found" });
    res.writeHead(200, { "Content-Type": `${type}; charset=utf-8`, "Cache-Control": "no-store" });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  try {
    if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/control")) return serveFile(res, "control.html", "text/html");
    if (req.method === "GET" && url.pathname === "/overlay") return serveFile(res, "overlay.html", "text/html");
    if (req.method === "GET" && url.pathname === "/events") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      });
      res.write(`data: ${JSON.stringify(publicStatus())}\n\n`);
      res.write(`data: ${JSON.stringify({ type: "history", chat: state.chat.slice(-50) })}\n\n`);
      res.write(`data: ${JSON.stringify({ type: "overlay", aiLabel: userSettings.aiLabel !== false })}\n\n`);
      sseClients.add(res);
      const ping = setInterval(() => res.write(": ping\n\n"), 20000);
      req.on("close", () => {
        clearInterval(ping);
        sseClients.delete(res);
      });
      return;
    }
    if (req.method === "POST" && url.pathname === "/api/speech") {
      const { text } = await readBody(req);
      onStreamerSpeech(text);
      return sendJson(res, 200, { ok: true });
    }
    if (req.method === "POST" && url.pathname === "/api/say") {
      const { text, show } = await readBody(req);
      const t = String(text || "").trim().slice(0, 200);
      if (t && show !== false) addChat({ nick: state.settings.streamerName, color: "#FF4D4D", text: t, kind: "streamer" });
      onStreamerSpeech(t, { typed: true });
      return sendJson(res, 200, { ok: true });
    }
    if (req.method === "POST" && url.pathname === "/api/whisper") {
      const { on } = await readBody(req);
      if (on) startWhisper();
      else stopWhisper();
      return sendJson(res, 200, { ok: true, status: whisper.status });
    }
    if (req.method === "POST" && url.pathname === "/api/game-audio") {
      const buf = await readRaw(req);
      if (buf.length) transcribeChunk(buf);
      return sendJson(res, 200, { ok: true });
    }
    if (req.method === "POST" && url.pathname === "/api/sound") {
      onSound(await readBody(req));
      return sendJson(res, 200, { ok: true });
    }
    if (req.method === "POST" && url.pathname === "/api/frame") {
      const { image } = await readBody(req);
      const b64 = String(image || "").replace(/^data:image\/\w+;base64,/, "");
      if (b64) onFrame(b64);
      return sendJson(res, 200, { ok: true });
    }
    if (req.method === "POST" && url.pathname === "/api/settings") {
      const body = await readBody(req);
      const s = state.settings;
      if (body.activity && ACTIVITY[body.activity]) s.activity = body.activity;
      if (typeof body.paused === "boolean") {
        s.paused = body.paused;
        if (!body.paused && state.budgetPaused) {
          state.budgetPaused = false;
          state.spend = []; // 다시 시작하면 1시간 계산을 새로 시작
          state.lastError = "";
        }
      }
      if (typeof body.topic === "string") {
        s.topic = body.topic.slice(0, 200);
        userSettings.streamTopic = s.topic;
        saveUserSettings();
      }
      if (typeof body.streamerName === "string" && body.streamerName.trim()) {
        s.streamerName = body.streamerName.trim().slice(0, 30);
        userSettings.streamerName = s.streamerName;
        saveUserSettings();
      }
      if (Array.isArray(body.disabled)) s.disabled = body.disabled.filter((id) => personaById[id]);
      if (body.activity) scheduleTick();
      pushStatus();
      return sendJson(res, 200, { ok: true });
    }
    if (req.method === "POST" && url.pathname === "/api/setup") {
      const b = await readBody(req);
      const newKey = typeof b.apiKey === "string" ? b.apiKey.trim() : "";
      if (newKey) {
        if (!/^sk-ant-/.test(newKey)) return sendJson(res, 200, { ok: false, reason: "API 키는 sk-ant- 로 시작해요. 키 전체를 복사했는지 확인해 주세요." });
        if (!(await loadSdk())) return sendJson(res, 200, { ok: false, reason: "AI 연결 부품이 설치되지 않았어요. 프로그램을 끄고 start.bat 을 다시 실행해 주세요." });
        try {
          const test = new Anthropic({ apiKey: newKey });
          await test.messages.create({ model: MODELS.chatter, max_tokens: 20, messages: [{ role: "user", content: "'연결 성공' 이라고만 답해" }] });
        } catch (e) {
          return sendJson(res, 200, { ok: false, reason: `키를 확인하지 못했어요: ${describeError(e)}` });
        }
        userSettings.anthropicApiKey = newKey;
      }
      if (typeof b.streamerName === "string" && b.streamerName.trim()) {
        userSettings.streamerName = b.streamerName.trim().slice(0, 30);
        state.settings.streamerName = userSettings.streamerName;
      }
      if (typeof b.vibe === "string" && VIBES[b.vibe]) userSettings.vibe = b.vibe;
      if (typeof b.customVibe === "string") userSettings.customVibe = b.customVibe.slice(0, 600);
      if (typeof b.aiLabel === "boolean") userSettings.aiLabel = b.aiLabel;
      if (b.maxKrwPerHour !== undefined) userSettings.maxKrwPerHour = Math.max(0, Math.round(Number(b.maxKrwPerHour) || 0));
      userSettings.setupDone = true;
      saveUserSettings();
      await initBackend();
      if (newKey && state.budgetPaused) state.budgetPaused = false;
      state.lastError = "";
      pushStatus();
      broadcast({ type: "overlay", aiLabel: userSettings.aiLabel !== false });
      return sendJson(res, 200, { ok: true, demo: DEMO, reason: DEMO_REASON });
    }
    if (req.method === "POST" && url.pathname === "/api/demo") {
      demoChosen = true;
      pushStatus();
      return sendJson(res, 200, { ok: true });
    }
    if (req.method === "POST" && url.pathname === "/api/install-whisper") {
      if (!IS_WIN) return sendJson(res, 200, { ok: false, reason: "윈도우에서만 자동 설치돼요." });
      // 새 검은 창에서 설치 프로그램을 띄움 (5~15분)
      spawn('start "" install-whisper.bat', { cwd: here, shell: true, windowsHide: false, detached: true }).unref();
      return sendJson(res, 200, { ok: true });
    }
    if (req.method === "POST" && url.pathname === "/api/diagnose") {
      const lines = await diagnose();
      logLine(`(진단) ${lines.join(" | ")}`);
      return sendJson(res, 200, { lines });
    }
    if (req.method === "POST" && url.pathname === "/api/feedback") {
      const { id, good } = await readBody(req);
      const ok = addFeedback(Number(id), !!good);
      if (ok) broadcast({ type: "feedback", id: Number(id), good: !!good });
      return sendJson(res, 200, { ok });
    }
    if (req.method === "POST" && url.pathname === "/api/learn") {
      learnBusy || pushStatus();
      const r = await learn();
      return sendJson(res, 200, r);
    }
    if (req.method === "POST" && url.pathname === "/api/clear") {
      state.chat = [];
      broadcast({ type: "clear" });
      return sendJson(res, 200, { ok: true });
    }
    sendJson(res, 404, { error: "not found" });
  } catch (e) {
    sendJson(res, 400, { error: String(e.message || e) });
  }
});

// 내 PC 안에서만 접속 가능하도록 localhost에만 엽니다.
server.listen(PORT, "127.0.0.1", () => {
  console.log("");
  console.log(`  가상 시청자 채팅방 v${VERSION} 이 켜졌어요!`);
  console.log(`  조종실 (크롬에서 열기):  http://localhost:${PORT}/`);
  console.log(`  OBS 브라우저 소스 주소:  http://localhost:${PORT}/overlay`);
  console.log("");
  if (DEMO) console.log(`  [설정 필요] ${DEMO_REASON}\n`);
  else if (CC) console.log(`  [구독 모드] 내 PC의 Claude Code로 실행해요. 잡담: ${MODELS.chatter} / 직접 대화: ${MODELS.reply} / 화면 인식: ${MODELS.vision}\n`);
  else console.log(`  잡담: ${MODELS.chatter} / 직접 대화: ${MODELS.reply} / 화면 인식: ${MODELS.vision}\n`);
  console.log("  끄려면 이 창을 닫거나 Ctrl+C\n");
  scheduleTick(3000);
});
