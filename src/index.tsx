import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { serveStatic } from 'hono/cloudflare-workers'

type Bindings = {
  OPENAI_API_KEY: string
  OPENAI_BASE_URL: string
}

const app = new Hono<{ Bindings: Bindings }>()

app.use('/api/*', cors())
app.use('/static/*', serveStatic({ root: './' }))

// AI 분석 API - 이미지 업로드 + 분석
app.post('/api/analyze', async (c) => {
  try {
    const formData = await c.req.formData()
    const bodyPhotoFile = formData.get('bodyPhoto') as File | null
    const inbodyFile = formData.get('inbodyResult') as File | null
    const goal = formData.get('goal') as string || 'muscle'
    const level = formData.get('level') as string || 'beginner'
    const age = formData.get('age') as string || '30'
    const gender = formData.get('gender') as string || 'male'

    const apiKey = c.env?.OPENAI_API_KEY || ''
    const baseURL = c.env?.OPENAI_BASE_URL || 'https://api.openai.com/v1'

    // 이미지들을 base64로 변환
    const imageContents: { type: string; image_url: { url: string } }[] = []

    if (bodyPhotoFile && bodyPhotoFile.size > 0) {
      const arrayBuffer = await bodyPhotoFile.arrayBuffer()
      const base64 = btoa(String.fromCharCode(...new Uint8Array(arrayBuffer)))
      const mimeType = bodyPhotoFile.type || 'image/jpeg'
      imageContents.push({
        type: 'image_url',
        image_url: { url: `data:${mimeType};base64,${base64}` }
      })
    }

    if (inbodyFile && inbodyFile.size > 0) {
      const arrayBuffer = await inbodyFile.arrayBuffer()
      const base64 = btoa(String.fromCharCode(...new Uint8Array(arrayBuffer)))
      const mimeType = inbodyFile.type || 'image/jpeg'
      imageContents.push({
        type: 'image_url',
        image_url: { url: `data:${mimeType};base64,${base64}` }
      })
    }

    const goalText = {
      muscle: '근비대 및 근력 강화',
      fat: '체지방 감소 및 다이어트',
      cardio: '심폐지구력 향상 (유산소 중심)',
      maintain: '체형 유지 및 컨디셔닝',
      rehabilitation: '재활 및 기능 회복'
    }[goal] || '체형 개선'

    const levelText = {
      beginner: '초보자 (운동 경험 6개월 미만)',
      intermediate: '중급자 (운동 경험 6개월~2년)',
      advanced: '고급자 (운동 경험 2년 이상)'
    }[level] || '초보자'

    const messages: { role: string; content: unknown }[] = [
      {
        role: 'system',
        content: `당신은 전문 퍼스널 트레이너이자 스포츠 영양사입니다. 사용자의 체형 사진과 인바디 결과를 분석하여 맞춤형 운동 루틴과 식단을 제공합니다. 
반드시 아래 JSON 형식으로만 응답하세요. 다른 텍스트는 포함하지 마세요.
{
  "bodyAnalysis": "체형 분석 결과 (200자 내외)",
  "inbodyAnalysis": "인바디 수치 분석 (200자 내외, 이미지 없으면 일반적 분석)",
  "weeklyRoutine": [
    {
      "day": "월요일",
      "focus": "운동 부위/종류",
      "type": "strength|cardio|rest",
      "exercises": [
        {
          "name": "운동명",
          "sets": 3,
          "reps": "12",
          "restSeconds": 90,
          "description": "자세 설명 (간략히)",
          "principle": "수행 원리",
          "tips": "주의사항"
        }
      ],
      "totalMinutes": 45
    }
  ],
  "progressionPlan": {
    "week1_2": "1-2주차 계획",
    "week3_4": "3-4주차 계획",
    "week5_8": "5-8주차 계획"
  },
  "mealPlan": {
    "dailyCalories": 2200,
    "protein": 150,
    "carbs": 220,
    "fat": 60,
    "breakfast": "아침 식단 예시",
    "lunch": "점심 식단 예시",
    "dinner": "저녁 식단 예시",
    "snack": "간식 예시",
    "notes": "식단 주의사항"
  },
  "recoveryPlan": {
    "sleepHours": 7,
    "sleepTips": "수면 팁",
    "restDays": "권장 휴식일",
    "recoveryTips": "회복 팁"
  }
}`
      },
      {
        role: 'user',
        content: imageContents.length > 0
          ? [
              {
                type: 'text',
                text: `사용자 정보:
- 나이: ${age}세
- 성별: ${gender === 'male' ? '남성' : '여성'}
- 운동 목표: ${goalText}
- 운동 레벨: ${levelText}

첨부된 이미지(체형 사진 및/또는 인바디 결과지)를 분석하여 맞춤형 7일 주간 운동 루틴, 식단 계획, 회복 계획을 JSON 형식으로 제공해주세요.`
              },
              ...imageContents
            ]
          : `사용자 정보:
- 나이: ${age}세
- 성별: ${gender === 'male' ? '남성' : '여성'}
- 운동 목표: ${goalText}
- 운동 레벨: ${levelText}

이미지 없이 입력된 정보만으로 맞춤형 7일 주간 운동 루틴, 식단 계획, 회복 계획을 JSON 형식으로 제공해주세요.`
      }
    ]

    const response = await fetch(`${baseURL}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: 'gpt-5-mini',
        messages,
        max_tokens: 4000,
        temperature: 0.7
      })
    })

    if (!response.ok) {
      const errText = await response.text()
      return c.json({ error: `AI API 오류: ${response.status} - ${errText}` }, 500)
    }

    const data = await response.json() as { choices: { message: { content: string } }[] }
    const content = data.choices[0]?.message?.content || ''

    // JSON 파싱
    try {
      const jsonMatch = content.match(/\{[\s\S]*\}/)
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0])
        return c.json({ success: true, data: parsed })
      }
      throw new Error('JSON not found')
    } catch {
      return c.json({ error: '응답 파싱 오류', rawContent: content }, 500)
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return c.json({ error: msg }, 500)
  }
})

// 운동 팁 API
app.post('/api/exercise-tip', async (c) => {
  try {
    const { exerciseName, sets, reps } = await c.req.json()
    const apiKey = c.env?.OPENAI_API_KEY || ''
    const baseURL = c.env?.OPENAI_BASE_URL || 'https://api.openai.com/v1'

    const response = await fetch(`${baseURL}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: 'gpt-5-nano',
        messages: [
          {
            role: 'system',
            content: '운동 자세 전문가입니다. 간결하게 핵심 팁만 제공하세요. 100자 이내.'
          },
          {
            role: 'user',
            content: `${exerciseName} ${sets}세트 ${reps}회 수행 시 핵심 자세 팁을 알려주세요.`
          }
        ],
        max_tokens: 200
      })
    })

    const data = await response.json() as { choices: { message: { content: string } }[] }
    return c.json({ tip: data.choices[0]?.message?.content || '' })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return c.json({ error: msg }, 500)
  }
})

// 메인 페이지
app.get('/', (c) => {
  return c.html(getMainHTML())
})

export default app

