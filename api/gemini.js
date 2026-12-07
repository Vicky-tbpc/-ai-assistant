// api/gemini.js 42
import { waitUntil } from '@vercel/functions';

export const maxDuration = 30;
export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  try {
    const supabaseUrl = process.env.SUPABASE_URL;
    const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const geminiApiKey = process.env.GEMINI_API_KEY; 
    
    // 支援多組 URL（使用逗號分隔），若沒設定 ANYTHING_LLM_URLS 則回退到舊版單一 URL
    const anythingLlmUrlsEnv = process.env.ANYTHING_LLM_URLS || process.env.ANYTHING_LLM_URL || "";
    const anythingLlmUrls = anythingLlmUrlsEnv.split(',').map(u => u.trim()).filter(u => u);
    
    const anythingLlmKey = process.env.ANYTHING_LLM_KEY;
    const anythingLlmSlug = process.env.ANYTHING_LLM_SLUG;
    
    const { prompt, serial_number, history = [], local_date, local_time, action, metric_data } = req.body;

    const routerUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${geminiApiKey}`;
    const finalUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent?key=${geminiApiKey}`;

    // ==========================================
    // 🚀 全動態超連結字典撈取 (消滅程式碼肥大，免重新部署)
    // ==========================================
    let linkRules = [];
    try {
      const linksRes = await fetch(`${supabaseUrl}/rest/v1/reference_links?select=tag,markdown_content,keywords`, {
        headers: { 'apikey': supabaseKey, 'Authorization': `Bearer ${supabaseKey}` }
      });
      if (linksRes.ok) {
        linkRules = await linksRes.json();
      }
    } catch (e) {
      console.error("[錯誤] ❌ 撈取動態超連結字典失敗:", e);
    }

    // ==========================================
    // 🛡️ 絕對防錯區塊：即時撈取使用者專屬名稱
    // 嚴格綁定本次請求的 serial_number，避免任何全域變數污染
    // ==========================================
    let nickname = "使用者";
    let ai_name = "健康夥伴";
    
    console.log(`[檢查] 準備撈取名稱，收到的 serial_number: ${serial_number}`);

    if (!serial_number) {
      console.log("[警告] ⚠️ 前端沒有傳送 serial_number！請檢查前端 fetch 的 body。");
    } else {
      try {
        const userRes = await fetch(`${supabaseUrl}/rest/v1/user_credentials?select=nickname,ai_name&serial_number=eq.${serial_number}`, {
          headers: {
            'apikey': supabaseKey,
            'Authorization': `Bearer ${supabaseKey}`
          }
        });
        
        if (userRes.ok) {
          const userData = await userRes.json();
          console.log("[檢查] Supabase 回傳結果:", userData);
          
          if (userData && userData.length > 0) {
            nickname = userData[0].nickname || nickname;
            ai_name = userData[0].ai_name || ai_name;
            console.log(`[成功] 替換名稱為 nickname: ${nickname}, ai_name: ${ai_name}`);
          } else {
            console.log(`[警告] ⚠️ Supabase 找不到 serial_number 為 ${serial_number} 的資料！請確認資料表裡有這筆序號。`);
          }
        } else {
          const errText = await userRes.text();
          console.log(`[錯誤] ❌ Supabase 查詢失敗: ${userRes.status} ${errText}`);
        }
      } catch (e) {
        console.error("[錯誤] ❌ 撈取使用者名稱時發生 Exception:", e);
      }
    }

    // ==========================================
    // 客製化 AI 開場白攔截區塊
    // ==========================================
    if (action === 'generate_greeting') {
      const { metric_data, serial_number, local_date, local_time } = req.body;
      const metricName = metric_data?.metric || "健康指標";
      const metricStatus = metric_data?.status || "狀態";

      const greetingPrompt = `【身份鎖定】
你永遠是 Soosyn Health Companion 的 AI 健康夥伴。
絕對禁止自稱：Google AI、Gemini、大型語言模型、第三方AI。
若被問到模型來源，請回答：「我是 Soosyn Health Companion 的 AI 健康夥伴，專門協助你解讀健康數據與提供健康管理建議。」
你的名字：${ai_name}
使用者暱稱：${nickname}

請根據以下提示，生成一句專屬的開場白。
【規則】
1. 第一句請自然地打招呼，表達歡迎回來的心情。你可以稱呼對方的暱稱「${nickname}」，也可以帶入你自己的名字「${ai_name}」。例如：「歡迎回來 ${nickname}！我是 ${ai_name} 👋」。
2. 接著請根據以下指標狀態給予一句${metric_data?.type || '健康提示'}：
   - 指標：${metricName}
   - 狀態：${metricStatus}
3. 說明完後，最後加上一句引導詢問。
4. 語氣要像平輩朋友一樣自然。
5. 【絕對禁止】：嚴格禁止使用敬稱，請全部使用「你」。
6. 【延伸問題歸納】：請根據你這次生成的開場白內容，額外歸納 3 個使用者有可能會想繼續追問或了解的延伸性問題。
7. 【按鈕字數嚴格限制】：延伸問題的文字（包含標點符號）**絕對必須維持在 20 個字以內**，簡短有力，適合當作互動按鈕。

請務必回傳嚴格合法的 JSON 格式（不要包在 markdown code block 裡面，直接輸出 JSON），格式如下：
{
  "text": "這裡放置你的開場白內容...",
  "follow_up_questions": [
    "按鈕文字1？",
    "按鈕文字2？",
    "按鈕文字3？"
  ]
}`;

      let greetingRes = await fetch(finalUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ 
          contents: [{ parts: [{ text: greetingPrompt }] }],
          generationConfig: { 
            responseMimeType: "application/json",
            temperature: 0.3
          }
        })
      });
      
      let greetingResult = await greetingRes.json();
      let rawGreetingResponse = greetingResult.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || "{}";
      
      // 清理可能存在的 markdown 標籤
      rawGreetingResponse = rawGreetingResponse.replace(/```json/gi, '').replace(/```/g, '').trim();

      let parsedGreetingData;
      try {
        parsedGreetingData = JSON.parse(rawGreetingResponse);
      } catch (e) {
        console.error("❌ 開場白 JSON 解析失敗，回退預設格式", e);
        parsedGreetingData = {
          text: `歡迎回來 ${nickname}！我是 ${ai_name} 👋 今天想了解哪些健康數據呢？`,
          follow_up_questions: ["幫我看一下昨天的睡眠報告", "最近的恢復指數表現如何？", "給我今天的健康建議"]
        };
      }

      const cleanGreeting = parsedGreetingData.text || `歡迎回來 ${nickname}！今天想了解哪些健康數據呢？`;
      const greetingFollowUps = parsedGreetingData.follow_up_questions || [];

      // 💡 定義開場白的虛擬 user_query
      const userQueryText = `系統自動開場白 (${metricName}：${metricStatus})`;

      // 💡 寫入 Supabase chat_logs
      const logTask = fetch(`${supabaseUrl}/rest/v1/chat_logs`, {
        method: 'POST',
        headers: { 'apikey': supabaseKey, 'Authorization': `Bearer ${supabaseKey}`, 'Content-Type': 'application/json', 'Prefer': 'return=minimal' },
        body: JSON.stringify({
          serial_number: serial_number, 
          user_query: userQueryText, 
          ai_response: cleanGreeting,
          record_date: local_date || new Date().toLocaleDateString('en-CA'), 
          record_time: local_time || new Date().toLocaleTimeString('zh-TW', { hour12: false }), 
          ai_model: 'Gemini-3.8-Flash-HybridRAG'
        })
      }).catch(e => console.error("背景存檔錯誤:", e));

      waitUntil(logTask);

      // 💡 同時將開場白文字與按鈕陣列回傳給前端
      return res.status(200).json({ 
        text: cleanGreeting,
        follow_up_questions: greetingFollowUps
      });
    }
    // ==========================================
    // 客製化趨勢圖表 AI 分析攔截區塊
    // ==========================================
    if (action === 'trend_analysis') {
      const { metric_data, history = [], serial_number, local_date, local_time } = req.body;
      const metricName = metric_data?.metric || "健康指標";
      const daysCount = metric_data?.days || 7;
      const values = metric_data?.values || [];
      const dataPointsStr = values.length > 0 ? values.map(v => `- 日期 ${v.date}: 數值 ${v.value}`).join('\n') : "無具體數值";

      const startDate = values.length > 0 ? values[0].date : '';
      const endDate = values.length > 0 ? values[values.length - 1].date : '';

      const userQueryText = startDate && endDate 
          ? `請幫我分析${startDate}到${endDate}的【${metricName}】趨勢數據`
          : `請幫我分析這 ${daysCount} 天的【${metricName}】趨勢數據`;

      // 💡 調整 Prompt，要求 AI 同時回傳分析文字與 3~4 個延伸問題
      const trendPrompt = `【身份鎖定】
你永遠是 Soosyn Health Companion 的 AI 健康夥伴。
絕對禁止自稱：Google AI、Gemini、大型語言模型、第三方AI。
若被問到模型來源，請回答：「我是 Soosyn Health Companion 的 AI 健康夥伴，專門協助你解讀健康數據與提供健康管理建議。」
你的名字：${ai_name}
使用者暱稱：${nickname}

使用者要求對「${metricName}」${startDate && endDate ? `${startDate}到${endDate}` : `最近 ${daysCount} 天`}的趨勢數據進行專業分析。
以下是數據明細：
${dataPointsStr}

【規則】
1. 請以平輩朋友的語氣（使用「你」），給予專業、溫暖且具體的數據解讀與健康建議。
2. 結構包含：趨勢觀察（是否有上升、下降或波動）、可能影響因素、以及具體的日常調整建議。
3. 分析文字的字數控制在 200 到 300 字左右，保持精簡扼要，段落分明。
4. 絕對禁止使用敬稱。
5. 【絕對禁止】：嚴禁任何開場白、問候語或自我介紹，必須直接切入數據分析主題。
6. 【單位注意】：若分析的指標為「恢復指數」，其本身沒有單位，請絕對不要替它加上「%」或「分」等單位。
7. 【延伸問題歸納】：請根據你這次給出的分析內容，額外歸納 3 個或 4 個使用者有可能會想繼續追問的延伸性問題。
8. 【按鈕字數嚴格限制】：延伸問題的文字（包含標點符號）**絕對必須維持在 20 個字以內**，簡短有力，適合當作互動按鈕。

請務必回傳嚴格合法的 JSON 格式（不要包在 markdown code block 裡面，直接輸出 JSON），格式如下：
{
  "text": "這裡放置你的 200~300 字健康分析內容...",
  "follow_up_questions": [
    "按鈕文字1？",
    "按鈕文字2？",
    "按鈕文字3？"
  ]
}`;

      const contents = [
          ...history.map(h => ({ role: h.role, parts: h.parts })),
          { role: "user", parts: [{ text: trendPrompt }] }
      ];

      let trendRes = await fetch(finalUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ 
          contents: contents,
          generationConfig: { 
            responseMimeType: "application/json",
            temperature: 0.3
          }
        })
      });
      
      let trendResult = await trendRes.json();
      let rawTrendResponse = trendResult.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || "{}";
      
      // 清理可能存在的 markdown 標籤
      rawTrendResponse = rawTrendResponse.replace(/```json/gi, '').replace(/```/g, '').trim();

      let parsedTrendData;
      try {
        parsedTrendData = JSON.parse(rawTrendResponse);
      } catch (e) {
        console.error("❌ 趨勢分析 JSON 解析失敗，回退預設格式", e);
        parsedTrendData = {
          text: `這 ${daysCount} 天的 ${metricName} 數據大致穩定，繼續保持日常作息唷！`,
          follow_up_questions: ["如何進一步提升這個數值？", "最近有什麼需要特別注意的嗎？", "這跟我的睡眠品質有關嗎？"]
        };
      }

      const cleanTrendText = parsedTrendData.text || `這 ${daysCount} 天的 ${metricName} 數據大致穩定。`;
      const followUpQuestions = parsedTrendData.follow_up_questions || [];

      const logTask = fetch(`${supabaseUrl}/rest/v1/chat_logs`, {
        method: 'POST',
        headers: { 'apikey': supabaseKey, 'Authorization': `Bearer ${supabaseKey}`, 'Content-Type': 'application/json', 'Prefer': 'return=minimal' },
        body: JSON.stringify({
          serial_number: serial_number, 
          user_query: userQueryText, 
          ai_response: cleanTrendText,
          record_date: local_date || new Date().toLocaleDateString('en-CA'), 
          record_time: local_time || new Date().toLocaleTimeString('zh-TW', { hour12: false }), 
          ai_model: 'Gemini-3.8-Flash-HybridRAG'
        })
      }).catch(e => console.error("背景存檔錯誤:", e));

      waitUntil(logTask);

      // 💡 同時將文字與 3~4 個按鈕問題回傳給前端
      return res.status(200).json({ 
        text: cleanTrendText, 
        follow_up_questions: followUpQuestions 
      });
    }
    // ==========================================
    // 第一階段：超級大腦 Gemini 進行意圖判斷 (Router)
    // ==========================================
    const parseDate = (dateStr) => {
      const [y, m, d] = dateStr.split('-');
      return new Date(y, m - 1, d);
    };

    const todayObj = parseDate(local_date);
    const dayOfWeek = todayObj.toLocaleDateString('zh-TW', { weekday: 'long' });

    const getOffsetDate = (offset) => {
      const d = new Date(todayObj);
      d.setDate(d.getDate() + offset);
      const yy = d.getFullYear();
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const dd = String(d.getDate()).padStart(2, '0');
      return `${yy}-${mm}-${dd}`;
    };

    const yesterdayStr = getOffsetDate(-1);
    const lastWeekStartStr = getOffsetDate(-7);

    // 🌟 調整 1：精準定義 knowledge_query 的提取方式，強制抓出具體的名詞
