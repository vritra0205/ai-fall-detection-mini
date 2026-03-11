import { Hono } from 'hono'
import { cors } from 'hono/cors'

type Bindings = {
  OPENAI_API_KEY: string
  OPENAI_BASE_URL: string
}

const app = new Hono<{ Bindings: Bindings }>()

app.use('/api/*', cors())

// ────────────────────────────────────────────
// POST /api/analyze
// 프론트에서 YOLO + OCR로 추출한 텍스트 데이터만 받아
// GPT에게 루틴/식단 생성을 요청한다 (이미지 전송 없음)
// ────────────────────────────────────────────
app.post('/api/analyze', async (c) => {
  try {
    const body = await c.req.json() as {
      goal: string
      level: string
      age: string
      gender: string
      bodyAnalysis: {          // YOLO가 뽑은 체형 데이터
        bodyType: string
        shoulderHipRatio: number
        waistHipRatio: number
        shoulderImbalance: number
        hipImbalance: number
        imbalanceDetails: string
        raw: string
      } | null
      inbodyData: {            // Tesseract가 뽑은 인바디 수치
        weight?: string
        bodyFat?: string
        muscleMass?: string
        bmi?: string
        visceralFat?: string
        bmr?: string
        raw: string
      } | null
    }

    const { goal, level, age, gender, bodyAnalysis, inbodyData } = body

    const apiKey  = c.env?.OPENAI_API_KEY  || ''
    const baseURL = c.env?.OPENAI_BASE_URL || 'https://api.openai.com/v1'

    const goalText: Record<string, string> = {
      muscle:   '근비대 및 근력 강화 (점진적 과부하 원칙)',
      fat:      '체지방 감소 (칼로리 적자 + 유산소 병행)',
      cardio:   '심폐지구력 향상 (유산소 중심)',
      maintain: '체형 유지 및 컨디셔닝',
    }
    const levelText: Record<string, string> = {
      beginner:     '초보자 (6개월 미만)',
      intermediate: '중급자 (6개월~2년)',
      advanced:     '고급자 (2년 이상)',
    }

    // ── 체형 분석 요약 텍스트 생성 ──
    let bodySection = '체형 사진 미제공 — 일반 체형 가정'
    if (bodyAnalysis) {
      bodySection = `
[YOLOv8 체형 분석 결과]
- 체형 타입: ${bodyAnalysis.bodyType}
- 어깨:힙 비율: ${bodyAnalysis.shoulderHipRatio.toFixed(2)}
- 허리:힙 비율: ${bodyAnalysis.waistHipRatio.toFixed(2)}
- 어깨 좌우 불균형: ${bodyAnalysis.shoulderImbalance.toFixed(1)}%
- 힙 좌우 불균형: ${bodyAnalysis.hipImbalance.toFixed(1)}%
- 불균형 세부사항: ${bodyAnalysis.imbalanceDetails}
      `.trim()
    }

    // ── 인바디 수치 요약 텍스트 생성 ──
    let inbodySection = '인바디 결과지 미제공 — 표준 수치 가정'
    if (inbodyData) {
      const fields = [
        inbodyData.weight      && `체중: ${inbodyData.weight}`,
        inbodyData.bodyFat     && `체지방률: ${inbodyData.bodyFat}`,
        inbodyData.muscleMass  && `골격근량: ${inbodyData.muscleMass}`,
        inbodyData.bmi         && `BMI: ${inbodyData.bmi}`,
        inbodyData.visceralFat && `내장지방: ${inbodyData.visceralFat}`,
        inbodyData.bmr         && `기초대사량: ${inbodyData.bmr}`,
      ].filter(Boolean).join(' / ')

      inbodySection = `[Tesseract OCR 인바디 수치]\n${fields || inbodyData.raw}`
    }

    const userPrompt = `
사용자 정보:
- 나이: ${age}세 / 성별: ${gender === 'male' ? '남성' : '여성'}
- 운동 목표: ${goalText[goal] ?? goal}
- 운동 레벨: ${levelText[level] ?? level}

${bodySection}

${inbodySection}

위 데이터를 바탕으로 맞춤형 7일 주간 운동 루틴, 식단 계획, 회복 계획을 아래 JSON 형식으로 제공해주세요.
다른 텍스트 없이 JSON만 출력하세요.
    `.trim()

    const systemPrompt = `당신은 전문 퍼스널 트레이너이자 스포츠 영양사입니다.
반드시 아래 JSON 스키마로만 응답하세요.
{
  "bodyAnalysis": "string",
  "inbodyAnalysis": "string",
  "weeklyRoutine": [
    {
      "day": "string",
      "focus": "string",
      "type": "strength|cardio|rest",
      "exercises": [
        {
          "name": "string",
          "sets": number,
          "reps": "string",
          "restSeconds": number,
          "description": "string",
          "principle": "string",
          "tips": "string"
        }
      ],
      "totalMinutes": number
    }
  ],
  "progressionPlan": {
    "week1_2": "string",
    "week3_4": "string",
    "week5_8": "string"
  },
  "mealPlan": {
    "dailyCalories": number,
    "protein": number,
    "carbs": number,
    "fat": number,
    "breakfast": "string",
    "lunch": "string",
    "dinner": "string",
    "snack": "string",
    "notes": "string"
  },
  "recoveryPlan": {
    "sleepHours": number,
    "sleepTips": "string",
    "restDays": "string",
    "recoveryTips": "string"
  }
}`

    const response = await fetch(`${baseURL}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: 'gpt-5-mini',
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user',   content: userPrompt   },
        ],
        max_tokens: 4000,
        temperature: 0.7,
      }),
    })

    if (!response.ok) {
      const err = await response.text()
      return c.json({ error: `GPT API 오류: ${response.status} — ${err}` }, 500)
    }

    const data = await response.json() as {
      choices: { message: { content: string } }[]
    }
    const content = data.choices[0]?.message?.content ?? ''

    try {
      const match = content.match(/\{[\s\S]*\}/)
      if (match) return c.json({ success: true, data: JSON.parse(match[0]) })
      throw new Error('JSON 없음')
    } catch {
      return c.json({ error: '응답 파싱 실패', raw: content }, 500)
    }

  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 500)
  }
})

// ────────────────────────────────────────────
// GET /  — 메인 SPA
// ────────────────────────────────────────────
app.get('/', (c) => c.html(HTML))

export default app

// ════════════════════════════════════════════
// HTML / CSS / JS (단일 파일 SPA)
// ════════════════════════════════════════════
const HTML = /* html */`<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
<title>FitAI Coach</title>
<script src="https://cdn.tailwindcss.com"></script>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@6.4.0/css/all.min.css">
<!-- ONNX Runtime Web (YOLOv8 추론) -->
<script src="https://cdn.jsdelivr.net/npm/onnxruntime-web@1.18.0/dist/ort.min.js"></script>
<!-- Tesseract.js (OCR) -->
<script src="https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js"></script>
<style>
:root{--p:#6366f1;--pd:#4f46e5;--acc:#f59e0b;--ok:#10b981;--ng:#ef4444;--bg:#0f172a;--card:#1e293b;--card2:#273549;--t1:#f1f5f9;--t2:#94a3b8}
*{box-sizing:border-box;margin:0;padding:0}
body{background:var(--bg);color:var(--t1);font-family:'Segoe UI',-apple-system,sans-serif;min-height:100vh;overflow-x:hidden}
.g{background:linear-gradient(135deg,#6366f1,#8b5cf6 50%,#06b6d4)}
.card{background:var(--card);border:1px solid rgba(255,255,255,.08);border-radius:16px}
.card2{background:var(--card2);border-radius:12px}
.btn{background:linear-gradient(135deg,#6366f1,#8b5cf6);color:#fff;border:none;border-radius:12px;padding:12px 24px;cursor:pointer;font-weight:600;transition:all .2s;font-size:15px}
.btn:hover{transform:translateY(-1px);box-shadow:0 8px 25px rgba(99,102,241,.4)}
.btn:disabled{opacity:.45;cursor:not-allowed;transform:none}
.btn2{background:rgba(255,255,255,.1);color:#fff;border:1px solid rgba(255,255,255,.2);border-radius:10px;padding:10px 20px;cursor:pointer;transition:all .2s;font-size:14px}
.btn2:hover{background:rgba(255,255,255,.15)}

/* ── 업로드 영역 ── */
.upzone{position:relative;border:2px dashed rgba(99,102,241,.45);border-radius:16px;overflow:hidden;transition:all .3s;background:rgba(99,102,241,.04);cursor:pointer}
.upzone:hover,.upzone.drag{border-color:#6366f1;background:rgba(99,102,241,.1)}
.upzone input[type=file]{position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer;z-index:10}
.upzone .ph{pointer-events:none;padding:28px 16px;text-align:center}
.upzone .preview{pointer-events:none;padding:12px;display:none;text-align:center}
.upzone.has-file .ph{display:none}
.upzone.has-file .preview{display:block}

/* ── 진행 스텝 ── */
.step-bar{display:flex;gap:4px;margin-bottom:6px}
.step{flex:1;height:4px;border-radius:2px;background:rgba(255,255,255,.12);transition:background .4s}
.step.done{background:#6366f1}
.step.active{background:linear-gradient(90deg,#6366f1,#8b5cf6);animation:pulse-bar 1.2s infinite}
@keyframes pulse-bar{0%,100%{opacity:1}50%{opacity:.55}}

/* ── 탭 ── */
.tab{padding:9px 18px;border-radius:10px;cursor:pointer;font-weight:500;transition:all .2s;border:none;color:var(--t2);background:transparent;font-size:14px}
.tab.on{background:rgba(99,102,241,.3);color:#fff}

/* ── 세트 도트 ── */
.dot{width:34px;height:34px;border-radius:50%;border:2px solid rgba(255,255,255,.2);display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:700;cursor:pointer;transition:all .2s;flex-shrink:0}
.dot.done{background:var(--ok);border-color:var(--ok);color:#fff}
.dot.cur{border-color:#6366f1;color:#6366f1;box-shadow:0 0 0 4px rgba(99,102,241,.2)}

/* ── 원형 타이머 ── */
.ring{transition:stroke-dashoffset .8s linear}

/* ── 오버레이 ── */
.ov{position:fixed;inset:0;z-index:1000;background:rgba(0,0,0,.85);backdrop-filter:blur(8px);display:flex;align-items:center;justify-content:center}

/* ── 기타 ── */
.hidden{display:none!important}
.fade{animation:fadeIn .4s ease}
@keyframes fadeIn{from{opacity:0;transform:translateY(16px)}to{opacity:1;transform:translateY(0)}}
.chip{display:inline-block;padding:3px 10px;border-radius:20px;font-size:11px;font-weight:700}
.chip-s{background:rgba(99,102,241,.3);color:#a5b4fc}
.chip-c{background:rgba(6,182,212,.3);color:#67e8f9}
.chip-r{background:rgba(16,185,129,.3);color:#6ee7b7}
.shimmer{background:linear-gradient(90deg,rgba(255,255,255,.05) 25%,rgba(255,255,255,.1) 50%,rgba(255,255,255,.05) 75%);background-size:200% 100%;animation:sh 1.5s infinite;border-radius:8px}
@keyframes sh{0%{background-position:-200% 0}100%{background-position:200% 0}}
select,input[type=number]{background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.1);border-radius:10px;color:#fff;padding:10px 14px;font-size:15px;width:100%;outline:none}
select:focus,input:focus{border-color:#6366f1}
select option{background:#1e293b}
::-webkit-scrollbar{width:5px}
::-webkit-scrollbar-thumb{background:rgba(255,255,255,.2);border-radius:3px}
.nav-i{display:flex;flex-direction:column;align-items:center;padding:8px 0;cursor:pointer;color:var(--t2);transition:color .2s;font-size:10px;gap:3px;border-top:2px solid transparent;flex:1}
.nav-i.on{color:#6366f1;border-top-color:#6366f1}
.nav-i i{font-size:20px}
.goal-btn{padding:12px;border-radius:12px;cursor:pointer;border:2px solid rgba(255,255,255,.1);background:rgba(255,255,255,.04);transition:all .2s;text-align:center}
.goal-btn.on{border-color:#6366f1;background:rgba(99,102,241,.2)}
.mbar{height:7px;border-radius:4px;overflow:hidden;background:rgba(255,255,255,.1)}
/* 분석 결과 카드 */
.result-badge{display:flex;align-items:center;gap:8px;padding:10px 14px;border-radius:12px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.08)}
/* 불균형 게이지 */
.gauge-track{height:6px;border-radius:3px;background:rgba(255,255,255,.1);overflow:hidden}
.gauge-fill{height:100%;border-radius:3px;transition:width .6s ease}
</style>
</head>
<body>

<!-- ── 헤더 ── -->
<header class="g px-4 py-3 flex items-center justify-between sticky top-0 z-50">
  <div class="flex items-center gap-3">
    <div class="w-9 h-9 bg-white/20 rounded-xl flex items-center justify-center">
      <i class="fas fa-dumbbell text-white"></i>
    </div>
    <div>
      <h1 class="font-bold text-white leading-tight">FitAI Coach</h1>
      <p class="text-white/65 text-xs">YOLOv8 · OCR · GPT</p>
    </div>
  </div>
  <span id="profileBadge" class="hidden bg-white/20 rounded-full px-3 py-1 text-xs text-white font-medium"></span>
</header>

<!-- ── 메인 ── -->
<main class="max-w-xl mx-auto pb-24">

  <!-- ════ 섹션: 입력 ════ -->
  <section id="sec-input" class="px-4 py-5 fade">

    <!-- 안내 배너 -->
    <div class="card p-4 mb-4 flex items-start gap-4">
      <div class="w-11 h-11 g rounded-2xl flex items-center justify-center flex-shrink-0">
        <i class="fas fa-robot text-white text-lg"></i>
      </div>
      <div>
        <p class="font-bold mb-0.5">브라우저 내 완전 로컬 분석</p>
        <p class="text-xs text-slate-400">사진은 외부로 전송되지 않습니다.<br>YOLOv8 포즈 분석 + Tesseract OCR → GPT 루틴 생성</p>
      </div>
    </div>

    <!-- 기본 정보 -->
    <div class="card p-4 mb-3">
      <p class="font-semibold mb-3 text-sm flex items-center gap-2"><i class="fas fa-user text-indigo-400"></i> 기본 정보</p>
      <div class="grid grid-cols-2 gap-2 mb-2">
        <div><label class="text-xs text-slate-500 block mb-1">나이</label>
          <input type="number" id="iAge" value="30" min="15" max="80"></div>
        <div><label class="text-xs text-slate-500 block mb-1">성별</label>
          <select id="iGender"><option value="male">남성</option><option value="female">여성</option></select></div>
      </div>
      <label class="text-xs text-slate-500 block mb-1">운동 경험</label>
      <select id="iLevel">
        <option value="beginner">초보자 (6개월 미만)</option>
        <option value="intermediate">중급자 (6개월~2년)</option>
        <option value="advanced">고급자 (2년 이상)</option>
      </select>
    </div>

    <!-- 운동 목표 -->
    <div class="card p-4 mb-3">
      <p class="font-semibold mb-3 text-sm flex items-center gap-2"><i class="fas fa-bullseye text-amber-400"></i> 운동 목표</p>
      <div class="grid grid-cols-2 gap-2" id="goalGrid">
        <div class="goal-btn on" data-goal="muscle" onclick="pickGoal(this)"><div class="text-2xl mb-1">💪</div><div class="font-semibold text-sm">근비대·근력</div><div class="text-xs text-slate-400">점진적 과부하</div></div>
        <div class="goal-btn" data-goal="fat" onclick="pickGoal(this)"><div class="text-2xl mb-1">🔥</div><div class="font-semibold text-sm">체지방 감소</div><div class="text-xs text-slate-400">칼로리 적자</div></div>
        <div class="goal-btn" data-goal="cardio" onclick="pickGoal(this)"><div class="text-2xl mb-1">🏃</div><div class="font-semibold text-sm">유산소 향상</div><div class="text-xs text-slate-400">심폐지구력</div></div>
        <div class="goal-btn" data-goal="maintain" onclick="pickGoal(this)"><div class="text-2xl mb-1">⚡</div><div class="font-semibold text-sm">체형 유지</div><div class="text-xs text-slate-400">컨디셔닝</div></div>
      </div>
    </div>

    <!-- 업로드 -->
    <div class="card p-4 mb-4">
      <p class="font-semibold mb-3 text-sm flex items-center gap-2">
        <i class="fas fa-camera text-blue-400"></i> 분석 자료 업로드
        <span class="text-xs text-slate-500 font-normal">(선택 · 로컬 처리)</span>
      </p>
      <div class="grid grid-cols-2 gap-3">

        <!-- 체형 사진 -->
        <div>
          <p class="text-xs text-slate-400 mb-1">📷 체형 사진</p>
          <label class="upzone block" id="bodyZone">
            <input type="file" accept="image/*" id="bodyFile" onchange="onFileChange(this,'body')">
            <div class="ph">
              <i class="fas fa-user-circle text-3xl text-indigo-400 mb-2 block"></i>
              <p class="text-sm font-medium">전신 사진</p>
              <p class="text-xs text-slate-500 mt-0.5">클릭 또는 드래그</p>
            </div>
            <div class="preview">
              <img id="bodyThumb" class="w-16 h-16 object-cover rounded-lg mx-auto mb-1">
              <p id="bodyFname" class="text-xs text-slate-400 truncate"></p>
            </div>
          </label>
        </div>

        <!-- 인바디 결과지 -->
        <div>
          <p class="text-xs text-slate-400 mb-1">📊 인바디 결과지</p>
          <label class="upzone block" id="inbodyZone">
            <input type="file" accept="image/*" id="inbodyFile" onchange="onFileChange(this,'inbody')">
            <div class="ph">
              <i class="fas fa-chart-bar text-3xl text-cyan-400 mb-2 block"></i>
              <p class="text-sm font-medium">결과지 사진</p>
              <p class="text-xs text-slate-500 mt-0.5">클릭 또는 드래그</p>
            </div>
            <div class="preview">
              <img id="inbodyThumb" class="w-16 h-16 object-cover rounded-lg mx-auto mb-1">
              <p id="inbodyFname" class="text-xs text-slate-400 truncate"></p>
            </div>
          </label>
        </div>
      </div>
    </div>

    <!-- 분석 시작 -->
    <button class="btn w-full py-4 text-base" id="runBtn" onclick="runPipeline()">
      <i class="fas fa-magic mr-2"></i> 분석 시작
    </button>

    <!-- 파이프라인 진행 패널 -->
    <div id="pipePanel" class="hidden mt-4 card p-5">
      <div class="step-bar mb-3" id="stepBar">
        <div class="step" id="s0"></div>
        <div class="step" id="s1"></div>
        <div class="step" id="s2"></div>
        <div class="step" id="s3"></div>
      </div>
      <p class="text-sm font-semibold mb-1" id="pipeTitle">준비 중...</p>
      <p class="text-xs text-slate-400" id="pipeMsg"></p>
      <div class="mt-3 space-y-1">
        <div class="shimmer h-2 w-full"></div>
        <div class="shimmer h-2 w-4/5"></div>
        <div class="shimmer h-2 w-2/3"></div>
      </div>
    </div>

  </section>

  <!-- ════ 섹션: 루틴 ════ -->
  <section id="sec-routine" class="hidden px-4 py-5 fade">

    <div class="flex items-center justify-between mb-4">
      <div>
        <h2 class="font-bold text-xl">주간 운동 루틴</h2>
        <p class="text-xs text-slate-400" id="routineSub">AI 맞춤 7일 플랜</p>
      </div>
      <button class="btn2 text-xs py-1.5 px-3" onclick="goSec('input')"><i class="fas fa-redo mr-1"></i>재분석</button>
    </div>

    <!-- 체형 분석 결과 카드 -->
    <div class="card p-4 mb-4" id="analysisCard">
      <p class="font-semibold text-sm mb-3 flex items-center gap-2"><i class="fas fa-microscope text-indigo-400"></i> 분석 결과</p>
      <!-- YOLO 결과 -->
      <div id="yoloResultCard" class="hidden mb-3">
        <p class="text-xs text-slate-500 mb-2 font-semibold uppercase tracking-wide">YOLOv8 체형 분석</p>
        <div class="grid grid-cols-3 gap-2 mb-3" id="yoloStats"></div>
        <div id="imbalanceSection"></div>
      </div>
      <!-- GPT 요약 -->
      <p class="text-xs text-slate-500 mb-1 font-semibold uppercase tracking-wide">AI 분석 요약</p>
      <p id="bodyAnalysisTxt" class="text-sm text-slate-300 leading-relaxed mb-2"></p>
      <p id="inbodyAnalysisTxt" class="text-sm text-slate-400 leading-relaxed border-t border-white/10 pt-2"></p>
    </div>

    <!-- 요일 탭 -->
    <div class="flex gap-1 overflow-x-auto pb-1 mb-3" id="dayTabs"></div>

    <!-- 운동 목록 -->
    <div id="exList" class="space-y-2"></div>

    <!-- 점진적 계획 -->
    <div class="card p-4 mt-4" id="progCard">
      <p class="font-semibold text-sm mb-3 flex items-center gap-2"><i class="fas fa-chart-line text-green-400"></i> 점진적 강화 계획</p>
      <div id="progContent" class="space-y-2 text-sm"></div>
    </div>

  </section>

  <!-- ════ 섹션: 트래커 ════ -->
  <section id="sec-tracker" class="hidden px-4 py-5 fade">
    <div class="flex items-center justify-between mb-4">
      <h2 class="font-bold text-xl">오늘의 트래커</h2>
      <span id="trackerChip" class="chip chip-s">근력 운동</span>
    </div>
    <div id="trackerBody"></div>
  </section>

  <!-- ════ 섹션: 식단·회복 ════ -->
  <section id="sec-nutrition" class="hidden px-4 py-5 fade">
    <h2 class="font-bold text-xl mb-4">식단 &amp; 회복 플랜</h2>
    <div class="flex gap-2 mb-4">
      <button class="tab on flex-1" id="tabMealBtn" onclick="switchNTab('meal')"><i class="fas fa-utensils mr-1"></i>식단</button>
      <button class="tab flex-1" id="tabSleepBtn" onclick="switchNTab('sleep')"><i class="fas fa-moon mr-1"></i>회복</button>
    </div>
    <div id="tabMeal"></div>
    <div id="tabSleep" class="hidden"></div>
  </section>

</main>

<!-- ── 하단 내비게이션 ── -->
<nav class="fixed bottom-0 left-0 right-0 bg-slate-900/95 backdrop-blur-lg border-t border-white/10 flex z-50">
  <div class="nav-i on" id="nav-input"     onclick="goSec('input')">    <i class="fas fa-plus-circle"></i><span>분석</span></div>
  <div class="nav-i"    id="nav-routine"   onclick="goSec('routine')">  <i class="fas fa-calendar-week"></i><span>루틴</span></div>
  <div class="nav-i"    id="nav-tracker"   onclick="goSec('tracker')">  <i class="fas fa-stopwatch"></i><span>트래커</span></div>
  <div class="nav-i"    id="nav-nutrition" onclick="goSec('nutrition')"><i class="fas fa-leaf"></i><span>식단·회복</span></div>
</nav>

<!-- ── 휴식 타이머 오버레이 ── -->
<div id="restOv" class="ov hidden">
  <div class="card p-7 mx-4 text-center max-w-sm w-full">
    <p class="font-bold text-green-400 mb-5 text-lg"><i class="fas fa-pause-circle mr-2"></i>휴식 시간</p>
    <div class="relative w-44 h-44 mx-auto mb-5">
      <svg class="w-full h-full -rotate-90" viewBox="0 0 160 160">
        <circle cx="80" cy="80" r="70" fill="none" stroke="rgba(255,255,255,.08)" stroke-width="12"/>
        <circle id="ringCircle" cx="80" cy="80" r="70" fill="none"
          stroke="url(#rg)" stroke-width="12" stroke-linecap="round"
          stroke-dasharray="439.8" stroke-dashoffset="0" class="ring"/>
        <defs><linearGradient id="rg" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="#6366f1"/>
          <stop offset="100%" stop-color="#06b6d4"/>
        </linearGradient></defs>
      </svg>
      <div class="absolute inset-0 flex flex-col items-center justify-center">
        <span id="timerNum" class="text-5xl font-bold tabular-nums">90</span>
        <span class="text-xs text-slate-400 mt-1">초 남음</span>
      </div>
    </div>
    <p id="nextTxt" class="text-sm text-slate-400 mb-5"></p>
    <div class="flex gap-3">
      <button class="btn2 flex-1" onclick="skipRest()"><i class="fas fa-forward mr-1"></i>건너뛰기</button>
      <button class="btn flex-1 py-2" onclick="addRest(30)"><i class="fas fa-plus mr-1"></i>+30초</button>
    </div>
  </div>
</div>

<!-- ── 운동 완료 모달 ── -->
<div id="doneOv" class="ov hidden">
  <div class="card p-8 mx-4 text-center max-w-sm w-full">
    <div class="w-20 h-20 mx-auto mb-4 g rounded-full flex items-center justify-center">
      <i class="fas fa-trophy text-white text-3xl"></i>
    </div>
    <h2 class="text-2xl font-bold mb-2">운동 완료! 🎉</h2>
    <p class="text-slate-400 mb-5" id="doneMsg"></p>
    <div class="grid grid-cols-3 gap-3 mb-5">
      <div class="card2 p-3"><p class="text-2xl font-bold text-indigo-400" id="doneEx">0</p><p class="text-xs text-slate-400">운동 수</p></div>
      <div class="card2 p-3"><p class="text-2xl font-bold text-cyan-400" id="doneSets">0</p><p class="text-xs text-slate-400">총 세트</p></div>
      <div class="card2 p-3"><p class="text-2xl font-bold text-green-400" id="doneMin">0</p><p class="text-xs text-slate-400">분</p></div>
    </div>
    <button class="btn w-full py-3" onclick="closeDone()"><i class="fas fa-home mr-2"></i>홈으로</button>
  </div>
</div>

<!-- ════════════════════════════════════
     앱 스크립트
════════════════════════════════════ -->
<script>
// ─────────────────────────────────
// 전역 상태
// ─────────────────────────────────
const S = {
  goal: 'muscle',
  data: null,       // GPT 결과
  yolo: null,       // YOLO 분석 결과
  ocr:  null,       // Tesseract 결과
  dayIdx: 0,
  dayExes: [],
  startTime: null,
}

const REST_TIMER = { iv: null, rem: 0, tot: 0 }

// ─────────────────────────────────
// 네비게이션
// ─────────────────────────────────
function goSec(name) {
  ;['input','routine','tracker','nutrition'].forEach(s => {
    document.getElementById('sec-'+s).classList.add('hidden')
    document.getElementById('nav-'+s).classList.remove('on')
  })
  document.getElementById('sec-'+name).classList.remove('hidden')
  document.getElementById('nav-'+name).classList.add('on')
  window.scrollTo(0,0)
}

// ─────────────────────────────────
// 목표 선택
// ─────────────────────────────────
function pickGoal(el) {
  document.querySelectorAll('.goal-btn').forEach(b => b.classList.remove('on'))
  el.classList.add('on')
  S.goal = el.dataset.goal
}

// ─────────────────────────────────
// 파일 업로드 핸들러
// (label > input 구조 — z-index:10 으로 직접 클릭 수신)
// ─────────────────────────────────
function onFileChange(input, type) {
  const file = input.files[0]
  if (!file) return
  const zone  = document.getElementById(type === 'body' ? 'bodyZone' : 'inbodyZone')
  const thumb = document.getElementById(type === 'body' ? 'bodyThumb' : 'inbodyThumb')
  const fname = document.getElementById(type === 'body' ? 'bodyFname' : 'inbodyFname')

  zone.classList.add('has-file')
  fname.textContent = file.name

  const reader = new FileReader()
  reader.onload = e => { thumb.src = e.target.result }
  reader.readAsDataURL(file)
}

// 드래그 앤 드롭 (label 위에 drag 이벤트 처리)
;['bodyZone','inbodyZone'].forEach(id => {
  const zone = document.getElementById(id)
  zone.addEventListener('dragover', e => { e.preventDefault(); zone.classList.add('drag') })
  zone.addEventListener('dragleave', () => zone.classList.remove('drag'))
  zone.addEventListener('drop', e => {
    e.preventDefault()
    zone.classList.remove('drag')
    const file = e.dataTransfer.files[0]
    if (!file) return
    const inputId = id === 'bodyZone' ? 'bodyFile' : 'inbodyFile'
    const type    = id === 'bodyZone' ? 'body' : 'inbody'
    const dt = new DataTransfer(); dt.items.add(file)
    document.getElementById(inputId).files = dt.files
    onFileChange(document.getElementById(inputId), type)
  })
})

// ─────────────────────────────────
// 파이프라인 진행 표시
// ─────────────────────────────────
function setStep(idx, title, msg) {
  ;[0,1,2,3].forEach(i => {
    const el = document.getElementById('s'+i)
    el.className = 'step ' + (i < idx ? 'done' : i === idx ? 'active' : '')
  })
  document.getElementById('pipeTitle').textContent = title
  document.getElementById('pipeMsg').textContent   = msg
}

// ─────────────────────────────────
// 메인 파이프라인
// ─────────────────────────────────
async function runPipeline() {
  const btn = document.getElementById('runBtn')
  btn.disabled = true
  btn.innerHTML = '<i class="fas fa-spinner fa-spin mr-2"></i>분석 중...'
  document.getElementById('pipePanel').classList.remove('hidden')

  try {
    // ── Step 0: 초기화 ──
    setStep(0, 'YOLO 모델 준비 중...', 'onnxruntime-web 초기화')

    const bodyFile   = document.getElementById('bodyFile').files[0]
    const inbodyFile = document.getElementById('inbodyFile').files[0]

    let yoloResult = null
    let ocrResult  = null

    // ── Step 1: YOLOv8 체형 분석 ──
    setStep(1, 'YOLOv8 체형 분석 중...', '포즈 키포인트에서 체형 특징 추출')
    if (bodyFile) {
      yoloResult = await analyzeBodyWithYOLO(bodyFile)
      S.yolo = yoloResult
    }

    // ── Step 2: Tesseract OCR ──
    setStep(2, 'OCR 인바디 수치 추출 중...', 'Tesseract.js로 텍스트 인식')
    if (inbodyFile) {
      ocrResult = await extractInbodyOCR(inbodyFile)
      S.ocr = ocrResult
    }

    // ── Step 3: GPT 루틴 생성 ──
    setStep(3, 'GPT 운동 루틴 생성 중...', '추출 데이터 기반 맞춤 프로그램 작성')

    const res = await fetch('/api/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        goal:         S.goal,
        level:        document.getElementById('iLevel').value,
        age:          document.getElementById('iAge').value,
        gender:       document.getElementById('iGender').value,
        bodyAnalysis: yoloResult,
        inbodyData:   ocrResult,
      })
    })
    const json = await res.json()
    if (json.error) throw new Error(json.error)

    S.data = json.data
    renderRoutine(json.data)
    renderNutrition(json.data)
    setupTracker(json.data)

    // 프로필 배지
    const age    = document.getElementById('iAge').value
    const gender = document.getElementById('iGender').value === 'male' ? '남' : '여'
    document.getElementById('profileBadge').textContent = age+'세 '+gender
    document.getElementById('profileBadge').classList.remove('hidden')

    goSec('routine')

  } catch(e) {
    alert('오류: ' + e.message)
  } finally {
    btn.disabled = false
    btn.innerHTML = '<i class="fas fa-magic mr-2"></i> 분석 시작'
    document.getElementById('pipePanel').classList.add('hidden')
  }
}

// ═══════════════════════════════════════
// ① YOLOv8-pose ONNX 체형 분석
//    - Hugging Face에서 yolov8n-pose.onnx 로드
//    - 키포인트 17개에서 어깨/허리/힙 비율 계산
//    - 좌우 불균형 감지
//    - 체형 타입 분류
// ═══════════════════════════════════════
const YOLO_MODEL_URL = 'https://huggingface.co/aisak-ai/yolov8n-pose-onnx/resolve/main/yolov8n-pose.onnx'
let yoloSession = null   // 캐시

// COCO keypoint 인덱스
const KP = {
  LEFT_SHOULDER:5, RIGHT_SHOULDER:6,
  LEFT_HIP:11,     RIGHT_HIP:12,
  LEFT_KNEE:13,    RIGHT_KNEE:14,
  LEFT_ANKLE:15,   RIGHT_ANKLE:16,
  NOSE:0, LEFT_EAR:3, RIGHT_EAR:4,
}

async function loadYOLO() {
  if (yoloSession) return yoloSession
  try {
    ort.env.wasm.wasmPaths = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.18.0/dist/'
    yoloSession = await ort.InferenceSession.create(YOLO_MODEL_URL, {
      executionProviders: ['wasm'],
    })
    return yoloSession
  } catch(e) {
    console.warn('YOLO 모델 로드 실패, 폴백 사용:', e.message)
    return null
  }
}

async function analyzeBodyWithYOLO(imageFile) {
  try {
    // 이미지 → canvas 로 리사이즈 (640×640)
    const img     = await fileToImage(imageFile)
    const canvas  = document.createElement('canvas')
    canvas.width  = 640; canvas.height = 640
    const ctx     = canvas.getContext('2d')

    // letterbox (비율 유지 패딩)
    const scale  = Math.min(640/img.width, 640/img.height)
    const dw     = (640 - img.width  * scale) / 2
    const dh     = (640 - img.height * scale) / 2
    ctx.fillStyle = '#808080'
    ctx.fillRect(0,0,640,640)
    ctx.drawImage(img, dw, dh, img.width*scale, img.height*scale)

    // Float32 텐서 (1,3,640,640) NCHW, 0~1 정규화
    const imgData = ctx.getImageData(0,0,640,640).data
    const tensor  = new Float32Array(3*640*640)
    for (let i=0; i<640*640; i++) {
      tensor[i]           = imgData[i*4]   / 255   // R
      tensor[i+640*640]   = imgData[i*4+1] / 255   // G
      tensor[i+2*640*640] = imgData[i*4+2] / 255   // B
    }

    const session = await loadYOLO()
    if (!session) return fallbackBodyAnalysis()

    const inputName = session.inputNames[0]
    const input = new ort.Tensor('float32', tensor, [1,3,640,640])
    const feeds = { [inputName]: input }
    const out   = await session.run(feeds)

    // 출력: [1, 56, 8400]  → 4(bbox)+1(conf)+51(17kp×3)
    const raw    = out[session.outputNames[0]]
    const kps    = extractBestPoseKeypoints(raw, dw, dh, scale, img.width, img.height)

    if (!kps) return fallbackBodyAnalysis()
    return computeBodyMetrics(kps)

  } catch(e) {
    console.warn('YOLO 추론 실패, 폴백:', e.message)
    return fallbackBodyAnalysis()
  }
}

// 가장 신뢰도 높은 사람의 키포인트 추출
function extractBestPoseKeypoints(output, dw, dh, scale, origW, origH) {
  // output.dims: [1, 56, 8400]
  const data  = output.data
  const cols  = output.dims[2]  // 8400
  const rows  = output.dims[1]  // 56

  let bestConf = 0.25, bestKps = null

  for (let c=0; c<cols; c++) {
    const conf = data[4*cols + c]   // objectness score
    if (conf < bestConf) continue

    // 키포인트 17개 (각 3값: x, y, visible)
    const kps = []
    for (let k=0; k<17; k++) {
      const baseIdx = (5 + k*3) * cols + c
      const x  = (data[baseIdx]   - dw) / scale
      const y  = (data[baseIdx+1] - dh) / scale
      const v  =  data[baseIdx+2]
      kps.push({ x: x/origW, y: y/origH, v })  // 0~1 정규화
    }
    bestConf = conf
    bestKps  = kps
  }
  return bestKps
}

// 키포인트 → 체형 메트릭 계산
function computeBodyMetrics(kps) {
  const K = KP
  const lsh = kps[K.LEFT_SHOULDER],  rsh = kps[K.RIGHT_SHOULDER]
  const lh  = kps[K.LEFT_HIP],       rh  = kps[K.RIGHT_HIP]
  const lkn = kps[K.LEFT_KNEE],      rkn = kps[K.RIGHT_KNEE]

  const shoulderW = dist(lsh, rsh)
  const hipW      = dist(lh,  rh)
  const shoulderCx = (lsh.x + rsh.x) / 2
  const hipCx      = (lh.x  + rh.x)  / 2

  // 허리 추정: 어깨중심~힙중심의 60% 지점
  const waistW = shoulderW * 0.62 + hipW * 0.38

  const shr = shoulderW / (hipW || 0.01)        // 어깨:힙
  const whr = waistW    / (hipW || 0.01)         // 허리:힙

  // 좌우 불균형 (x 비대칭 — 0~100%)
  const shoulderImb = Math.abs(lsh.x - (1 - rsh.x)) * 100
  const hipImb      = Math.abs(lh.x  - (1 - rh.x))  * 100

  // 기울기 (도)
  const shoulderTilt = Math.atan2(rsh.y - lsh.y, rsh.x - lsh.x) * 180 / Math.PI
  const hipTilt      = Math.atan2(rh.y  - lh.y,  rh.x  - lh.x)  * 180 / Math.PI

  // 체형 분류
  let bodyType = ''
  if (shr >= 1.35)            bodyType = '역삼각형 (V-shape)'
  else if (shr >= 1.15)       bodyType = '직사각형 (Athletic)'
  else if (shr < 0.9)         bodyType = '삼각형 (Pear-shape)'
  else if (whr > 0.85)        bodyType = '원형 (Round)'
  else                         bodyType = '모래시계형 (Hourglass)'

  // 불균형 설명
  const details = []
  if (shoulderImb > 3)  details.push('어깨 ' + (lsh.y < rsh.y ? '우' : '좌') + '측 높음 (' + shoulderImb.toFixed(1) + '%)')
  if (hipImb > 3)       details.push('골반 ' + (lh.y < rh.y ? '우' : '좌') + '측 높음 (' + hipImb.toFixed(1) + '%)')
  if (!details.length)  details.push('좌우 균형 양호')

  return {
    bodyType,
    shoulderHipRatio: parseFloat(shr.toFixed(3)),
    waistHipRatio:    parseFloat(whr.toFixed(3)),
    shoulderImbalance: parseFloat(shoulderImb.toFixed(2)),
    hipImbalance:      parseFloat(hipImb.toFixed(2)),
    shoulderTilt:      parseFloat(shoulderTilt.toFixed(1)),
    hipTilt:           parseFloat(hipTilt.toFixed(1)),
    imbalanceDetails: details.join(', '),
    raw: JSON.stringify({ shr, whr, shoulderImb, hipImb })
  }
}

function dist(a, b) {
  return Math.sqrt((a.x-b.x)**2 + (a.y-b.y)**2)
}

// YOLO 실패 시 폴백 (기본값 반환)
function fallbackBodyAnalysis() {
  return {
    bodyType: '분석 불가 (모델 로드 실패)',
    shoulderHipRatio: 0, waistHipRatio: 0,
    shoulderImbalance: 0, hipImbalance: 0,
    shoulderTilt: 0, hipTilt: 0,
    imbalanceDetails: '사진 재업로드 권장',
    raw: 'fallback'
  }
}

// File → HTMLImageElement
function fileToImage(file) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload  = () => { URL.revokeObjectURL(url); res(img) }
    img.onerror = rej
    img.src = url
  })
}

// ═══════════════════════════════════════
// ② Tesseract.js OCR — 인바디 수치 파싱
// ═══════════════════════════════════════
async function extractInbodyOCR(imageFile) {
  try {
    const worker = await Tesseract.createWorker(['kor','eng'])
    const url    = URL.createObjectURL(imageFile)
    const { data: { text } } = await worker.recognize(url)
    await worker.terminate()
    URL.revokeObjectURL(url)

    return parseInbodyText(text)
  } catch(e) {
    console.warn('OCR 실패:', e.message)
    return { raw: 'OCR 실패: ' + e.message }
  }
}

function parseInbodyText(text) {
  const find = (patterns) => {
    for (const p of patterns) {
      const m = text.match(p)
      if (m) return m[1]?.trim()
    }
    return undefined
  }

  return {
    weight:      find([/체중[^0-9]*([0-9]+\.?[0-9]*)\s*kg/i, /Weight[^0-9]*([0-9]+\.?[0-9]*)/i]),
    bodyFat:     find([/체지방률?[^0-9]*([0-9]+\.?[0-9]*)\s*%/i, /PBF[^0-9]*([0-9]+\.?[0-9]*)/i, /Body Fat[^0-9]*([0-9]+\.?[0-9]*)/i]),
    muscleMass:  find([/골격근량[^0-9]*([0-9]+\.?[0-9]*)\s*kg/i, /SMM[^0-9]*([0-9]+\.?[0-9]*)/i, /Skeletal Muscle[^0-9]*([0-9]+\.?[0-9]*)/i]),
    bmi:         find([/BMI[^0-9]*([0-9]+\.?[0-9]*)/i, /체질량지수[^0-9]*([0-9]+\.?[0-9]*)/i]),
    visceralFat: find([/내장지방[^0-9]*([0-9]+\.?[0-9]*)/i, /Visceral Fat[^0-9]*([0-9]+\.?[0-9]*)/i]),
    bmr:         find([/기초대사량[^0-9]*([0-9]+\.?[0-9]*)/i, /BMR[^0-9]*([0-9]+\.?[0-9]*)/i]),
    raw: text.slice(0, 500)
  }
}

// ═══════════════════════════════════════
// 루틴 렌더링
// ═══════════════════════════════════════
function renderRoutine(data) {
  document.getElementById('bodyAnalysisTxt').textContent  = data.bodyAnalysis  || ''
  document.getElementById('inbodyAnalysisTxt').textContent = data.inbodyAnalysis || ''

  // YOLO 결과 카드
  if (S.yolo && S.yolo.bodyType && S.yolo.raw !== 'fallback') {
    const y = S.yolo
    document.getElementById('yoloResultCard').classList.remove('hidden')
    document.getElementById('yoloStats').innerHTML = [
      stat('체형', y.bodyType.split('(')[0].trim(), '👤'),
      stat('어깨:힙', y.shoulderHipRatio.toFixed(2), '📐'),
      stat('허리:힙', y.waistHipRatio.toFixed(2),    '📏'),
    ].join('')

    const ims = document.getElementById('imbalanceSection')
    ims.innerHTML =
      '<p class="text-xs text-slate-500 mb-2">좌우 불균형</p>' +
      gauge('어깨 불균형', y.shoulderImbalance, 10) +
      gauge('골반 불균형', y.hipImbalance,      10) +
      '<p class="text-xs text-slate-400 mt-2"><i class="fas fa-info-circle text-indigo-400 mr-1"></i>' +
      y.imbalanceDetails + '</p>'
  }

  // 점진적 계획
  const prog = data.progressionPlan || {}
  document.getElementById('progContent').innerHTML = [
    {l:'1-2주차', t:prog.week1_2, c:'text-blue-400'},
    {l:'3-4주차', t:prog.week3_4, c:'text-indigo-400'},
    {l:'5-8주차', t:prog.week5_8, c:'text-purple-400'},
  ].filter(p=>p.t).map(p=>
    '<div class="flex gap-2 p-2 card2 rounded-lg">' +
    '<span class="'+p.c+' font-bold text-xs min-w-[52px]">'+p.l+'</span>' +
    '<span class="text-slate-300 text-xs">'+p.t+'</span></div>'
  ).join('')

  const goalLabel = {muscle:'근비대·근력',fat:'체지방 감소',cardio:'유산소',maintain:'유지'}
  document.getElementById('routineSub').textContent = (goalLabel[S.goal]||'')+' 맞춤 7일 플랜'

  // 요일 탭
  const tabs = document.getElementById('dayTabs'); tabs.innerHTML=''
  ;(data.weeklyRoutine||[]).forEach((d,i)=>{
    const btn=document.createElement('button')
    btn.className='tab whitespace-nowrap flex-shrink-0 text-xs '+(i===0?'on':'')
    btn.innerHTML=(d.type==='rest'?'😴':d.type==='cardio'?'🏃':'💪')+' '+d.day
    btn.onclick=()=>switchDay(i)
    tabs.appendChild(btn)
  })
  switchDay(0)
}

function stat(label, val, icon) {
  return '<div class="result-badge flex-col text-center"><span class="text-lg mb-1">'+icon+'</span>' +
         '<span class="text-xs text-slate-400">'+label+'</span>' +
         '<span class="font-bold text-sm text-white">'+val+'</span></div>'
}

function gauge(label, val, max) {
  const pct = Math.min(val/max*100, 100)
  const color = val < 3 ? '#10b981' : val < 6 ? '#f59e0b' : '#ef4444'
  return '<div class="mb-2"><div class="flex justify-between text-xs mb-1">' +
    '<span class="text-slate-400">'+label+'</span>' +
    '<span style="color:'+color+'" class="font-bold">'+val.toFixed(1)+'%</span></div>' +
    '<div class="gauge-track"><div class="gauge-fill" style="width:'+pct+'%;background:'+color+'"></div></div></div>'
}

function switchDay(idx) {
  S.dayIdx = idx
  const routine = S.data?.weeklyRoutine||[]
  const day = routine[idx]
  document.querySelectorAll('#dayTabs .tab').forEach((b,i)=>b.classList.toggle('on',i===idx))
  if (!day) return

  const list = document.getElementById('exList')
  if (day.type==='rest') {
    list.innerHTML='<div class="card p-8 text-center"><div class="text-5xl mb-3">😴</div>' +
      '<p class="text-xl font-bold mb-2">휴식일</p>' +
      '<p class="text-slate-400 text-sm">근육 회복과 성장은 휴식 중에 이루어집니다.</p></div>'
    return
  }

  const chipHtml = day.type==='cardio'
    ? '<span class="chip chip-c">유산소</span>'
    : '<span class="chip chip-s">근력 운동</span>'

  let html = '<div class="flex items-center justify-between mb-3">' +
    '<span class="font-bold">'+day.focus+'</span>' +
    '<div class="flex gap-2 items-center">'+chipHtml+
    '<span class="text-xs text-slate-400"><i class="fas fa-clock mr-1"></i>'+(day.totalMinutes||45)+'분</span>' +
    '</div></div>'

  ;(day.exercises||[]).forEach((ex,i)=>{
    html += '<div class="card p-4 mb-2" id="ec_'+idx+'_'+i+'">' +
      '<div class="flex items-start justify-between">' +
        '<div class="flex items-center gap-2">' +
          '<div class="w-8 h-8 g rounded-lg flex items-center justify-center text-xs font-bold text-white">'+(i+1)+'</div>' +
          '<div><p class="font-semibold text-sm">'+ex.name+'</p>' +
          '<p class="text-xs text-slate-400">'+ex.sets+'세트 × '+ex.reps+'회' +
          (ex.restSeconds?' · 휴식 '+ex.restSeconds+'s':'')+' </p></div>' +
        '</div>' +
        '<button class="text-indigo-400 text-xs" onclick="toggleDetail(this,'+idx+','+i+')">' +
          '<i class="fas fa-chevron-down"></i></button>' +
      '</div>' +
      '<div class="ex-det hidden mt-3 pt-3 border-t border-white/10 space-y-2">' +
        detail('person-running','indigo','자세 설명',ex.description) +
        detail('cogs','amber','수행 원리',ex.principle) +
        detail('exclamation-triangle','red','주의사항',ex.tips) +
      '</div>' +
      '<button class="btn w-full py-2 text-sm mt-3" onclick="startTrack('+idx+','+i+')">' +
        '<i class="fas fa-play mr-1"></i> 트래킹 시작</button>' +
    '</div>'
  })

  list.innerHTML = html
}

function detail(icon, color, label, text) {
  if (!text) return ''
  return '<div class="p-2 card2 rounded-lg">' +
    '<p class="text-xs text-'+color+'-400 mb-1"><i class="fas fa-'+icon+' mr-1"></i>'+label+'</p>' +
    '<p class="text-xs text-slate-300">'+text+'</p></div>'
}

function toggleDetail(btn, di, ei) {
  const card = document.getElementById('ec_'+di+'_'+ei)
  const det  = card.querySelector('.ex-det')
  const icon = btn.querySelector('i')
  det.classList.toggle('hidden')
  icon.className = det.classList.contains('hidden') ? 'fas fa-chevron-down' : 'fas fa-chevron-up'
}

// ═══════════════════════════════════════
// 트래커
// ═══════════════════════════════════════
function setupTracker(data) {
  const today  = new Date().getDay()   // 0=일, 1=월, ...
  const dayIdx = today === 0 ? 6 : today - 1
  const routine = data.weeklyRoutine || []
  const day = routine[Math.min(dayIdx, routine.length-1)]

  if (!day || day.type==='rest') {
    document.getElementById('trackerBody').innerHTML =
      '<div class="card p-8 text-center"><div class="text-4xl mb-3">😴</div>' +
      '<p class="font-bold text-lg mb-1">오늘은 휴식일!</p>' +
      '<p class="text-slate-400 text-sm">충분한 휴식이 근성장의 핵심입니다.</p></div>'
    return
  }

  S.dayExes = day.exercises || []
  renderTrackerDay(day)
}

function startTrack(dayIdx, exIdx) {
  const routine = S.data?.weeklyRoutine || []
  const day = routine[dayIdx]
  if (!day) return
  S.dayExes = day.exercises || []
  renderTrackerDay(day)
  goSec('tracker')
}

function renderTrackerDay(day) {
  document.getElementById('trackerChip').textContent = day.type==='cardio'?'유산소':'근력 운동'
  document.getElementById('trackerChip').className = 'chip '+(day.type==='cardio'?'chip-c':'chip-s')

  let html = '<p class="text-slate-400 text-sm mb-4"><i class="fas fa-calendar-day text-indigo-400 mr-1"></i>' +
    '오늘: <strong class="text-white">'+day.focus+'</strong></p>'

  S.dayExes.forEach((ex,ei) => {
    const sets = ex.sets || 3
    let dots = ''
    for (let s=0; s<sets; s++) {
      dots += '<div class="dot" id="dot_'+ei+'_'+s+'" onclick="toggleDot('+ei+','+s+','+sets+')">'+(s+1)+'</div>'
    }
    html += '<div class="card p-4 mb-3">' +
      '<div class="flex items-start justify-between mb-2">' +
        '<div class="flex gap-2 items-center">' +
          '<div class="w-9 h-9 g rounded-xl flex items-center justify-center text-sm font-bold text-white">'+(ei+1)+'</div>' +
          '<div><p class="font-semibold text-sm">'+ex.name+'</p>' +
          '<p class="text-xs text-slate-400">'+sets+'세트 × '+ex.reps+'회</p></div>' +
        '</div>' +
        '<span id="st_'+ei+'" class="text-xs text-slate-500">0/'+sets+'</span>' +
      '</div>' +
      '<div class="flex gap-2 mb-3">'+dots+'</div>' +
      '<button class="w-full py-2 text-sm rounded-lg border border-indigo-500/40 text-indigo-400 hover:bg-indigo-500/10 transition" ' +
        'onclick="doSetTimer('+ei+')">' +
        '<i class="fas fa-play-circle mr-1"></i> 세트 시작 + 휴식 타이머' +
      '</button>' +
    '</div>'
  })

  html += '<button class="btn w-full py-4 text-base mt-2" onclick="finishWorkout()">' +
    '<i class="fas fa-flag-checkered mr-2"></i> 운동 완료</button>'

  document.getElementById('trackerBody').innerHTML = html
  S.startTime = Date.now()
}

function toggleDot(ei, si, total) {
  const el = document.getElementById('dot_'+ei+'_'+si)
  el.classList.toggle('done')
  let done = 0
  for (let s=0;s<total;s++) if(document.getElementById('dot_'+ei+'_'+s)?.classList.contains('done')) done++
  const st = document.getElementById('st_'+ei)
  if (st) { st.textContent=done+'/'+total; st.className='text-xs '+(done===total?'text-green-400 font-bold':'text-slate-500') }
}

function doSetTimer(ei) {
  const ex   = S.dayExes[ei]
  const sets = ex?.sets || 3
  let cur = 0
  for (let s=0;s<sets;s++) {
    if (!document.getElementById('dot_'+ei+'_'+s)?.classList.contains('done')) { cur=s; break }
    cur = s+1
  }
  if (cur >= sets) { alert('모든 세트 완료! 💪'); return }
  if (confirm(ex.name+'\\n'+(cur+1)+'번째 세트: '+ex.reps+'회 완료했나요?')) {
    toggleDot(ei, cur, sets)
    const nextEx = S.dayExes[ei+1]
    const nextLabel = cur+1>=sets
      ? (nextEx ? nextEx.name : '모든 세트 완료!')
      : ex.name+' '+(cur+2)+'세트'
    document.getElementById('nextTxt').textContent = '다음: '+nextLabel
    startRest(ex.restSeconds || 60)
  }
}

// ═══════════════════════════════════════
// 휴식 타이머
// ═══════════════════════════════════════
function startRest(sec) {
  clearInterval(REST_TIMER.iv)
  REST_TIMER.rem = sec; REST_TIMER.tot = sec
  document.getElementById('restOv').classList.remove('hidden')
  updateRing()
  REST_TIMER.iv = setInterval(() => {
    REST_TIMER.rem--
    updateRing()
    if (REST_TIMER.rem <= 0) {
      clearInterval(REST_TIMER.iv)
      document.getElementById('restOv').classList.add('hidden')
      if (navigator.vibrate) navigator.vibrate([200,100,200])
    }
  }, 1000)
}

function updateRing() {
  document.getElementById('timerNum').textContent = REST_TIMER.rem
  const p = REST_TIMER.rem / REST_TIMER.tot
  document.getElementById('ringCircle').style.strokeDashoffset = 439.8 * (1-p)
}

function skipRest() { clearInterval(REST_TIMER.iv); document.getElementById('restOv').classList.add('hidden') }
function addRest(s) { REST_TIMER.rem += s; REST_TIMER.tot += s; updateRing() }

// ═══════════════════════════════════════
// 운동 완료
// ═══════════════════════════════════════
function finishWorkout() {
  let total=0, done=0
  S.dayExes.forEach((ex,ei) => {
    const s=ex.sets||3; total+=s
    for(let i=0;i<s;i++) if(document.getElementById('dot_'+ei+'_'+i)?.classList.contains('done')) done++
  })
  const min = S.startTime ? Math.round((Date.now()-S.startTime)/60000) : 0
  document.getElementById('doneEx').textContent   = S.dayExes.length
  document.getElementById('doneSets').textContent = done+'/'+total
  document.getElementById('doneMin').textContent  = min||'~45'
  document.getElementById('doneMsg').textContent  = done+'/'+total+' 세트 완료! 수고하셨습니다 💪'
  document.getElementById('doneOv').classList.remove('hidden')
}

function closeDone() { document.getElementById('doneOv').classList.add('hidden'); goSec('input') }

// ═══════════════════════════════════════
// 식단·회복 렌더링
// ═══════════════════════════════════════
function renderNutrition(data) { renderMeal(data.mealPlan||{}); renderRecovery(data.recoveryPlan||{}) }

function renderMeal(m) {
  const cal=m.dailyCalories||2000, p=m.protein||150, c=m.carbs||200, f=m.fat||60
  const tot=(p*4)+(c*4)+(f*9)
  const pp=Math.round(p*4/tot*100), cp=Math.round(c*4/tot*100), fp=Math.round(f*9/tot*100)

  document.getElementById('tabMeal').innerHTML =
    '<div class="card p-4 mb-3">' +
      '<div class="flex items-center justify-between mb-4">' +
        '<div><p class="text-slate-400 text-xs mb-0.5">일일 권장 칼로리</p>' +
        '<p class="text-4xl font-bold text-amber-400">'+cal.toLocaleString()+'<span class="text-base font-normal text-slate-400 ml-1">kcal</span></p></div>' +
        '<div class="w-12 h-12 bg-amber-500/20 rounded-2xl flex items-center justify-center"><i class="fas fa-fire text-amber-400 text-xl"></i></div>' +
      '</div>' +
      macroRow('단백질','blue',p+'g',pp) +
      macroRow('탄수화물','green',c+'g',cp) +
      macroRow('지방','amber',f+'g',fp) +
    '</div>' +
    '<div class="card p-4 mb-3">' +
      '<p class="font-semibold text-sm mb-3"><i class="fas fa-utensils text-amber-400 mr-2"></i>식사 계획</p>' +
      mealRow('🌅','아침',m.breakfast) +
      mealRow('☀️','점심',m.lunch) +
      mealRow('🌙','저녁',m.dinner) +
      mealRow('🍎','간식',m.snack) +
    '</div>' +
    (m.notes?'<div class="card p-3"><p class="text-sm text-slate-300"><i class="fas fa-lightbulb text-amber-400 mr-1"></i>'+m.notes+'</p></div>':'')
}

function macroRow(label, color, val, pct) {
  return '<div class="mb-2"><div class="flex justify-between text-xs mb-1">' +
    '<span class="text-'+color+'-400 font-semibold">'+label+' '+val+'</span>' +
    '<span class="text-slate-400">'+pct+'%</span></div>' +
    '<div class="mbar"><div style="width:'+pct+'%;height:100%;background:var(--'+colorMap(color)+');border-radius:4px"></div></div></div>'
}
function colorMap(c){ return {blue:'#3b82f6',green:'#10b981',amber:'#f59e0b'}[c]||'#6366f1' }

function mealRow(em, label, txt) {
  if (!txt) return ''
  return '<div class="flex gap-3 p-3 card2 rounded-xl mb-2"><span class="text-xl">'+em+'</span>' +
    '<div><p class="text-xs text-slate-400 font-semibold mb-0.5">'+label+'</p>' +
    '<p class="text-sm text-slate-300">'+txt+'</p></div></div>'
}

function renderRecovery(r) {
  const sh = r.sleepHours || 7
  document.getElementById('tabSleep').innerHTML =
    '<div class="card p-4 mb-3">' +
      '<div class="flex items-center justify-between mb-3">' +
        '<div><p class="text-xs text-slate-400 mb-0.5">권장 수면</p>' +
        '<p class="text-4xl font-bold text-indigo-400">'+sh+'<span class="text-base font-normal text-slate-400 ml-1">시간</span></p></div>' +
        '<div class="w-12 h-12 bg-indigo-500/20 rounded-2xl flex items-center justify-center"><i class="fas fa-moon text-indigo-400 text-xl"></i></div>' +
      '</div>' +
      (r.sleepTips?'<p class="text-sm text-slate-300 card2 p-3 rounded-xl">'+r.sleepTips+'</p>':'') +
    '</div>' +
    (r.restDays?'<div class="card p-4 mb-3"><p class="font-semibold text-sm mb-2"><i class="fas fa-calendar-times text-green-400 mr-1"></i>휴식일 가이드</p><p class="text-sm text-slate-300">'+r.restDays+'</p></div>':'') +
    (r.recoveryTips?'<div class="card p-4 mb-3"><p class="font-semibold text-sm mb-2"><i class="fas fa-heartbeat text-red-400 mr-1"></i>회복 팁</p><p class="text-sm text-slate-300">'+r.recoveryTips+'</p></div>':'') +
    '<div class="card p-4"><p class="font-semibold text-sm mb-3"><i class="fas fa-tasks text-cyan-400 mr-1"></i>회복 체크리스트</p>' +
    ['충분한 수분 보충 (2-3L/일)','운동 후 30분 내 단백질 섭취','폼롤러 근막 이완','냉온탕 교대 샤워','스트레칭 10-15분']
      .map(t=>'<div class="flex items-center gap-3 p-2 hover:bg-white/5 rounded-lg cursor-pointer" onclick="toggleCheck(this)"><div class="w-5 h-5 rounded border border-white/30 flex items-center justify-center ck-box"><i class="fas fa-check text-xs hidden"></i></div><p class="text-sm text-slate-300">'+t+'</p></div>').join('') +
    '</div>'
}

function toggleCheck(el) {
  const box = el.querySelector('.ck-box')
  const icon = box.querySelector('i')
  const on = box.classList.toggle('bg-green-500')
  box.classList.toggle('border-green-500', on)
  icon.classList.toggle('hidden', !on)
}

function switchNTab(tab) {
  document.getElementById('tabMeal').classList.toggle('hidden', tab!=='meal')
  document.getElementById('tabSleep').classList.toggle('hidden', tab!=='sleep')
  document.getElementById('tabMealBtn').classList.toggle('on', tab==='meal')
  document.getElementById('tabSleepBtn').classList.toggle('on', tab==='sleep')
}
</script>
</body>
</html>`