function getMainHTML(): string {
  return `<!DOCTYPE html>
<html lang="ko">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
  <title>AI 퍼스널 트레이너 | FitAI Coach</title>
  <script src="https://cdn.tailwindcss.com"></script>
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@6.4.0/css/all.min.css">
  <style>
    :root {
      --primary: #6366f1;
      --primary-dark: #4f46e5;
      --accent: #f59e0b;
      --success: #10b981;
      --danger: #ef4444;
      --bg-dark: #0f172a;
      --bg-card: #1e293b;
      --bg-card2: #273549;
      --text-main: #f1f5f9;
      --text-sub: #94a3b8;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { 
      background: var(--bg-dark); 
      color: var(--text-main); 
      font-family: 'Segoe UI', -apple-system, sans-serif;
      min-height: 100vh;
      overflow-x: hidden;
    }
    .gradient-bg {
      background: linear-gradient(135deg, #6366f1 0%, #8b5cf6 50%, #06b6d4 100%);
    }
    .card {
      background: var(--bg-card);
      border: 1px solid rgba(255,255,255,0.08);
      border-radius: 16px;
    }
    .card2 { background: var(--bg-card2); border-radius: 12px; }
    .btn-primary {
      background: linear-gradient(135deg, #6366f1, #8b5cf6);
      color: white; border: none; border-radius: 12px;
      padding: 12px 24px; cursor: pointer; font-weight: 600;
      transition: all 0.2s; font-size: 15px;
    }
    .btn-primary:hover { transform: translateY(-1px); box-shadow: 0 8px 25px rgba(99,102,241,0.4); }
    .btn-primary:disabled { opacity: 0.5; cursor: not-allowed; transform: none; }
    .btn-secondary {
      background: rgba(255,255,255,0.1); color: white;
      border: 1px solid rgba(255,255,255,0.2); border-radius: 10px;
      padding: 10px 20px; cursor: pointer; transition: all 0.2s;
    }
    .btn-secondary:hover { background: rgba(255,255,255,0.15); }
    .upload-zone {
      border: 2px dashed rgba(99,102,241,0.5);
      border-radius: 16px; padding: 30px;
      text-align: center; cursor: pointer;
      transition: all 0.3s;
      background: rgba(99,102,241,0.05);
    }
    .upload-zone:hover, .upload-zone.drag-over {
      border-color: #6366f1;
      background: rgba(99,102,241,0.1);
    }
    .tab-btn {
      padding: 10px 20px; border-radius: 10px; cursor: pointer;
      font-weight: 500; transition: all 0.2s; border: none;
      color: var(--text-sub); background: transparent; font-size: 14px;
    }
    .tab-btn.active {
      background: rgba(99,102,241,0.3);
      color: white;
    }
    .exercise-card {
      background: var(--bg-card2);
      border: 1px solid rgba(255,255,255,0.06);
      border-radius: 14px; padding: 16px;
      transition: all 0.2s;
    }
    .exercise-card:hover { border-color: rgba(99,102,241,0.4); }
    .progress-ring { transition: stroke-dashoffset 0.5s ease; }
    .timer-circle {
      width: 180px; height: 180px;
      border-radius: 50%;
      background: conic-gradient(#6366f1 var(--progress), rgba(255,255,255,0.1) 0);
      display: flex; align-items: center; justify-content: center;
      transition: --progress 0.5s;
    }
    @keyframes pulse-ring {
      0% { transform: scale(1); opacity: 1; }
      100% { transform: scale(1.3); opacity: 0; }
    }
    .pulse { animation: pulse-ring 1s infinite; }
    @keyframes fadeIn {
      from { opacity: 0; transform: translateY(20px); }
      to { opacity: 1; transform: translateY(0); }
    }
    .fade-in { animation: fadeIn 0.4s ease; }
    @keyframes shimmer {
      0% { background-position: -200% 0; }
      100% { background-position: 200% 0; }
    }
    .loading-shimmer {
      background: linear-gradient(90deg, rgba(255,255,255,0.05) 25%, rgba(255,255,255,0.1) 50%, rgba(255,255,255,0.05) 75%);
      background-size: 200% 100%;
      animation: shimmer 1.5s infinite;
      border-radius: 8px;
    }
    .day-badge {
      display: inline-block; padding: 4px 12px; border-radius: 20px;
      font-size: 12px; font-weight: 700;
    }
    .badge-strength { background: rgba(99,102,241,0.3); color: #a5b4fc; }
    .badge-cardio { background: rgba(6,182,212,0.3); color: #67e8f9; }
    .badge-rest { background: rgba(16,185,129,0.3); color: #6ee7b7; }
    .set-indicator {
      width: 32px; height: 32px; border-radius: 50%;
      border: 2px solid rgba(255,255,255,0.2);
      display: flex; align-items: center; justify-content: center;
      font-size: 12px; font-weight: 700; cursor: pointer;
      transition: all 0.2s;
    }
    .set-indicator.done { 
      background: var(--success); border-color: var(--success);
      color: white;
    }
    .set-indicator.active {
      border-color: #6366f1; color: #6366f1;
      box-shadow: 0 0 0 4px rgba(99,102,241,0.2);
    }
    .goal-btn {
      padding: 12px 16px; border-radius: 12px; cursor: pointer;
      border: 2px solid rgba(255,255,255,0.1);
      background: rgba(255,255,255,0.05);
      transition: all 0.2s; text-align: center;
    }
    .goal-btn.selected {
      border-color: #6366f1;
      background: rgba(99,102,241,0.2);
    }
    .macro-bar {
      height: 8px; border-radius: 4px; overflow: hidden;
      background: rgba(255,255,255,0.1);
    }
    select, input[type=number], input[type=text] {
      background: rgba(255,255,255,0.07);
      border: 1px solid rgba(255,255,255,0.1);
      border-radius: 10px; color: white;
      padding: 10px 14px; font-size: 15px;
      width: 100%; outline: none;
      transition: border-color 0.2s;
    }
    select:focus, input:focus { border-color: #6366f1; }
    select option { background: #1e293b; }
    ::-webkit-scrollbar { width: 6px; }
    ::-webkit-scrollbar-track { background: transparent; }
    ::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.2); border-radius: 3px; }
    .section-hidden { display: none !important; }
    .nav-item {
      display: flex; flex-direction: column; align-items: center;
      padding: 8px 16px; cursor: pointer; color: var(--text-sub);
      transition: color 0.2s; font-size: 11px; gap: 4px;
      border-top: 2px solid transparent;
    }
    .nav-item.active { color: #6366f1; border-top-color: #6366f1; }
    .nav-item i { font-size: 20px; }
    .rest-timer-overlay {
      position: fixed; inset: 0; z-index: 1000;
      background: rgba(0,0,0,0.85); backdrop-filter: blur(8px);
      display: flex; align-items: center; justify-content: center;
    }
  </style>
</head>
<body>
  <!-- 헤더 -->
  <header class="gradient-bg px-4 py-4 flex items-center justify-between sticky top-0 z-50">
    <div class="flex items-center gap-3">
      <div class="w-9 h-9 bg-white/20 rounded-xl flex items-center justify-center">
        <i class="fas fa-dumbbell text-white text-lg"></i>
      </div>
      <div>
        <h1 class="font-bold text-white text-lg leading-tight">FitAI Coach</h1>
        <p class="text-white/70 text-xs">AI 퍼스널 트레이너</p>
      </div>
    </div>
    <div id="profileBadge" class="hidden bg-white/20 rounded-full px-3 py-1 text-xs text-white font-medium"></div>
  </header>

  <!-- 메인 컨텐츠 -->
  <main class="max-w-xl mx-auto pb-24">

    <!-- 섹션 1: 분석 입력 -->
    <section id="section-input" class="px-4 py-6 fade-in">
      <!-- 환영 배너 -->
      <div class="card p-5 mb-6">
        <div class="flex items-start gap-4">
          <div class="w-12 h-12 gradient-bg rounded-2xl flex items-center justify-center flex-shrink-0">
            <i class="fas fa-robot text-white text-xl"></i>
          </div>
          <div>
            <h2 class="font-bold text-lg mb-1">AI가 내 몸을 분석해드려요</h2>
            <p class="text-sm text-slate-400">체형 사진과 인바디 결과지를 업로드하면<br>맞춤형 운동 루틴과 식단을 제안해드립니다.</p>
          </div>
        </div>
      </div>

      <!-- 기본 정보 -->
      <div class="card p-5 mb-4">
        <h3 class="font-bold mb-4 flex items-center gap-2">
          <i class="fas fa-user-circle text-indigo-400"></i> 기본 정보
        </h3>
        <div class="grid grid-cols-2 gap-3 mb-4">
          <div>
            <label class="text-xs text-slate-400 mb-1 block">나이</label>
            <input type="number" id="inputAge" placeholder="30" min="15" max="80" value="30">
          </div>
          <div>
            <label class="text-xs text-slate-400 mb-1 block">성별</label>
            <select id="inputGender">
              <option value="male">남성</option>
              <option value="female">여성</option>
            </select>
          </div>
        </div>
        <div>
          <label class="text-xs text-slate-400 mb-1 block">운동 경험</label>
          <select id="inputLevel">
            <option value="beginner">초보자 (6개월 미만)</option>
            <option value="intermediate">중급자 (6개월~2년)</option>
            <option value="advanced">고급자 (2년 이상)</option>
          </select>
        </div>
      </div>

      <!-- 운동 목표 -->
      <div class="card p-5 mb-4">
        <h3 class="font-bold mb-4 flex items-center gap-2">
          <i class="fas fa-bullseye text-amber-400"></i> 운동 목표
        </h3>
        <div class="grid grid-cols-2 gap-2" id="goalGrid">
          <div class="goal-btn selected" data-goal="muscle" onclick="selectGoal(this, 'muscle')">
            <div class="text-2xl mb-1">💪</div>
            <div class="font-semibold text-sm">근비대·근력</div>
            <div class="text-xs text-slate-400 mt-0.5">점진적 과부하</div>
          </div>
          <div class="goal-btn" data-goal="fat" onclick="selectGoal(this, 'fat')">
            <div class="text-2xl mb-1">🔥</div>
            <div class="font-semibold text-sm">체지방 감소</div>
            <div class="text-xs text-slate-400 mt-0.5">칼로리 적자</div>
          </div>
          <div class="goal-btn" data-goal="cardio" onclick="selectGoal(this, 'cardio')">
            <div class="text-2xl mb-1">🏃</div>
            <div class="font-semibold text-sm">유산소 향상</div>
            <div class="text-xs text-slate-400 mt-0.5">심폐지구력</div>
          </div>
          <div class="goal-btn" data-goal="maintain" onclick="selectGoal(this, 'maintain')">
            <div class="text-2xl mb-1">⚡</div>
            <div class="font-semibold text-sm">체형 유지</div>
            <div class="text-xs text-slate-400 mt-0.5">컨디셔닝</div>
          </div>
        </div>
      </div>

      <!-- 이미지 업로드 -->
      <div class="card p-5 mb-4">
        <h3 class="font-bold mb-4 flex items-center gap-2">
          <i class="fas fa-camera text-blue-400"></i> 체형 분석 자료 <span class="text-xs text-slate-500 font-normal">(선택)</span>
        </h3>

        <div class="space-y-3">
          <!-- 체형 사진 업로드 -->
          <div>
            <label class="text-xs text-slate-400 mb-2 block">📷 체형 사진</label>
            <div class="upload-zone" id="bodyPhotoZone" onclick="document.getElementById('bodyPhotoInput').click()">
              <input type="file" id="bodyPhotoInput" accept="image/*" class="hidden" onchange="handleFileUpload(this, 'bodyPhoto')">
              <div id="bodyPhotoPreview" class="hidden">
                <img id="bodyPhotoImg" class="w-20 h-20 object-cover rounded-lg mx-auto mb-2">
                <p class="text-xs text-slate-400" id="bodyPhotoName"></p>
              </div>
              <div id="bodyPhotoPlaceholder">
                <i class="fas fa-user-circle text-3xl text-indigo-400 mb-2 block"></i>
                <p class="text-sm font-medium">전신 사진 업로드</p>
                <p class="text-xs text-slate-500 mt-1">JPG, PNG 지원</p>
              </div>
            </div>
          </div>

          <!-- 인바디 결과 업로드 -->
          <div>
            <label class="text-xs text-slate-400 mb-2 block">📊 인바디 결과지</label>
            <div class="upload-zone" id="inbodyZone" onclick="document.getElementById('inbodyInput').click()">
              <input type="file" id="inbodyInput" accept="image/*" class="hidden" onchange="handleFileUpload(this, 'inbody')">
              <div id="inbodyPreview" class="hidden">
                <img id="inbodyImg" class="w-20 h-20 object-cover rounded-lg mx-auto mb-2">
                <p class="text-xs text-slate-400" id="inbodyName"></p>
              </div>
              <div id="inbodyPlaceholder">
                <i class="fas fa-chart-bar text-3xl text-cyan-400 mb-2 block"></i>
                <p class="text-sm font-medium">인바디 결과지 업로드</p>
                <p class="text-xs text-slate-500 mt-1">JPG, PNG 지원</p>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- 분석 시작 버튼 -->
      <button class="btn-primary w-full py-4 text-lg" id="analyzeBtn" onclick="startAnalysis()">
        <i class="fas fa-magic mr-2"></i> AI 분석 시작
      </button>

      <!-- 로딩 상태 -->
      <div id="loadingSection" class="hidden mt-4">
        <div class="card p-6 text-center">
          <div class="flex justify-center mb-4">
            <div class="w-16 h-16 gradient-bg rounded-full flex items-center justify-center">
              <i class="fas fa-brain text-white text-2xl animate-spin" style="animation: spin 2s linear infinite"></i>
            </div>
          </div>
          <p class="font-bold text-lg mb-2">AI가 분석 중입니다...</p>
          <p class="text-sm text-slate-400 mb-4" id="loadingMsg">체형 데이터를 처리하고 있어요</p>
          <div class="space-y-2">
            <div class="loading-shimmer h-3 w-full"></div>
            <div class="loading-shimmer h-3 w-3/4 mx-auto"></div>
            <div class="loading-shimmer h-3 w-1/2 mx-auto"></div>
          </div>
        </div>
      </div>
    </section>

    <!-- 섹션 2: 운동 루틴 -->
    <section id="section-routine" class="section-hidden px-4 py-6 fade-in">
      <div class="flex items-center justify-between mb-5">
        <div>
          <h2 class="font-bold text-xl">주간 운동 루틴</h2>
          <p class="text-sm text-slate-400" id="routineSubtitle">AI 맞춤 7일 플랜</p>
        </div>
        <button class="btn-secondary text-sm py-2 px-3" onclick="showSection('input')">
          <i class="fas fa-redo mr-1"></i> 재분석
        </button>
      </div>

      <!-- 체형 분석 요약 -->
      <div class="card p-4 mb-5" id="analysisCard">
        <div class="flex items-center gap-2 mb-3">
          <i class="fas fa-search text-indigo-400"></i>
          <span class="font-semibold">분석 결과</span>
        </div>
        <div id="bodyAnalysisText" class="text-sm text-slate-300 leading-relaxed mb-3"></div>
        <div id="inbodyAnalysisText" class="text-sm text-slate-400 leading-relaxed border-t border-white/10 pt-3"></div>
      </div>

      <!-- 요일 탭 -->
      <div class="flex gap-1 overflow-x-auto pb-2 mb-4 scrollbar-hide" id="dayTabs">
      </div>

      <!-- 운동 목록 -->
      <div id="exerciseList" class="space-y-3">
      </div>

      <!-- 점진적 계획 -->
      <div class="card p-4 mt-4" id="progressionCard">
        <div class="flex items-center gap-2 mb-3">
          <i class="fas fa-chart-line text-green-400"></i>
          <span class="font-semibold">점진적 강화 계획</span>
        </div>
        <div id="progressionContent" class="space-y-2 text-sm text-slate-300"></div>
      </div>
    </section>

    <!-- 섹션 3: 운동 트래커 -->
    <section id="section-tracker" class="section-hidden px-4 py-6 fade-in">
      <div class="flex items-center justify-between mb-5">
        <h2 class="font-bold text-xl">운동 트래커</h2>
        <div id="trackerGoalBadge" class="day-badge badge-strength">근력 운동</div>
      </div>

      <!-- 현재 운동 -->
      <div id="trackerContent">
        <div class="card p-5 text-center">
          <i class="fas fa-dumbbell text-4xl text-slate-600 mb-3"></i>
          <p class="text-slate-400">루틴을 먼저 생성해주세요</p>
          <button class="btn-primary mt-4 px-6 py-2 text-sm" onclick="showSection('input')">
            루틴 생성하기
          </button>
        </div>
      </div>
    </section>

    <!-- 섹션 4: 식단 & 휴식 -->
    <section id="section-nutrition" class="section-hidden px-4 py-6 fade-in">
      <h2 class="font-bold text-xl mb-5">식단 & 회복 플랜</h2>

      <!-- 탭 -->
      <div class="flex gap-2 mb-5">
        <button class="tab-btn active flex-1" id="mealTabBtn" onclick="switchNutritionTab('meal')">
          <i class="fas fa-utensils mr-1"></i> 식단
        </button>
        <button class="tab-btn flex-1" id="sleepTabBtn" onclick="switchNutritionTab('sleep')">
          <i class="fas fa-moon mr-1"></i> 회복
        </button>
      </div>

      <!-- 식단 탭 -->
      <div id="mealTab">
        <div id="mealContent">
          <div class="card p-5 text-center">
            <i class="fas fa-apple-alt text-4xl text-slate-600 mb-3"></i>
            <p class="text-slate-400">루틴을 먼저 생성해주세요</p>
          </div>
        </div>
      </div>

      <!-- 회복 탭 -->
      <div id="sleepTab" class="hidden">
        <div id="sleepContent">
          <div class="card p-5 text-center">
            <i class="fas fa-bed text-4xl text-slate-600 mb-3"></i>
            <p class="text-slate-400">루틴을 먼저 생성해주세요</p>
          </div>
        </div>
      </div>
    </section>

  </main>

  <!-- 하단 내비게이션 -->
  <nav class="fixed bottom-0 left-0 right-0 bg-slate-900/95 backdrop-blur-lg border-t border-white/10 flex z-50">
    <div class="nav-item active flex-1" id="nav-input" onclick="showSection('input')">
      <i class="fas fa-plus-circle"></i>
      <span>분석</span>
    </div>
    <div class="nav-item flex-1" id="nav-routine" onclick="showSection('routine')">
      <i class="fas fa-calendar-week"></i>
      <span>루틴</span>
    </div>
    <div class="nav-item flex-1" id="nav-tracker" onclick="showSection('tracker')">
      <i class="fas fa-stopwatch"></i>
      <span>트래커</span>
    </div>
    <div class="nav-item flex-1" id="nav-nutrition" onclick="showSection('nutrition')">
      <i class="fas fa-leaf"></i>
      <span>식단·회복</span>
    </div>
  </nav>

  <!-- 휴식 타이머 오버레이 -->
  <div id="restOverlay" class="rest-timer-overlay hidden">
    <div class="card p-8 mx-4 text-center max-w-sm w-full">
      <div class="flex items-center justify-center gap-2 mb-6">
        <div class="w-3 h-3 bg-green-400 rounded-full pulse"></div>
        <span class="font-bold text-lg text-green-400">휴식 시간</span>
      </div>
      
      <!-- 원형 타이머 -->
      <div class="relative w-44 h-44 mx-auto mb-6">
        <svg class="w-full h-full transform -rotate-90" viewBox="0 0 160 160">
          <circle cx="80" cy="80" r="70" fill="none" stroke="rgba(255,255,255,0.1)" stroke-width="12"/>
          <circle id="timerCircle" cx="80" cy="80" r="70" fill="none" 
            stroke="url(#timerGrad)" stroke-width="12"
            stroke-linecap="round"
            stroke-dasharray="439.8"
            stroke-dashoffset="0"
            class="progress-ring"/>
          <defs>
            <linearGradient id="timerGrad" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stop-color="#6366f1"/>
              <stop offset="100%" stop-color="#06b6d4"/>
            </linearGradient>
          </defs>
        </svg>
        <div class="absolute inset-0 flex flex-col items-center justify-center">
          <span id="timerDisplay" class="text-5xl font-bold tabular-nums">90</span>
          <span class="text-sm text-slate-400 mt-1">초 남음</span>
        </div>
      </div>

      <p id="nextExerciseText" class="text-sm text-slate-400 mb-6">다음: 운동명</p>
      
      <div class="flex gap-3">
        <button class="btn-secondary flex-1" onclick="skipRest()">
          <i class="fas fa-forward mr-1"></i> 건너뛰기
        </button>
        <button class="btn-primary flex-1" onclick="addRestTime(30)">
          <i class="fas fa-plus mr-1"></i> +30초
        </button>
      </div>
    </div>
  </div>

  <!-- 운동 완료 모달 -->
  <div id="workoutCompleteModal" class="rest-timer-overlay hidden">
    <div class="card p-8 mx-4 text-center max-w-sm w-full">
      <div class="w-20 h-20 mx-auto mb-4 gradient-bg rounded-full flex items-center justify-center">
        <i class="fas fa-trophy text-white text-3xl"></i>
      </div>
      <h2 class="text-2xl font-bold mb-2">운동 완료! 🎉</h2>
      <p class="text-slate-400 mb-6" id="workoutCompleteMsg">오늘의 운동을 모두 마쳤습니다!</p>
      <div class="grid grid-cols-3 gap-3 mb-6">
        <div class="card2 p-3">
          <p class="text-2xl font-bold text-indigo-400" id="completeExCount">0</p>
          <p class="text-xs text-slate-400">운동 수</p>
        </div>
        <div class="card2 p-3">
          <p class="text-2xl font-bold text-cyan-400" id="completeSetsCount">0</p>
          <p class="text-xs text-slate-400">총 세트</p>
        </div>
        <div class="card2 p-3">
          <p class="text-2xl font-bold text-green-400" id="completeTime">0</p>
          <p class="text-xs text-slate-400">분</p>
        </div>
      </div>
      <button class="btn-primary w-full py-3" onclick="closeWorkoutComplete()">
        <i class="fas fa-home mr-2"></i> 홈으로
      </button>
    </div>
  </div>

  <script>
    // ========================
    // 앱 상태 관리
    // ========================
    const AppState = {
      currentGoal: 'muscle',
      currentSection: 'input',
      analysisData: null,
      currentDay: 0,
      tracker: {
        currentExIndex: 0,
        currentSet: 0,
        completedSets: {},
        startTime: null,
        dayExercises: []
      },
      restTimer: {
        interval: null,
        remaining: 0,
        total: 0
      }
    };

    // ========================
    // 네비게이션
    // ========================
    function showSection(name) {
      const sections = ['input', 'routine', 'tracker', 'nutrition'];
      sections.forEach(s => {
        document.getElementById('section-' + s)?.classList.add('section-hidden');
        document.getElementById('nav-' + s)?.classList.remove('active');
      });
      document.getElementById('section-' + name)?.classList.remove('section-hidden');
      document.getElementById('nav-' + name)?.classList.add('active');
      AppState.currentSection = name;
      window.scrollTo(0, 0);
    }

    // ========================
    // 운동 목표 선택
    // ========================
    function selectGoal(el, goal) {
      document.querySelectorAll('.goal-btn').forEach(b => b.classList.remove('selected'));
      el.classList.add('selected');
      AppState.currentGoal = goal;
    }

    // ========================
    // 파일 업로드
    // ========================
    function handleFileUpload(input, type) {
      const file = input.files[0];
      if (!file) return;

      const reader = new FileReader();
      reader.onload = (e) => {
        if (type === 'bodyPhoto') {
          document.getElementById('bodyPhotoImg').src = e.target.result;
          document.getElementById('bodyPhotoName').textContent = file.name;
          document.getElementById('bodyPhotoPreview').classList.remove('hidden');
          document.getElementById('bodyPhotoPlaceholder').classList.add('hidden');
        } else {
          document.getElementById('inbodyImg').src = e.target.result;
          document.getElementById('inbodyName').textContent = file.name;
          document.getElementById('inbodyPreview').classList.remove('hidden');
          document.getElementById('inbodyPlaceholder').classList.add('hidden');
        }
      };
      reader.readAsDataURL(file);
    }

    // 드래그 앤 드롭
    ['bodyPhotoZone', 'inbodyZone'].forEach(id => {
      const zone = document.getElementById(id);
      zone.addEventListener('dragover', e => { e.preventDefault(); zone.classList.add('drag-over'); });
      zone.addEventListener('dragleave', () => zone.classList.remove('drag-over'));
      zone.addEventListener('drop', e => {
        e.preventDefault();
        zone.classList.remove('drag-over');
        const file = e.dataTransfer.files[0];
        if (!file) return;
        const type = id === 'bodyPhotoZone' ? 'bodyPhoto' : 'inbody';
        const inputId = id === 'bodyPhotoZone' ? 'bodyPhotoInput' : 'inbodyInput';
        const dt = new DataTransfer();
        dt.items.add(file);
        document.getElementById(inputId).files = dt.files;
        handleFileUpload(document.getElementById(inputId), type);
      });
    });

    // ========================
    // AI 분석 시작
    // ========================
    async function startAnalysis() {
      const btn = document.getElementById('analyzeBtn');
      const loadingSection = document.getElementById('loadingSection');
      const messages = [
        '체형 데이터를 처리하고 있어요',
        '인바디 수치를 분석하고 있어요',
        '맞춤 운동 루틴을 구성하고 있어요',
        '식단 계획을 작성하고 있어요',
        '최종 프로그램을 완성하고 있어요'
      ];
      let msgIdx = 0;

      btn.disabled = true;
      btn.innerHTML = '<i class="fas fa-spinner fa-spin mr-2"></i> 분석 중...';
      loadingSection.classList.remove('hidden');

      const interval = setInterval(() => {
        msgIdx = (msgIdx + 1) % messages.length;
        document.getElementById('loadingMsg').textContent = messages[msgIdx];
      }, 2000);

      try {
        const formData = new FormData();
        const bodyPhotoFile = document.getElementById('bodyPhotoInput').files[0];
        const inbodyFile = document.getElementById('inbodyInput').files[0];

        if (bodyPhotoFile) formData.append('bodyPhoto', bodyPhotoFile);
        if (inbodyFile) formData.append('inbodyResult', inbodyFile);

        formData.append('goal', AppState.currentGoal);
        formData.append('level', document.getElementById('inputLevel').value);
        formData.append('age', document.getElementById('inputAge').value);
        formData.append('gender', document.getElementById('inputGender').value);

        const response = await fetch('/api/analyze', { method: 'POST', body: formData });
        const result = await response.json();

        if (result.error) throw new Error(result.error);
        
        AppState.analysisData = result.data;
        renderRoutine(result.data);
        renderNutrition(result.data);
        setupTracker(result.data);
        
        showSection('routine');
        
        // 프로필 배지 업데이트
        const age = document.getElementById('inputAge').value;
        const gender = document.getElementById('inputGender').value === 'male' ? '남성' : '여성';
        document.getElementById('profileBadge').textContent = age + '세 ' + gender;
        document.getElementById('profileBadge').classList.remove('hidden');

      } catch (err) {
        alert('분석 중 오류가 발생했습니다: ' + err.message);
      } finally {
        clearInterval(interval);
        btn.disabled = false;
        btn.innerHTML = '<i class="fas fa-magic mr-2"></i> AI 분석 시작';
        loadingSection.classList.add('hidden');
      }
    }

    // ========================
    // 루틴 렌더링
    // ========================
    function renderRoutine(data) {
      // 분석 텍스트
      document.getElementById('bodyAnalysisText').textContent = data.bodyAnalysis || '';
      document.getElementById('inbodyAnalysisText').textContent = data.inbodyAnalysis || '';

      // 점진적 계획
      const prog = data.progressionPlan || {};
      document.getElementById('progressionContent').innerHTML = [
        { label: '1-2주차', text: prog.week1_2, color: 'text-blue-400' },
        { label: '3-4주차', text: prog.week3_4, color: 'text-indigo-400' },
        { label: '5-8주차', text: prog.week5_8, color: 'text-purple-400' }
      ].filter(p => p.text).map(p => 
        '<div class="flex gap-2 p-2 card2"><span class="' + p.color + ' font-bold text-xs min-w-[52px]">' + p.label + '</span><span class="text-slate-300">' + p.text + '</span></div>'
      ).join('');

      // 부제목
      const goalLabels = {
        muscle: '근비대·근력 강화 플랜',
        fat: '체지방 감소 플랜',
        cardio: '유산소 향상 플랜',
        maintain: '체형 유지 플랜'
      };
      document.getElementById('routineSubtitle').textContent = goalLabels[AppState.currentGoal] || 'AI 맞춤 플랜';

      // 요일 탭 생성
      const dayTabs = document.getElementById('dayTabs');
      dayTabs.innerHTML = '';
      const routine = data.weeklyRoutine || [];
      
      routine.forEach((day, idx) => {
        const btn = document.createElement('button');
        btn.className = 'tab-btn whitespace-nowrap flex-shrink-0 text-xs ' + (idx === 0 ? 'active' : '');
        const typeIcon = day.type === 'rest' ? '😴' : day.type === 'cardio' ? '🏃' : '💪';
        btn.innerHTML = typeIcon + ' ' + day.day;
        btn.onclick = () => switchDay(idx);
        dayTabs.appendChild(btn);
      });

      // 첫 번째 날 표시
      switchDay(0);
    }

    function switchDay(dayIdx) {
      AppState.currentDay = dayIdx;
      const routine = AppState.analysisData?.weeklyRoutine || [];
      const day = routine[dayIdx];
      
      // 탭 활성화
      document.querySelectorAll('#dayTabs .tab-btn').forEach((btn, i) => {
        btn.classList.toggle('active', i === dayIdx);
      });

      if (!day) return;
      
      const list = document.getElementById('exerciseList');
      
      if (day.type === 'rest') {
        list.innerHTML = '<div class="card p-8 text-center"><div class="text-5xl mb-4">😴</div><h3 class="text-xl font-bold mb-2">휴식일</h3><p class="text-slate-400 text-sm">오늘은 충분한 휴식을 취하세요.<br>근육 회복과 성장은 휴식 중에 이루어집니다.</p><div class="mt-4 p-3 card2 text-left"><p class="text-xs text-slate-400 mb-1"><i class="fas fa-lightbulb text-amber-400 mr-1"></i> 회복 팁</p><p class="text-sm text-slate-300">가벼운 스트레칭, 충분한 수분 섭취, 7-9시간 수면을 권장합니다.</p></div></div>';
        return;
      }

      const typeBadge = day.type === 'cardio' 
        ? '<span class="day-badge badge-cardio">유산소</span>'
        : '<span class="day-badge badge-strength">근력 운동</span>';

      let html = '<div class="flex items-center justify-between mb-3">' +
        '<div><span class="font-bold">' + (day.focus || '') + '</span></div>' +
        '<div class="flex items-center gap-2">' + typeBadge +
        '<span class="text-xs text-slate-400"><i class="fas fa-clock mr-1"></i>' + (day.totalMinutes || 45) + '분</span></div></div>';

      (day.exercises || []).forEach((ex, exIdx) => {
        html += '<div class="exercise-card mb-2" id="exCard_' + dayIdx + '_' + exIdx + '">' +
          '<div class="flex items-start justify-between mb-2">' +
            '<div class="flex items-center gap-2">' +
              '<div class="w-8 h-8 gradient-bg rounded-lg flex items-center justify-center text-xs font-bold">' + (exIdx+1) + '</div>' +
              '<div><p class="font-semibold">' + ex.name + '</p>' +
              '<p class="text-xs text-slate-400">' + ex.sets + '세트 × ' + ex.reps + '회' +
              (ex.restSeconds ? ' · 휴식 ' + ex.restSeconds + 's' : '') + '</p></div>' +
            '</div>' +
            '<button class="text-xs text-indigo-400 hover:text-indigo-300 transition" onclick="toggleExDetail(this, ' + dayIdx + ', ' + exIdx + ')">' +
              '<i class="fas fa-chevron-down"></i>' +
            '</button>' +
          '</div>' +
          '<div class="ex-detail hidden mt-3 pt-3 border-t border-white/10 space-y-2">' +
            '<div class="p-2 card2"><p class="text-xs text-slate-400 mb-1"><i class="fas fa-person-running text-indigo-400 mr-1"></i> 자세 설명</p><p class="text-xs text-slate-300">' + (ex.description || '') + '</p></div>' +
            '<div class="p-2 card2"><p class="text-xs text-slate-400 mb-1"><i class="fas fa-cogs text-amber-400 mr-1"></i> 수행 원리</p><p class="text-xs text-slate-300">' + (ex.principle || '') + '</p></div>' +
            '<div class="p-2 card2"><p class="text-xs text-slate-400 mb-1"><i class="fas fa-exclamation-triangle text-red-400 mr-1"></i> 주의사항</p><p class="text-xs text-slate-300">' + (ex.tips || '') + '</p></div>' +
          '</div>' +
          '<div class="mt-3 pt-3 border-t border-white/10">' +
            '<button class="btn-primary w-full py-2 text-sm" onclick="startExerciseTracker(' + dayIdx + ', ' + exIdx + ')">' +
              '<i class="fas fa-play mr-2"></i>트래킹 시작' +
            '</button>' +
          '</div>' +
        '</div>';
      });

      list.innerHTML = html;
    }

    function toggleExDetail(btn, dayIdx, exIdx) {
      const card = document.getElementById('exCard_' + dayIdx + '_' + exIdx);
      const detail = card.querySelector('.ex-detail');
      const icon = btn.querySelector('i');
      detail.classList.toggle('hidden');
      icon.className = detail.classList.contains('hidden') ? 'fas fa-chevron-down' : 'fas fa-chevron-up';
    }

    // ========================
    // 트래커 설정
    // ========================
    function setupTracker(data) {
      const routine = data.weeklyRoutine || [];
      const today = new Date().getDay();
      const dayMap = [0, 1, 2, 3, 4, 5, 6]; // 일~토 → index
      const dayIdx = today === 0 ? 6 : today - 1; // 월=0, 일=6
      
      const todayRoutine = routine[Math.min(dayIdx, routine.length - 1)];
      if (!todayRoutine || todayRoutine.type === 'rest') {
        document.getElementById('trackerContent').innerHTML = 
          '<div class="card p-8 text-center"><div class="text-4xl mb-3">😴</div><p class="font-bold text-lg mb-1">오늘은 휴식일!</p><p class="text-slate-400 text-sm">충분한 휴식이 근성장의 핵심입니다.</p></div>';
        return;
      }

      AppState.tracker.dayExercises = todayRoutine.exercises || [];
      renderTrackerDay(todayRoutine);
    }

    function renderTrackerDay(dayData) {
      const exes = dayData.exercises || [];
      const typeLabel = dayData.type === 'cardio' ? '유산소' : '근력 운동';
      
      document.getElementById('trackerGoalBadge').textContent = typeLabel;
      document.getElementById('trackerGoalBadge').className = 
        'day-badge ' + (dayData.type === 'cardio' ? 'badge-cardio' : 'badge-strength');

      let html = '<div class="mb-4"><p class="text-slate-400 text-sm">' + 
        '<i class="fas fa-calendar-day text-indigo-400 mr-1"></i>' +
        '오늘의 운동: <strong class="text-white">' + (dayData.focus || '') + '</strong></p></div>';
      
      exes.forEach((ex, exIdx) => {
        const sets = ex.sets || 3;
        let setsHtml = '';
        for (let s = 0; s < sets; s++) {
          setsHtml += '<div class="set-indicator" id="set_' + exIdx + '_' + s + '" onclick="markSetDone(' + exIdx + ', ' + s + ')">' + (s+1) + '</div>';
        }

        html += '<div class="exercise-card mb-3" id="tracker_ex_' + exIdx + '">' +
          '<div class="flex items-start justify-between mb-3">' +
            '<div class="flex items-center gap-2">' +
              '<div class="w-9 h-9 gradient-bg rounded-xl flex items-center justify-center text-sm font-bold">' + (exIdx+1) + '</div>' +
              '<div><p class="font-semibold">' + ex.name + '</p>' +
              '<p class="text-xs text-slate-400">' + sets + '세트 × ' + ex.reps + '회</p></div>' +
            '</div>' +
            '<span id="exStatus_' + exIdx + '" class="text-xs text-slate-500">0/' + sets + '완료</span>' +
          '</div>' +
          '<div class="flex gap-2 items-center mb-3">' +
            setsHtml +
          '</div>' +
          '<button class="w-full py-2 text-sm rounded-lg border border-indigo-500/40 text-indigo-400 hover:bg-indigo-500/10 transition" onclick="startSetCount(' + exIdx + ', ' + JSON.stringify(ex).replace(/"/g, "'") + ')">' +
            '<i class="fas fa-play-circle mr-1"></i> 세트 시작 (휴식 타이머 포함)' +
          '</button>' +
        '</div>';
      });

      html += '<button class="btn-primary w-full py-4 text-base mt-4" onclick="completeWorkout()">' +
        '<i class="fas fa-flag-checkered mr-2"></i> 운동 완료' +
      '</button>';

      document.getElementById('trackerContent').innerHTML = html;
      AppState.tracker.startTime = Date.now();
    }

    function startExerciseTracker(dayIdx, exIdx) {
      const routine = AppState.analysisData?.weeklyRoutine || [];
      const day = routine[dayIdx];
      if (!day) return;
      AppState.tracker.dayExercises = day.exercises || [];
      renderTrackerDay(day);
      showSection('tracker');
    }

    function markSetDone(exIdx, setIdx) {
      const id = 'set_' + exIdx + '_' + setIdx;
      const el = document.getElementById(id);
      if (!el) return;
      el.classList.toggle('done');
      
      const ex = AppState.tracker.dayExercises[exIdx];
      const sets = ex?.sets || 3;
      let done = 0;
      for (let s = 0; s < sets; s++) {
        if (document.getElementById('set_' + exIdx + '_' + s)?.classList.contains('done')) done++;
      }
      const statusEl = document.getElementById('exStatus_' + exIdx);
      if (statusEl) {
        statusEl.textContent = done + '/' + sets + ' 완료';
        statusEl.className = done === sets ? 'text-xs text-green-400 font-bold' : 'text-xs text-slate-500';
      }
    }

    function startSetCount(exIdx, exData) {
      const ex = AppState.tracker.dayExercises[exIdx] || exData;
      const reps = ex.reps || '12';
      const restSeconds = ex.restSeconds || 60;
      
      // 현재 세트 번호 파악
      const sets = ex.sets || 3;
      let currentSet = 0;
      for (let s = 0; s < sets; s++) {
        if (!document.getElementById('set_' + exIdx + '_' + s)?.classList.contains('done')) {
          currentSet = s;
          break;
        }
        currentSet = s + 1;
      }
      if (currentSet >= sets) {
        alert('모든 세트를 완료했습니다! 💪');
        return;
      }

      // 세트 카운트 팝업
      if (confirm(ex.name + '\\n' + (currentSet+1) + '번째 세트: ' + reps + '회 완료했나요?')) {
        markSetDone(exIdx, currentSet);
        
        const nextEx = AppState.tracker.dayExercises[exIdx + 1];
        const nextName = currentSet + 1 >= sets 
          ? (nextEx ? nextEx.name : '운동 완료!')
          : ex.name + ' ' + (currentSet + 2) + '세트';
        
        document.getElementById('nextExerciseText').textContent = '다음: ' + nextName;
        startRestTimer(restSeconds);
      }
    }

    // ========================
    // 휴식 타이머
    // ========================
    function startRestTimer(seconds) {
      clearInterval(AppState.restTimer.interval);
      AppState.restTimer.remaining = seconds;
      AppState.restTimer.total = seconds;
      
      const overlay = document.getElementById('restOverlay');
      overlay.classList.remove('hidden');
      
      updateTimerDisplay();

      AppState.restTimer.interval = setInterval(() => {
        AppState.restTimer.remaining--;
        updateTimerDisplay();
        
        if (AppState.restTimer.remaining <= 0) {
          clearInterval(AppState.restTimer.interval);
          overlay.classList.add('hidden');
          // 완료 진동/소리 알림
          if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
        }
      }, 1000);
    }

    function updateTimerDisplay() {
      const { remaining, total } = AppState.restTimer;
      document.getElementById('timerDisplay').textContent = remaining;
      
      // 원형 프로그레스
      const circumference = 439.8;
      const progress = (remaining / total);
      const dashoffset = circumference * (1 - progress);
      document.getElementById('timerCircle').style.strokeDashoffset = dashoffset;
    }

    function skipRest() {
      clearInterval(AppState.restTimer.interval);
      document.getElementById('restOverlay').classList.add('hidden');
    }

    function addRestTime(sec) {
      AppState.restTimer.remaining += sec;
      AppState.restTimer.total += sec;
      updateTimerDisplay();
    }

    // ========================
    // 운동 완료
    // ========================
    function completeWorkout() {
      const exes = AppState.tracker.dayExercises;
      let totalSets = 0;
      let doneSets = 0;
      
      exes.forEach((ex, exIdx) => {
        const sets = ex.sets || 3;
        totalSets += sets;
        for (let s = 0; s < sets; s++) {
          if (document.getElementById('set_' + exIdx + '_' + s)?.classList.contains('done')) doneSets++;
        }
      });

      const elapsed = AppState.tracker.startTime 
        ? Math.round((Date.now() - AppState.tracker.startTime) / 60000)
        : 0;

      document.getElementById('completeExCount').textContent = exes.length;
      document.getElementById('completeSetsCount').textContent = doneSets + '/' + totalSets;
      document.getElementById('completeTime').textContent = elapsed || '~45';
      document.getElementById('workoutCompleteMsg').textContent = 
        doneSets + '/' + totalSets + ' 세트 완료! 수고하셨습니다 💪';
      
      document.getElementById('workoutCompleteModal').classList.remove('hidden');
    }

    function closeWorkoutComplete() {
      document.getElementById('workoutCompleteModal').classList.add('hidden');
      showSection('input');
    }

    // ========================
    // 식단 & 회복 렌더링
    // ========================
    function renderNutrition(data) {
      renderMeal(data.mealPlan || {});
      renderSleep(data.recoveryPlan || {});
    }

    function renderMeal(meal) {
      const cal = meal.dailyCalories || 2000;
      const protein = meal.protein || 150;
      const carbs = meal.carbs || 200;
      const fat = meal.fat || 60;
      const totalMacro = (protein * 4) + (carbs * 4) + (fat * 9);
      const proteinPct = Math.round((protein * 4 / totalMacro) * 100);
      const carbsPct = Math.round((carbs * 4 / totalMacro) * 100);
      const fatPct = Math.round((fat * 9 / totalMacro) * 100);

      const html = '<div class="space-y-4">' +
        // 칼로리 카드
        '<div class="card p-4">' +
          '<div class="flex items-center justify-between mb-4">' +
            '<div><p class="text-slate-400 text-sm">일일 권장 칼로리</p>' +
            '<p class="text-4xl font-bold text-amber-400">' + cal.toLocaleString() + '<span class="text-lg text-slate-400 font-normal ml-1">kcal</span></p></div>' +
            '<div class="w-14 h-14 bg-amber-500/20 rounded-2xl flex items-center justify-center"><i class="fas fa-fire text-amber-400 text-2xl"></i></div>' +
          '</div>' +
          // 매크로 바
          '<div class="space-y-2">' +
            '<div><div class="flex justify-between text-xs mb-1"><span class="text-blue-400 font-semibold">단백질 ' + protein + 'g</span><span class="text-slate-400">' + proteinPct + '%</span></div>' +
            '<div class="macro-bar"><div style="width:' + proteinPct + '%;background:#3b82f6;height:100%;border-radius:4px"></div></div></div>' +
            '<div><div class="flex justify-between text-xs mb-1"><span class="text-green-400 font-semibold">탄수화물 ' + carbs + 'g</span><span class="text-slate-400">' + carbsPct + '%</span></div>' +
            '<div class="macro-bar"><div style="width:' + carbsPct + '%;background:#10b981;height:100%;border-radius:4px"></div></div></div>' +
            '<div><div class="flex justify-between text-xs mb-1"><span class="text-amber-400 font-semibold">지방 ' + fat + 'g</span><span class="text-slate-400">' + fatPct + '%</span></div>' +
            '<div class="macro-bar"><div style="width:' + fatPct + '%;background:#f59e0b;height:100%;border-radius:4px"></div></div></div>' +
          '</div>' +
        '</div>' +
        // 식사 플랜
        '<div class="card p-4">' +
          '<h3 class="font-bold mb-3 flex items-center gap-2"><i class="fas fa-utensils text-amber-400"></i> 식사 계획</h3>' +
          '<div class="space-y-2">' +
            mealItem('🌅', '아침', meal.breakfast) +
            mealItem('☀️', '점심', meal.lunch) +
            mealItem('🌙', '저녁', meal.dinner) +
            (meal.snack ? mealItem('🍎', '간식', meal.snack) : '') +
          '</div>' +
        '</div>' +
        (meal.notes ? '<div class="card p-4"><div class="flex items-start gap-2"><i class="fas fa-lightbulb text-amber-400 mt-0.5"></i><p class="text-sm text-slate-300">' + meal.notes + '</p></div></div>' : '') +
      '</div>';

      document.getElementById('mealContent').innerHTML = html;
    }

    function mealItem(emoji, label, content) {
      if (!content) return '';
      return '<div class="flex gap-3 p-3 card2">' +
        '<span class="text-xl">' + emoji + '</span>' +
        '<div><p class="text-xs text-slate-400 font-semibold mb-0.5">' + label + '</p>' +
        '<p class="text-sm text-slate-300">' + content + '</p></div></div>';
    }

    function renderSleep(recovery) {
      const sleepHours = recovery.sleepHours || 7;
      const html = '<div class="space-y-4">' +
        // 수면 카드
        '<div class="card p-5">' +
          '<div class="flex items-center justify-between mb-4">' +
            '<div><p class="text-slate-400 text-sm">권장 수면 시간</p>' +
            '<p class="text-5xl font-bold text-indigo-400">' + sleepHours + '<span class="text-xl text-slate-400 font-normal ml-1">시간</span></p></div>' +
            '<div class="w-14 h-14 bg-indigo-500/20 rounded-2xl flex items-center justify-center"><i class="fas fa-moon text-indigo-400 text-2xl"></i></div>' +
          '</div>' +
          '<div class="flex items-start gap-2 p-3 card2 text-sm">' +
            '<i class="fas fa-info-circle text-indigo-400 mt-0.5"></i>' +
            '<p class="text-slate-300">' + (recovery.sleepTips || '규칙적인 수면 패턴을 유지하세요.') + '</p>' +
          '</div>' +
        '</div>' +
        // 휴식일
        (recovery.restDays ? '<div class="card p-4"><div class="flex items-center gap-2 mb-2"><i class="fas fa-calendar-times text-green-400"></i><span class="font-semibold">휴식일 가이드</span></div><p class="text-sm text-slate-300">' + recovery.restDays + '</p></div>' : '') +
        // 회복 팁
        (recovery.recoveryTips ? '<div class="card p-4"><div class="flex items-center gap-2 mb-2"><i class="fas fa-heartbeat text-red-400"></i><span class="font-semibold">회복 팁</span></div><p class="text-sm text-slate-300">' + recovery.recoveryTips + '</p></div>' : '') +
        // 회복 체크리스트
        '<div class="card p-4">' +
          '<div class="flex items-center gap-2 mb-3"><i class="fas fa-tasks text-cyan-400"></i><span class="font-semibold">회복 체크리스트</span></div>' +
          '<div class="space-y-2" id="recoveryChecklist">' +
            recoveryCheckItem('충분한 수분 보충 (2-3L/일)') +
            recoveryCheckItem('운동 후 30분 내 단백질 섭취') +
            recoveryCheckItem('폼롤러로 근막 이완') +
            recoveryCheckItem('냉온탕 교대 샤워') +
            recoveryCheckItem('스트레칭 10-15분') +
          '</div>' +
        '</div>' +
      '</div>';

      document.getElementById('sleepContent').innerHTML = html;
    }

    function recoveryCheckItem(text) {
      return '<div class="flex items-center gap-3 p-2 hover:bg-white/5 rounded-lg cursor-pointer" onclick="toggleCheck(this)">' +
        '<div class="w-5 h-5 rounded border border-white/30 flex items-center justify-center check-box"><i class="fas fa-check text-xs text-white hidden"></i></div>' +
        '<p class="text-sm text-slate-300">' + text + '</p>' +
      '</div>';
    }

    function toggleCheck(el) {
      const box = el.querySelector('.check-box');
      const icon = box.querySelector('i');
      const isChecked = box.classList.contains('checked');
      box.classList.toggle('checked', !isChecked);
      box.classList.toggle('bg-green-500', !isChecked);
      box.classList.toggle('border-green-500', !isChecked);
      icon.classList.toggle('hidden', isChecked);
    }

    function switchNutritionTab(tab) {
      document.getElementById('mealTab').classList.toggle('hidden', tab !== 'meal');
      document.getElementById('sleepTab').classList.toggle('hidden', tab !== 'sleep');
      document.getElementById('mealTabBtn').classList.toggle('active', tab === 'meal');
      document.getElementById('sleepTabBtn').classList.toggle('active', tab === 'sleep');
    }

    // 스타일 적용
    const style = document.createElement('style');
    style.textContent = '@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }';
    document.head.appendChild(style);
  </script>
</body>
</html>`
}