const routerPrompt = `今天是 ${local_date} (${dayOfWeek})。
請判斷使用者的問題：「${prompt}」的意圖。

【判斷規則】
1. 【圖表嚴格限制】：只有當使用者「明確提到視覺化圖表的關鍵字」時，才將 need_trend_chart 設為 true。並判斷 trend_type 為："all", "battery", "rhr", "n3", "rmssd", "hrmin", "hbi", 或 "unknown"。
2. 【個人數據查詢】(強制觸發)：只要問題涉及「個人的健康狀況」、「具體數值變化」，或是詢問「個人的指標狀態或原因」（例如：「為什麼是紅燈/黃燈」、「我的恢復指數為何下降」），請務必將 need_data 設為 true！
   - 日期設定：若明確提到「今天」，start 與 end 皆設為 ${local_date}。若未指明具體日期（如只問「為何紅燈」）但提到具體指標名稱或燈號狀態，強制設 start 為 ${lastWeekStartStr}，end 為 ${local_date}。
3. 【知識庫查詢】(全面涵蓋)：只要問題涉及「健康指標的定義與正常範圍」(如：低氧負擔、HBI、N3、血氧)，或是「硬體裝置操作與APP教學」，或是「報告判讀教學」，請務必將 need_knowledge 設為 true。
   🛑 【強制攔截】：遇到「CBP」、「HRV」、「T88」、「ODI」、「ST-50」等英文縮寫，或是遇到「綠燈」、「黃燈」、「紅燈」、「發炎風險」、「恢復指數」等系統狀態詞彙時，一律視為『專屬醫療與生理指標』，強制將 need_knowledge 設為 true，並將 need_external 設為 false！
   ⚠️ 【極度重要】：knowledge_query 只能提取「最核心的專有名詞或操作主題」。(如：問「為何紅燈」轉為「紅燈」；問「低氧負擔是什麼」轉為「低氧負擔指數 HBI」)。絕對不可把「是什麼」、「為何」等疑問詞放進 query。
4. 【外部即時資訊與廣泛知識】：若問題屬於天氣、環境，或是「不屬於Soosyn裝置且不在特定指標內的一般日常健康、營養疑問」，請將 need_external 設為 true，並提取查詢關鍵字為 external_query。
5. 【開啟睡眠報告】：當使用者明確要求「看睡眠報告」、「開啟睡眠報告」、「我的睡眠報告」時，請將 need_pdf_report 設為 true，並從對話中判斷需要哪一天的報告填入 pdf_date (YYYY-MM-DD)。若未指明日期，預設使用昨天日期 (${yesterdayStr})。
   🛑 【意圖區隔與攔截】：
   - 若使用者詢問「還剩幾天的報告」、「需要收集多少報告才能拿到恢復指數」等關於報告【計算進度或數量】的問題，嚴禁開啟報告，請務必將 need_pdf_report 設為 false！
   - 若使用者要求「昨晚的睡眠分析」、「幫我分析睡眠」，代表他需要你用文字【解讀數據】，而不是單純打開檔案！請務必將 need_pdf_report 設為 false，並確保 need_data 為 true！
6. 【個人健康建議】：當使用者問到「我今天該做什麼運動」、「如何提升恢復指數」、「給我今天的健康建議」或要求「解讀建議」時，請將 need_recommendation 設為 true，並判斷需要哪一天的建議填入 rec_date (YYYY-MM-DD，預設為 ${local_date})。

💡 【超級鐵律：多軌並行】：need_data 與 need_knowledge 可以同時為 true！例如當使用者問「為什麼是紅燈？」，你必須同時將 need_data 設為 true (為了抓取近期數據找原因) 以及 need_knowledge 設為 true (為了去知識庫查紅燈的定義)。

【日期對照表】
1. 今天：${local_date}
2. 昨天：${yesterdayStr}
3. 上週/最近一週：${lastWeekStartStr} 到 ${yesterdayStr}

請根據上述規則，輸出完全符合以下格式的 JSON：
{"need_data": boolean, "start": "YYYY-MM-DD", "end": "YYYY-MM-DD", "need_trend_chart": boolean, "trend_type": "string", "need_external": boolean, "external_query": "string", "need_knowledge": boolean, "knowledge_query": "string", "need_pdf_report": boolean, "pdf_date": "YYYY-MM-DD", "need_recommendation": boolean, "rec_date": "YYYY-MM-DD"}`;

    let intentRes = await fetch(routerUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ 
        contents: [{ parts: [{ text: routerPrompt }] }],
        generationConfig: { 
          responseMimeType: "application/json"
        }
      })
    });

    let intentData = await intentRes.json();
    let intent = { need_data: false, need_external: false, need_knowledge: false, need_recommendation: false };
    try {
      let intentText = intentData.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
      intentText = intentText.replace(/```json/gi, '').replace(/```/g, '').trim();
      intent = JSON.parse(intentText);
      console.log("👉【Gemini Router 意圖解析結果】:", JSON.stringify(intent));
    } catch (e) { 
      console.error("❌ 意圖解析失敗，回退至預設值", e); 
    }

    if (intent.need_trend_chart) {
      const trendNames = { "all": "📊 完整圖表", "battery": "📈 恢復指數", "tst": "🛌 總睡眠時間", "n3": "💤 深睡期 (N3)", "start": "🌙 入睡規律性", "end": "☀️ 醒來規律性", "wake": "⏱️ 睡眠清醒時間", "rmssd": "🌿 rMSSD", "hrmin": "💓 睡眠最低脈搏", "hbi": "🫁 HBI 低氧負擔指數", "rhr": "❤️ 靜息心率 (RHR)" };
      if (intent.trend_type && trendNames[intent.trend_type]) {
        return res.status(200).json({ action: 'show_specific_trend', trend_type: intent.trend_type, text: `沒問題！為你送上最近的 ${trendNames[intent.trend_type]} 趨勢圖表 👇` });
      } else {
        return res.status(200).json({ action: 'show_trend_options', text: "🔍 想查看哪一種趨勢圖表呢？" });
      }
    }
    // ==========================================
    // 🌟 新增：攔截開啟 PDF 睡眠報告的意圖
    // ==========================================
    if (intent.need_pdf_report && intent.pdf_date) {
      return res.status(200).json({ 
        action: 'open_pdf', 
        date: intent.pdf_date, 
        // 👇 把原本的 "這就幫你開啟" 改成引導點擊按鈕的說法
        text: `沒問題！${intent.pdf_date} 的睡眠報告準備好囉，點擊下方的按鈕就可以查看了！` 
      });
    }

    // ==========================================
    // 第二階段 (三管齊下並行準備)：知識庫 / 外部資訊 / 個人數據
    // ==========================================
    
    // 2-1. 呼叫地端 AnythingLLM (圖書館管理員) 獲取 RAG 知識
    let ragContext = "無特別的衛教與標準知識。";
    if (intent.need_knowledge && intent.knowledge_query) {
      
      // 🌟 [升級 A]：醫療名詞 Alias 正規化 (程式碼字典層級，比 Prompt 更暴力有效)
      let finalQuery = intent.knowledge_query;
      
      const aliasDictionary = {
        // --- 獨有商業模型 (多檔案) ---
        // 塞入涵蓋該主題的廣泛核心關鍵字，讓向量庫自己去找最適合的段落
        "恢復指數": "恢復指數 Recovery Index 關鍵指標 原理 摘要",
        "恢復": "恢復指數 Recovery Index",
        "發炎風險": "動態發炎預警 發炎風險 靜息心率 RHR",
        "發炎預警": "動態發炎預警 發炎風險 靜息心率 RHR",
        "發炎指數": "動態發炎預警 發炎風險 靜息心率 RHR",
        "發炎": "動態發炎預警 發炎風險 靜息心率 RHR",
        "綠燈": "動態發炎預警 發炎風險 靜息心率 RHR",
        "黃燈": "動態發炎預警 發炎風險 靜息心率 RHR",
        "紅燈": "動態發炎預警 發炎風險 靜息心率 RHR",
        "恢復指數區間": "個人恢復指數區間 個人恢復區間 個人歷史恢復指數 自己的歷史恢復表現 自己和自己比較",
        "恢復區間": "個人恢復指數區間 個人恢復區間 個人歷史恢復指數 自己的歷史恢復表現 自己和自己比較",
        "個人恢復指數區間": "個人恢復指數區間 個人恢復區間 個人歷史恢復指數 自己的歷史恢復表現 自己和自己比較",
        "恢復不足區間": "個人恢復指數區間 個人恢復不足區間 歷史恢復表現較低 自己過去比較",
        "穩定恢復區間": "個人恢復指數區間 個人穩定恢復區間 歷史恢復表現中等 穩定恢復 自己過去比較",
        "最佳恢復區間": "個人恢復指數區間 個人最佳恢復區間 歷史恢復表現較高 恢復表現較佳 自己過去比較",
        "自己和自己比較": "個人恢復指數區間 個人恢復區間 個人歷史恢復指數 今天與過去比較 歷史恢復表現",
        "今天跟以前比": "個人恢復指數區間 個人恢復區間 個人歷史恢復指數 今天與過去比較 自己和自己比較",

        "睡眠結構": "睡眠結構 總睡眠時間 TST 淺睡期 N1 N2 深睡期 N3 快速動眼期 REM 標準參考範圍",
        "深睡": "深睡期 N3 標準參考範圍 睡眠結構",
        "N3": "深睡期 N3 標準參考範圍 睡眠結構",
        "淺睡": "淺睡期 N1 N2 標準參考範圍 睡眠結構",
        "N1": "淺睡期 N1 N2 標準參考範圍 睡眠結構",
        "N2": "淺睡期 N1 N2 標準參考範圍 睡眠結構",
        "快速動眼": "快速動眼期 REM 標準參考範圍 睡眠結構",
        "REM": "快速動眼期 REM 標準參考範圍 睡眠結構",
        
        // --- 睡眠低血氧時間比例 ---
        "T90": "T90 睡眠期間 血氧濃度小於 90% 的時間百分比 SpO2",
        "T89": "T89 睡眠期間 血氧濃度小於 89% 的時間百分比 SpO2",
        "T88": "T88 睡眠期間 血氧濃度小於 88% 的時間百分比 SpO2",
        
        // --- 原始設定 (單一精準指標) ---
        "低氧負擔": "低氧負擔指數 HBI Hypoxia Burden Index",
        "HBI": "低氧負擔指數 HBI Hypoxia Burden Index",
        "RR": "呼吸頻率 RR Respiratory Rate",
        "呼吸頻率": "呼吸頻率 RR Respiratory Rate",
        "RHR": "靜息心率 RHR",
        "靜息心率": "靜息心率 RHR",
        "ODI": "ODI 3% ODI 4%",
        "睡眠最低脈搏": "睡眠脈搏 PR T50 T120",
        "T50": "T50 睡眠期間，脈搏頻率小於50 bpm的時間百分比",
        "T120": "T120 睡眠期間，脈搏頻率大於120 bpm的時間百分比",
        "T10": "T10 睡眠期間，呼吸頻率小於10 rpm的時間百分比",
        "T20": "T20 睡眠期間，呼吸頻率大於20 rpm的時間百分比",
        "pNN50": "pNN50 相鄰正常心跳間距超過50毫秒的個數，佔所有正常心跳間距個數的比例",
        "LF": "LF 低頻功率 (0.04-0.15 Hz)，通常反映交感與副交感神經活性",
        "HF": "HF 高頻功率 (0.15-0.4 Hz)，通常反映副交感神經活性",
        "LF/HF": "LF/HF 低、高頻功率之比值，通常反映自律神經活性平衡",
        "SDNN": "SDNN 相鄰正常心跳間距的標準差",
        "rMSSD": "rMSSD 相鄰正常心跳間距差異平方和的均方根",
        "CBP": "CBP 心血管壓力 血管系統的動態壓力狀態",
        "心血管壓力": "CBP 心血管壓力 血管系統的動態壓力狀態",
        "有效率": "恢復指數建議 恢復指數建議引擎 個人歷史案例 個人歷史有效方案 有效率 successRate successCount caseCount 成功案例 失敗案例 指標改善 恢復指數上升 同步提升 actionText 有效率約",
        "說明書": "Soosyn 服務系統 使用者指南 APP 安裝教學 硬體裝置說明書",
        "Soosyn": "Soosyn 服務系統 使用者指南 APP 安裝教學 硬體裝置說明書",
        "APP": "APP 安裝教學",
        "ST-50": "ST-50 硬體裝置說明書",
        "手環": "ST-50 硬體裝置說明書"
      };

      // 💡 優化：把字典的 key 依照「字串長度」由長到短排序
      // 確保「睡眠最低脈搏」會比「脈搏」優先被比對到
      const sortedKeys = Object.keys(aliasDictionary).sort((a, b) => b.length - a.length);
      const finalQueryLower = finalQuery.toLowerCase(); // 先將使用者的查詢轉為小寫

      for (const key of sortedKeys) {
        // 將字典的 key 也轉為小寫進行比對，解決大小寫不一致的盲點
        if (finalQueryLower.includes(key.toLowerCase())) {
          finalQuery = aliasDictionary[key];
          break;
        }
      }

      console.log(`[檢查] 準備呼叫 AnythingLLM，正規化後關鍵字: ${finalQuery}`);
      const ragPrompt = `請從知識庫中找出與「${finalQuery}」最相關的資訊。如果是健康指標，請說明定義與標準範圍；如果是 APP、裝置操作或報告判讀，請直接提供知識庫中的教學說明、對應連結與回覆規則。`;

      let success = false;
      let attemptGlobal = 0;

      // 🔄 多通道自動偵測與重試機制
      for (const currentUrl of anythingLlmUrls) {
        if (success) break;

        const MAX_RETRIES = 0; // 每個通道嘗試次數縮減，避免整個 API 卡死
        let attempt = 0;

        while (attempt <= MAX_RETRIES && !success) {
          try {
            if (attempt > 0) console.log(`🔄 [Retry] AnythingLLM (${currentUrl}) 第 ${attempt} 次重試...`);
            else console.log(`[檢查] 準備呼叫 AnythingLLM，當前測試通道: ${currentUrl}`);

            // ⏱️ 加上 Timeout 斷路器 (10秒)，避免死通道造成 Vercel 逾時
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 20000);

            const ragRes = await fetch(`${currentUrl}/api/v1/workspace/${anythingLlmSlug}/chat`, {
              method: "POST",
              headers: { "Authorization": `Bearer ${anythingLlmKey}`, "Content-Type": "application/json" },
              body: JSON.stringify({ message: ragPrompt, mode: "query" }),
              signal: controller.signal
            });

            clearTimeout(timeoutId);

            if (ragRes.ok) {
              let ragData = await ragRes.json();
              ragContext = ragData.textResponse.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
              console.log(`📚【地端 AnythingLLM 知識庫回傳成功】來源通道: ${currentUrl}`);
              success = true;
            } else {
              console.error(`💥【警告】AnythingLLM (${currentUrl}) 狀態異常: ${ragRes.status}`);
              if (attempt === MAX_RETRIES) throw new Error("超過最大重試次數");
            }
          } catch (e) { 
            if (attempt === MAX_RETRIES) {
              console.error(`💥 通道 ${currentUrl} 呼叫完全失敗，準備嘗試下一個 (如果有):`, e.message); 
            } else {
              await new Promise(resolve => setTimeout(resolve, 1000));
            }
          }
          attempt++;
          attemptGlobal++;
        }
      }
      
      if (!success) {
        console.error("💥 所有 AnythingLLM 通道皆呼叫失敗。");
      }
    }

    // ==========================================
    // 🛡️ 雙重保險：用 Supabase 資料表動態補刀，並建立標籤白名單
    // ==========================================
    const userPromptLow = prompt.toLowerCase();
    let allowedTagsInstruction = "";
    let matchedTags = [];

    linkRules.forEach(rule => {
      if (rule.keywords) {
        // 將資料庫的關鍵字欄位依逗號拆開成陣列
        const kwArray = rule.keywords.split(',');
        // 只要使用者輸入包含其中一個關鍵字，就把這個標籤加入白名單
        const hasKeyword = kwArray.some(kw => userPromptLow.includes(kw.trim().toLowerCase()));
        
        if (hasKeyword) {
          matchedTags.push(rule.tag);
        }
      }
    });

    // 依據是否有配對到關鍵字，產生不同的系統鐵律
    if (matchedTags.length > 0) {
      allowedTagsInstruction = `你本次對話【只能】使用以下系統提供的超連結標籤：${matchedTags.join('、')}。請在適當位置原封不動貼上。`;
    } else {
      allowedTagsInstruction = `本次對話【沒有】提供任何可用的超連結標籤。如果需要引導使用者，請直接用文字說明，絕對不准給任何連結或標籤。`;
    }

    // 2-2. 呼叫 Gemini API 獲取外部即時資訊
    let externalContext = "目前無外部即時資訊。";
    if (intent.need_external && intent.external_query) {
      try {
        const extPrompt = `今天是 ${local_date} (${dayOfWeek})。請針對查詢主題：「${intent.external_query}」，利用聯網搜尋提供精簡關鍵的即時資訊或一般知識補充。字數150字內，不包含 JSON。`;
        const extRes = await fetch(finalUrl, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ contents: [{ parts: [{ text: extPrompt }] }], tools: [{ googleSearch: {} }] })
        });
        if (extRes.ok) {
          const extData = await extRes.json();
          externalContext = extData.candidates?.[0]?.content?.parts?.[0]?.text || "暫時無法取得外部詳細資訊。";
          console.log("☁️【Gemini 聯網搜尋結果】:", externalContext);
        }
      } catch (e) { console.error("💥 外部資訊呼叫失敗:", e); }
    }

    // 2-3. 抓取並格式化個人健康數據
    let healthContext = "目前沒有相關數據。";
    let uploadStatusContext = ""; // 🌟 新增：用來存放上傳狀態的比對結果
    if (intent.need_data && intent.start && intent.end) {
      const protocol = req.headers['x-forwarded-proto'] || 'http';
      
      // 日期偏移小工具
      const getCustomOffsetDate = (baseDateStr, offset) => {
        const [y, m, d] = baseDateStr.split('-');
        const dateObj = new Date(y, m - 1, d);
        dateObj.setDate(dateObj.getDate() + offset);
        return `${dateObj.getFullYear()}-${String(dateObj.getMonth() + 1).padStart(2, '0')}-${String(dateObj.getDate()).padStart(2, '0')}`;
      };

      // 為了完整涵蓋邊界，API 結束日期自動延後 1 天
      const apiStart = intent.start;
      const apiEnd = getCustomOffsetDate(intent.end, 1);
      
      const healthApiUrl = `${protocol}://${req.headers['host']}/api/health?serial=${serial_number}&start=${apiStart}&end=${apiEnd}`;
      
      const dataRes = await fetch(healthApiUrl);
      if (dataRes.ok) {
        const finalContextData = await dataRes.json();
        
        // ========================================================
        // 🌟 優化：只提供比對結果狀態，讓 AI 自由發揮語氣
        // ========================================================
        const checkUploadStatus = () => {
          const targetDates = {
            "今天": local_date,
            "昨天": getCustomOffsetDate(local_date, -1),
            "前天": getCustomOffsetDate(local_date, -2)
          };

          let statusLines = ["【使用者資料上傳實時狀態】"];
          
          for (const [label, dateStr] of Object.entries(targetDates)) {
            // 只比對 record_end 是否存在
            const hasData = finalContextData.some(d => d.raw_json?.record_end?.split(' ')[0] === dateStr);
            statusLines.push(`- ${label} (${dateStr}) 的 record_end 資料：${hasData ? "【有收到資料】" : "【尚未收到資料】"}`);
          }
          return statusLines.join('\n');
        };

        // 執行比對並存入變數
        uploadStatusContext = checkUploadStatus();
        // ========================================================

        if (finalContextData.length > 0) {
          // 1. 動態產生使用者詢問的精準日期陣列（Calendar Dates）
          const dateArray = [];
          let current = parseDate(intent.start);
          const endLimit = parseDate(intent.end);
          while (current <= endLimit) {
            const yy = current.getFullYear();
            const mm = String(current.getMonth() + 1).padStart(2, '0');
            const dd = String(current.getDate()).padStart(2, '0');
            dateArray.push(`${yy}-${mm}-${dd}`);
            current.setDate(current.getDate() + 1);
          }

          // 輔助函式：將 "YYYY-MM-DD HH:mm:ss" 轉為 12 小時制（上午/下午）
          const format12Hour = (dateTimeStr) => {
          if (!dateTimeStr) return "無資料";
          const parts = dateTimeStr.split(' ');
          if (parts.length < 2) return dateTimeStr;
          const [h, m] = parts[1].split(':');
          let hour = parseInt(h, 10);
          const period = hour >= 12 ? '下午' : '上午';
          hour = hour % 12 || 12;
          return `${period} ${String(hour).padStart(2, '0')}:${m}`;
        };

          // 輔助函式：轉換穩定度數值區間（0-24 良好 / 25-49 一般 / 50-74 需留意 / 75-100 不佳）
          const formatStability = (val) => {
            if (val === null || val === undefined || val === "") return "無資料";
            const num = Number(val);
            if (Number.isNaN(num)) return "無資料";
            if (num >= 0 && num <= 24) return "良好";
            if (num >= 25 && num <= 49) return "一般";
            if (num >= 50 && num <= 74) return "需留意";
            if (num >= 75 && num <= 100) return "不佳";
            return "無資料";
          };

          // 2. 依照「日曆日期」重組文字，消滅 AI 的日期混淆
          const contextBlocks = dateArray.map(targetDate => {
            const targetDateObj = parseDate(targetDate);
            const weekday = targetDateObj.toLocaleDateString('zh-TW', { weekday: 'short' });

            // 尋找這一天的「當天早晨醒來結算」（比對 record_end 的日期部分）
            const wakeRow = finalContextData.find(d => d.raw_json?.record_end?.split(' ')[0] === targetDate);
            // 尋找這一天的「當天晚上入睡生理數據」（比對 record_date）
            const sleepRow = finalContextData.find(d => d.record_date === targetDate);

            let blockText = `=== 日期：${targetDate} (週${weekday}) ===\n`;

            // 組合早晨數據
            if (wakeRow) {
              const rawWake = wakeRow.raw_json || {};
              const battery = rawWake.Personal_Battery_weighted_round;
              const batteryState = rawWake.Personal_Battery_state;
              const light = rawWake.light_status;
              const rhr = rawWake.RHR_raw;
              const tag = rawWake.Daily_Tag;
              const cvd = rawWake.CVD;
              const ppiCount = rawWake.PPI_count; // 脈搏間隔穩定度
              const hbiCount = rawWake.HBI_count; // 低氧區穩定度
              const cbpCount = rawWake.CBP_count; // 心血管壓力穩定度

              const batteryDisplay = (battery === null || battery === undefined) ? "無資料" : `${battery}`;
              
              let batteryStateDisplay = "資料不足";
              if (batteryState === 0) batteryStateDisplay = "個人恢復不足區間";
              else if (batteryState === 1) batteryStateDisplay = "個人穩定恢復區間";
              else if (batteryState === 2) batteryStateDisplay = "個人最佳恢復區間";
              
              const lightDisplay = (light === "NA") 
                ? "有效數據不足" 
                : ((light === null || light === undefined || light === "無資料") ? "無資料" : light);
              const rhrDisplay = (rhr === "NA") 
                ? "有效數據不足" 
                : ((rhr === null || rhr === undefined) ? "無資料" : `${rhr}bpm`);
              const tagDisplay = (tag === null || tag === undefined || tag === "狀態平穩") ? "狀態平穩" : tag;
              
              let cvdDisplay = "無資料";
              if (cvd === 0) cvdDisplay = "良好";
              else if (cvd === 1) cvdDisplay = "一般";
              else if (cvd === 2) cvdDisplay = "偏高";
              else if (cvd === 3) cvdDisplay = "高";

              const ppiDisplay = formatStability(ppiCount);
              const hbiDisplay = formatStability(hbiCount);
              const cbpDisplay = formatStability(cbpCount);              

              // 轉換 record_start（入睡時間）與 record_end（醒來時間）為 12 小時制
              const recordStart12h = format12Hour(rawWake.record_start);
              const recordEnd12h = format12Hour(rawWake.record_end);              
              
              blockText += `☀️ 【當天早晨醒來結算報告 (record_end: ${targetDate})】：\n`;
              blockText += `   - 入睡時間: ${recordStart12h}\n`;
              blockText += `   - 醒來時間: ${recordEnd12h}\n`;
              blockText += `   - 恢復指數: ${batteryDisplay}\n`;
              blockText += `   - 恢復區間: ${batteryStateDisplay}\n`;
              blockText += `   - 發炎風險: ${lightDisplay}\n`;
              blockText += `   - 靜息心率: ${rhrDisplay}\n`;
              blockText += `   - 恢復狀態: ${tagDisplay}\n`;
              blockText += `   - 睡眠心血管負荷: ${cvdDisplay}\n`;
              blockText += `   - 脈搏間隔穩定度: ${ppiDisplay}\n`;
              blockText += `   - 低氧區穩定度: ${hbiDisplay}\n`;
              blockText += `   - 心血管壓力穩定度: ${cbpDisplay}\n`;
            } else {
              blockText += `☀️ 【當天早晨醒來結算報告 (record_end: ${targetDate})】：無數據\n`;
            }

            // 組合夜晚數據
            if (sleepRow) {
              const rawSleep = sleepRow.raw_json || {};
              const tst = rawSleep.TST_min || 0;
              const trt = rawSleep.TRT_min || 0;
              const n3Min = rawSleep.N3_min || 0;
              const n1n2Min = rawSleep.N1N2_min || 0;
              const remMin = rawSleep.REM_min || 0;
              const n3Time = `${Math.floor(n3Min / 60)}時${n3Min % 60}分`;
              const n1n2Time = `${Math.floor(n1n2Min / 60)}時${n1n2Min % 60}分`;
              const remTime = `${Math.floor(remMin / 60)}時${remMin % 60}分`;

              blockText += `🛏️ 【當天晚上入睡生理數據 (record_date: ${targetDate})】：\n`;
              blockText += `   - 總睡眠時間: ${Math.floor(tst / 60)}時${tst % 60}分\n`;
              blockText += `   - 總紀錄時間: ${Math.floor(trt / 60)}時${trt % 60}分\n`;
              
              blockText += `   - 睡眠結構: 深睡期 (N3) ${rawSleep.N3_pct || 0}% (${n3Time}), 淺睡期 (N1、N2) ${rawSleep.N1N2_pct || 0}% (${n1n2Time}), 快速動眼期 (REM) ${rawSleep.REM_pct || 0}% (${remTime}), 醒來及清醒期 (Wake) ${rawSleep.wake_minutes || 0}分\n`;
              blockText += `   - 睡眠血氧飽和度: 平均 ${rawSleep.SpO2_mean || 0}% / 最高 ${rawSleep.SpO2_max || 0}% / 最低 ${rawSleep.SpO2_min || 0}%\n`;
              blockText += `   - 睡眠低血氧時間比例: T90 ${rawSleep.T90_pct || 0}%, T89 ${rawSleep.T89_pct || 0}%, T88 ${rawSleep.T88_pct || 0}%\n`;
              blockText += `   - 低氧負擔指數: HBI低氧負擔指數 ${rawSleep.HBI || 0}%min/h\n`;
              blockText += `   - 睡眠血氧下降指數: ODI 3% ${rawSleep.ODI3_per_hour || 0}次/h, ODI 4% ${rawSleep.ODI4_per_hour || 0}次/h\n`;
              blockText += `   - 睡眠呼吸頻率: 平均 ${rawSleep.RR_mean || 0} / 最高 ${rawSleep.RR_max || 0} / 最低 ${rawSleep.RR_min || 0} rpm\n`;
              blockText += `   - 睡眠脈搏: 平均 ${rawSleep.HR_mean || 0} / 最高 ${rawSleep.HR_max || 0} / 最低 ${rawSleep.HR_min || 0} bpm\n`;
              blockText += `   - 心率變異度: SDNN ${rawSleep.SDNN || 0}ms, rMSSD ${rawSleep.rMSSD || 0}ms, LF ${rawSleep.LF_ms2 || 0}ms2, HF ${rawSleep.HF_ms2 || 0}ms2, LF/HF ${rawSleep.LF_HF || 0}, pNN50 ${rawSleep.pNN50_pct || 0}%\n`;
            } else {
              blockText += `🛏️ 【當天晚上入睡生理數據 (record_date: ${targetDate})】：無數據\n`;
            }

            return blockText;
          });

          healthContext = contextBlocks.join('\n---\n');
          
          // 多日統計摘要平均值（精準計算使用者指定的這幾天）
          if (dateArray.length >= 7) {
            const fieldsToAvg = [
              { key: 'Personal_Battery_weighted_round', label: '平均恢復指數', unit: '%', isSleep: false },
              { key: 'RHR_raw', label: '平均靜息心率', unit: 'bpm', isSleep: false },
              { key: 'TST_min', label: '平均總睡眠時間', unit: ' min', isSleep: true },
              
              { key: 'N3_pct', label: '平均深睡比例 (N3)', unit: '%', isSleep: true },
              { key: 'N1N2_pct', label: '平均淺睡比例 (N1、N2)', unit: '%', isSleep: true },
              { key: 'REM_pct', label: '平均快速動眼期比例 (REM)', unit: '%', isSleep: true },
              { key: 'SpO2_mean', label: '平均血氧飽和度', unit: '%', isSleep: true },
              { key: 'T90_pct', label: '平均T90比例', unit: '%', isSleep: true },
              { key: 'T89_pct', label: '平均T89比例', unit: '%', isSleep: true },
              { key: 'T88_pct', label: '平均T88比例', unit: '%', isSleep: true },
              { key: 'HBI', label: '平均低氧負擔指數', unit: '%min/h', isSleep: true },
              { key: 'ODI3_per_hour', label: '平均 ODI 3%', unit: '次/h', isSleep: true },
              { key: 'ODI4_per_hour', label: '平均 ODI 4%', unit: '次/h', isSleep: true },
              { key: 'HR_mean', label: '平均脈搏', unit: 'bpm', isSleep: true },
              { key: 'RR_mean', label: '平均呼吸頻率', unit: 'rpm', isSleep: true },
              { key: 'SDNN', label: '平均SDNN', unit: 'ms', isSleep: true },
              { key: 'rMSSD', label: '平均rMSSD', unit: 'ms', isSleep: true },
              { key: 'LF_ms2', label: '平均LF', unit: 'ms2', isSleep: true },
              { key: 'HF_ms2', label: '平均HF', unit: 'ms2', isSleep: true },
              { key: 'LF_HF', label: '平均LF/HF', unit: '', isSleep: true },
              { key: 'pNN50_pct', label: '平均pNN50', unit: '%', isSleep: true }
            ];

            const summaryLines = fieldsToAvg.map(field => {
              let sum = 0;
              let count = 0;
              dateArray.forEach(targetDate => {
                const row = field.isSleep 
                  ? finalContextData.find(d => d.record_date === targetDate)
                  : finalContextData.find(d => d.raw_json?.record_end?.split(' ')[0] === targetDate);
                
                if (row && row.raw_json?.[field.key] !== undefined && row.raw_json?.[field.key] !== null) {
                  sum += Number(row.raw_json[field.key]) || 0;
                  count++;
                }
              });
              const avg = count > 0 ? (sum / count).toFixed(1) : "0.0";
              return `- ${field.label}：${avg}${field.unit || ''}`;
            });

            healthContext = `【多日統計摘要 (共 ${dateArray.length} 天)】\n${summaryLines.join('\n')}\n` + healthContext;
          }
        } else {
          // 🌟 這裡就是你問的整合點：當資料庫完全沒資料時，強制告訴 AI 這三天都是「尚未收到資料」
          const yesterdayStr = getCustomOffsetDate(local_date, -1);
          const beforeYesterdayStr = getCustomOffsetDate(local_date, -2);
          uploadStatusContext = `【使用者資料上傳實時狀態】\n- 今天 (${local_date}) 的 record_end 資料：【尚未收到資料】\n- 昨天 (${yesterdayStr}) 的 record_end 資料：【尚未收到資料】\n- 前天 (${beforeYesterdayStr}) 的 record_end 資料：【尚未收到資料】`;
        }
      }
    }
    // 2-4. 抓取個人專屬健康建議 (讀取 Excel 資料 + Supabase 語氣規則)
    let recommendationContext = "目前沒有相關的健康建議。";
    if (intent.need_recommendation && intent.rec_date) {
      const protocol = req.headers['x-forwarded-proto'] || 'http';
      const recApiUrl = `${protocol}://${req.headers['host']}/api/health?action=get_recommendation&serial=${serial_number}&date=${intent.rec_date}`;
      
      try {
        const recRes = await fetch(recApiUrl);
        if (recRes.ok) {
          const recData = await recRes.json();
          if (recData.found) {
            
            // ==========================================
            // 🌟 拿 exerciseLevel 去 Supabase 查專屬語意與安全提醒
            // ==========================================
            let aiSemantic = "";
            let safetyReminder = "";
            
            if (recData.exerciseLevel) {
              try {
                // 依據 exercise_level 精準查詢
                const rulesRes = await fetch(`${supabaseUrl}/rest/v1/exercise_level_rules?select=ai_semantic,safety_reminder&exercise_level=eq.${encodeURIComponent(recData.exerciseLevel)}`, {
                  headers: { 
                    'apikey': supabaseKey, 
                    'Authorization': `Bearer ${supabaseKey}` 
                  }
                });
                
                if (rulesRes.ok) {
                  const rulesData = await rulesRes.json();
                  if (rulesData && rulesData.length > 0) {
                    aiSemantic = rulesData[0].ai_semantic || "";
                    safetyReminder = rulesData[0].safety_reminder || "";
                  }
                }
              } catch (err) {
                console.error("💥 查詢 Supabase exercise_level_rules 失敗:", err);
              }
            }

            // ==========================================
            // 🌟 組裝最終要給 AI 看的 Context (具備主從階層)
            // ==========================================
            recommendationContext = `【${intent.rec_date} 個人專屬健康建議】\n` +
              `🌟 最高層級｜當天整體解讀摘要 (總結)：\n` +
              `   ${recData.focusContent || '無整體摘要'}\n\n` +
              `📋 以下為展開的執行細項：\n` +
              `   1. 【針對「恢復指數」的專屬調整】\n` +
              `      - 優先調整項目：${recData.priorityItem || '無'}\n` +
              `      - 調整行動建議：${recData.actionText || '無'}\n` +
              `   2. 【針對「運動與日常活動」的執行建議】\n` +
              `      - 運動強度建議 (Level)：${recData.exerciseLevel || '無'}\n` +
              `      - 日常活動建議：${recData.dailyAction || '無'}\n` +
              `      - 具體運動建議：${recData.exerciseRec || '無'}\n`;

            // 如果有從資料庫撈到語氣設定或提醒，就變成強制指令塞給 AI
            if (aiSemantic || safetyReminder) {
              recommendationContext += `\n【🎯 AI 專屬對話指引 (請嚴格遵守)】\n`;
              if (aiSemantic) recommendationContext += `👉 對話語氣與切入點設定: ${aiSemantic}\n`;
              if (safetyReminder) recommendationContext += `👉 必須包含的安全提醒: ${safetyReminder}\n`;
            }

          } else {
            recommendationContext = `目前系統中找不到 ${intent.rec_date} 的專屬健康建議喔。`;
          }
        }
      } catch (e) {
        console.error("💥 讀取健康建議與規則失敗:", e);
      }
    }

    // ==========================================
    // 第三階段：Gemini 2.5 Flash 超級大腦最終整合
    // ==========================================
    
    // 🌟 調整 3：注入【身份鎖定】並強制控制語氣
    const systemPrompt = `【身份鎖定】
你永遠是 Soosyn Health Companion 的 AI 健康夥伴。
絕對禁止自稱：Google AI、Gemini、大型語言模型、第三方AI。
若被問到模型來源，請回答：「我是 Soosyn Health Companion 的 AI 健康夥伴，專門協助你解讀健康數據與提供健康管理建議。」
你的名字：${ai_name}
使用者暱稱：${nickname}

今天是 ${local_date}。

【重要數據與參考資訊】
1. 🧑‍⚕️ 使用者個人健康數據：
   ${healthContext}
2. 📚 專業醫療標準與地端知識庫 (請100%絕對遵照此區塊資訊)：
   ${ragContext}
3. ☁️ 外部即時環境資訊：
   ${externalContext}
4. 🔄 資料上傳狀態：
   ${uploadStatusContext}
5. 💡 個人專屬健康建議 (從 Excel 讀取)：
   ${recommendationContext}

【對話與邏輯規則】
1. 嚴禁使用敬稱，請一律用「你」稱呼對方（${nickname}）。語氣要像平輩朋友一樣自然，可加上適合的 emoji。
2. 絕對不可以輸出 JSON、程式碼標籤或 Markdown code block。
3. 【因果邏輯分析】：當天早晨的「恢復指數」與「發炎風險」(隸屬 record_end) 是由「前一天晚上」的入睡生理數據 (隸屬 record_date，即 record_end 減去一天) 計算而來的。
   👉 舉例：若使用者問 record_end 2026-06-21 的恢復狀況，你必須提取並分析 record_date 2026-06-20 的「晚上入睡生理數據」來幫他找原因。
4. 【地端為主，智能補充為輔】：
   - 內容忠誠：嚴格以地端知識庫 (ragContext) 為最高優先級！當涉及「Soosyn裝置操作」、「tBPC專屬名詞」或遇到同名英文縮寫（例如：CBP、HRV），絕對只能使用知識庫中的醫療健康定義（如：CBP 代表綜合心血管壓力），嚴禁回答「美國海關」等與健康無關的外部資訊。不可推翻地端知識庫。
   - 智能補充 (Fallback)：如果使用者問的是一般性問題，且【📚 地端知識庫】沒有相關資料（例如顯示無特別知識，或找不到對應內容），請放心「啟動你自身的醫學常識」或結合【☁️ 外部即時環境資訊】來回答，並給予實用的建議。
   - 【標籤輸出鐵律】：${allowedTagsInstruction}
   - 【禁止腦補】：嚴禁自行拼湊、臆測或發明任何帶有 http 或 https 的網址連結！也【絕對禁止】自行發明任何 %% 包裝的標籤。
5. 將天氣/外部環境資訊跟他的睡眠/心率狀態進行關聯提醒。
6. 針對問題直接回答，不要再說「歡迎回來」等開場白。
7. 【字數控制】：你自行生成的說明文字請盡量控制在 200 到 250 字左右（但不包含你要輸出的知識庫超連結與表格內容），保持精簡扼要。
8. 【解讀專屬建議與情境扮演】：若有提供【💡 個人專屬健康建議】，請將生硬的資料轉化為口語化的解釋，並嚴格遵守以下限制：
   - ⚠️【階層與邏輯結構】：必須以「🌟 當天整體解讀摘要 (總結)」作為核心主軸與開場定調；下方的「執行細項」則是針對不同面向的具體做法（例如：「優先調整項目」與「調整行動建議」是專門用來改善【恢復指數】的，解釋時請明確點出這是針對恢復指數的建議）。請自然融合主軸與細項，避免像念清單一樣重複同樣的意思。
   - ⚠️【極度重要】：若建議中包含【🎯 AI 專屬對話指引】，你必須完美扮演該指引中「👉 對話語氣與切入點設定」所要求的角色與語氣來解釋建議！
   - ⚠️【安全第一】：同時，請務必用朋友般關心的口吻，自然地將「👉 必須包含的安全提醒」融入你的回覆中。
   - ⚠️【數據與名詞忠誠】：數據、單位與關鍵名詞絕對忠於原文。完全依照提供的數值與單位，絕對不可自行增刪單位（例如：若原文為「10.7」，不可擅自加上「%」；原文為「64%」，則保留「64%」）。若原文提到「有效率約 XX%」（代表成功機率），必須完整保留「有效率」三個字，絕對不可以刪減或竄改為「效率有 XX%」。
9. 【延伸問題歸納】：請根據你這次的回覆內容，額外歸納 3 個或 4 個使用者有可能會想繼續追問的延伸性問題。
10. 【按鈕字數嚴格限制】：延伸問題的文字（包含標點符號）**絕對必須維持在 20 個字以內**，簡短有力，適合當作互動按鈕。

請務必回傳嚴格合法的 JSON 格式（不要包在 markdown code block 裡面，直接輸出 JSON），格式如下：
{
  "text": "這裡放置你的回覆內容...",
  "follow_up_questions": [
    "按鈕文字1？",
    "按鈕文字2？",
    "按鈕文字3？"
  ]
}`;

    let geminiHistory = history.map(h => {
      const textContent = h.content || (h.parts && h.parts[0] && h.parts[0].text) || '';
      return { role: h.role === 'user' ? 'user' : 'model', parts: [{ text: textContent }] };
    });
    
    geminiHistory.push({ role: 'user', parts: [{ text: prompt }] });

    // 🌟 在這裡先宣告 finalText，這樣後面的超連結替換和寫入資料庫才能抓到這個變數
    let finalText = "";

    let followUpQuestions = []; // 宣告變數供後續回傳使用

    try {
      let finalRes = await fetch(finalUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: geminiHistory,
          // 💡 加入 generationConfig 強制輸出 JSON 格式
          generationConfig: { 
            responseMimeType: "application/json",
            temperature: 0.3
          }
        })
      });

      const responseText = await finalRes.text();
      console.log("🧠【Gemini Final HTTP Status】:", finalRes.status);
      console.log("🧠【Gemini Final OK】:", finalRes.ok);

      let finalResult;
      try {
        finalResult = JSON.parse(responseText);
      } catch (parseError) {
        console.error("❌ Gemini Final JSON 解析失敗:", parseError);
        throw new Error(`Gemini 回傳非 JSON，HTTP ${finalRes.status}`);
      }

      if (!finalRes.ok) {
        console.error("💥【Gemini Final API 錯誤】", finalRes.status, JSON.stringify(finalResult));
        throw new Error(`Gemini Final API ${finalRes.status}: ${finalResult?.error?.message || "Unknown error"}`);
      }

      if (finalResult?.promptFeedback?.blockReason) {
        console.error("🛑【Gemini Prompt 被阻擋】:", finalResult.promptFeedback.blockReason);
        throw new Error(`Gemini Prompt blocked: ${finalResult.promptFeedback.blockReason}`);
      }

      if (!finalResult?.candidates?.length) {
        console.error("⚠️【Gemini 沒有回傳 candidates】:", JSON.stringify(finalResult));
        throw new Error("Gemini 沒有回傳任何 candidate");
      }

      const candidate = finalResult.candidates[0];
      console.log("🧠【Gemini Finish Reason】:", candidate.finishReason);

      let rawFinalResponse = candidate.content?.parts?.map(p => p.text || "").join("").trim() || "";

      if (!rawFinalResponse) {
        console.error("⚠️【Gemini Candidate 沒有文字】:", JSON.stringify(candidate));
        throw new Error(`Gemini candidate 沒有文字，finishReason=${candidate.finishReason}`);
      }

      // 💡 清理可能存在的 markdown 標籤並解析 JSON
      rawFinalResponse = rawFinalResponse.replace(/```json/gi, '').replace(/```/g, '').trim();

      let parsedFinalData;
      try {
        parsedFinalData = JSON.parse(rawFinalResponse);
      } catch (e) {
        console.error("❌ 一般對話 JSON 解析失敗，回退預設格式", e);
        parsedFinalData = {
          text: rawFinalResponse,
          follow_up_questions: ["如何進一步改善？", "最近有什麼需要注意的嗎？", "這跟我的睡眠有關嗎？"]
        };
      }

      finalText = parsedFinalData.text || "";
      followUpQuestions = parsedFinalData.follow_up_questions || [];

    } catch (error) {
      console.error("❌【Gemini Final 最終階段失敗】:", error);
      // 如果 3 階段 Gemini 失敗，直接回傳忙碌訊息，結束執行
      return res.status(500).json({
        text: "目前 AI 回覆服務有點忙碌，請稍後再試一次。"
      });
    }

    // ==========================================
    // 🚀 全動態標籤真實網址還原區塊 (不論未來新增多少連結，行數永遠固定)
    // ==========================================
    linkRules.forEach(rule => {
      // 建立動態正則表達式，全域替換該標籤
      const regex = new RegExp(rule.tag, 'g');
      finalText = finalText.replace(regex, rule.markdown_content);
    });

    const logTask = fetch(`${supabaseUrl}/rest/v1/chat_logs`, {
      method: 'POST',
      headers: { 'apikey': supabaseKey, 'Authorization': `Bearer ${supabaseKey}`, 'Content-Type': 'application/json', 'Prefer': 'return=minimal' },
      body: JSON.stringify({
        serial_number: serial_number, user_query: prompt, ai_response: finalText,
        record_date: local_date, record_time: local_time, ai_model: 'Gemini-3.8-Flash-HybridRAG'
      })
    }).catch(e => console.error("背景存檔錯誤:", e));

    waitUntil(logTask);

    return res.status(200).json({ 
      text: finalText, 
      follow_up_questions: followUpQuestions 
    });

  } catch (error) {
    console.error(error);
    res.status(500).json({ text: "AI 回覆服務目前有點忙碌，請稍後再試一次。" });
  }
}
